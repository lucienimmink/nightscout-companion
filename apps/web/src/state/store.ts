import {
  SSE_EVENTS,
  type DashboardResponse,
  type GlucoseUpdatedEvent,
  type PreferencesResponse,
  type SessionResponse,
  type SyncStatus,
} from '@nsc/contracts/client';
import { api, ApiError, setCsrfToken, setUnauthorizedHandler } from '../services/api.ts';
import { clearOfflineCopy, loadOfflineCopy, saveOfflineCopy } from './offline-copy.ts';
import { preferences } from './preferences.ts';
import { t } from '../i18n/index.ts';

export type StreamState = 'idle' | 'connecting' | 'open' | 'reconnecting';

export interface AppState {
  session: SessionResponse | null;
  sessionError: string | null;
  dashboard: DashboardResponse | null;
  dashboardError: string | null;
  stream: StreamState;
  /** Whether the browser reports being offline. */
  online: boolean;
  /** Ticks every 15 s so relative times and staleness are re-evaluated without new data. */
  now: number;
  /**
   * Set while the server cannot be reached and `dashboard` comes from the copy saved on this
   * device. The UI must show its age prominently.
   */
  offlineCopy: { savedAt: string } | null;
}

type Listener = (s: AppState) => void;

const WATCHDOG_MS = 50_000; // server heartbeat every 20 s

/**
 * The single source of client state. Owns the only EventSource; components subscribe to
 * state and never open their own stream.
 */
class Store {
  private state: AppState = {
    session: null,
    sessionError: null,
    dashboard: null,
    dashboardError: null,
    stream: 'idle',
    online: typeof navigator === 'undefined' ? true : navigator.onLine,
    now: Date.now(),
    offlineCopy: null,
  };
  private listeners = new Set<Listener>();
  private source: EventSource | null = null;
  private watchdog: number | undefined;
  private reconnectTimer: number | undefined;
  private reconnectAttempts = 0;
  private offlineRetry: number | undefined;

  constructor() {
    setUnauthorizedHandler(() => void this.refreshSession());
    preferences.subscribe((p) => {
      if (!p.keepOfflineCopy) clearOfflineCopy();
      else if (this.state.dashboard && !this.state.offlineCopy)
        saveOfflineCopy(this.state.dashboard);
    });
    window.addEventListener('online', () => {
      this.set({ online: true });
      if (this.state.offlineCopy) void this.refreshSession();
      if (this.state.session?.authenticated) this.connectStream(true);
    });
    window.addEventListener('offline', () => this.set({ online: false }));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.state.session?.authenticated) {
        this.set({ now: Date.now() });
        if (this.state.stream !== 'open') this.connectStream(true);
      }
    });
    window.setInterval(() => this.set({ now: Date.now() }), 15_000);
  }

  get(): AppState {
    return this.state;
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  private set(patch: Partial<AppState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l(this.state);
  }

  async refreshSession(): Promise<void> {
    clearTimeout(this.offlineRetry);
    try {
      const session = await api.session();
      this.applySession(session);
    } catch (err) {
      const unreachable = err instanceof ApiError && err.status === 0;
      const copy = unreachable && preferences.get().keepOfflineCopy ? loadOfflineCopy() : null;
      if (copy && !this.state.session?.authenticated) {
        this.set({
          dashboard: copy.dashboard,
          offlineCopy: { savedAt: copy.savedAt },
          sessionError: null,
        });
      } else {
        this.set({
          sessionError: err instanceof ApiError ? err.message : t('errors.loadSession'),
        });
      }
      if (unreachable)
        this.offlineRetry = window.setTimeout(() => void this.refreshSession(), 30_000);
    }
  }

  /** Every live dashboard update goes through here, so the offline copy stays current. */
  private setDashboard(dashboard: DashboardResponse): void {
    this.set({ dashboard, dashboardError: null, offlineCopy: null });
    if (preferences.get().keepOfflineCopy) saveOfflineCopy(dashboard);
  }

  applySession(session: SessionResponse): void {
    setCsrfToken(session.csrfToken);
    if (session.authenticated) {
      this.set({ session, sessionError: null });
      void preferences.startSync();
      this.connectStream(false);
    } else {
      // No valid session: this device must not keep showing data.
      preferences.stopSync();
      clearOfflineCopy();
      this.disconnectStream();
      this.set({ session, sessionError: null, dashboard: null, offlineCopy: null });
    }
  }

  async logout(): Promise<void> {
    try {
      await api.logout();
    } finally {
      clearOfflineCopy();
      this.disconnectStream();
      await this.refreshSession();
    }
  }

  async reloadDashboard(): Promise<void> {
    try {
      this.setDashboard(await api.dashboard());
    } catch (err) {
      this.set({ dashboardError: err instanceof ApiError ? err.message : t('errors.loadData') });
    }
  }

  private connectStream(reconcile: boolean): void {
    if (this.source && this.source.readyState !== EventSource.CLOSED) {
      if (!reconcile) return;
      this.source.close();
    }
    clearTimeout(this.reconnectTimer);
    this.set({ stream: this.state.dashboard ? 'reconnecting' : 'connecting' });
    const source = new EventSource('/api/v1/events', { withCredentials: true });
    this.source = source;

    const parse = <T>(e: MessageEvent): T | null => {
      try {
        return JSON.parse(e.data as string) as T;
      } catch {
        return null;
      }
    };
    source.addEventListener('open', () => {
      this.reconnectAttempts = 0;
      this.set({ stream: 'open' });
      this.kickWatchdog();
    });
    source.addEventListener(SSE_EVENTS.snapshot, (e) => {
      const d = parse<DashboardResponse>(e);
      if (d) {
        this.setDashboard(d);
        this.set({ stream: 'open' });
      }
      // After a reconnect: catch up on preference changes missed while disconnected.
      void preferences.pull();
      this.kickWatchdog();
    });
    source.addEventListener(SSE_EVENTS.preferencesUpdated, (e) => {
      const d = parse<PreferencesResponse>(e);
      if (d) preferences.receive(d);
      this.kickWatchdog();
    });
    source.addEventListener(SSE_EVENTS.glucoseUpdated, (e) => {
      const d = parse<GlucoseUpdatedEvent>(e);
      if (d) this.setDashboard(d.dashboard);
      this.kickWatchdog();
    });
    source.addEventListener(SSE_EVENTS.treatmentsUpdated, (e) => {
      const d = parse<{ dashboard: DashboardResponse }>(e);
      if (d) this.setDashboard(d.dashboard);
      this.kickWatchdog();
    });
    source.addEventListener(SSE_EVENTS.pumpUpdated, (e) => {
      const d = parse<{ dashboard: DashboardResponse }>(e);
      if (d) this.setDashboard(d.dashboard);
      this.kickWatchdog();
    });
    source.addEventListener(SSE_EVENTS.connectionStatus, (e) => {
      const sync = parse<SyncStatus>(e);
      const dashboard = this.state.dashboard;
      if (sync && dashboard) {
        this.setDashboard({
          ...dashboard,
          sync,
          snapshot: { ...dashboard.snapshot, connectionStatus: sync.state },
        });
      }
      this.kickWatchdog();
    });
    source.addEventListener(SSE_EVENTS.heartbeat, () => this.kickWatchdog());
    source.addEventListener(SSE_EVENTS.resyncRequired, (e) => {
      // An administrator changed this account (e.g. its role): reload the session too.
      if (parse<{ reason: string }>(e)?.reason === 'session_changed') void this.refreshSession();
      void this.reloadDashboard();
      this.kickWatchdog();
    });
    source.addEventListener('error', () => {
      // EventSource retries by itself while CONNECTING; if it gave up (CLOSED, e.g. 401),
      // check the session and reconnect with backoff ourselves.
      this.set({ stream: 'reconnecting' });
      if (source.readyState === EventSource.CLOSED) this.scheduleReconnect();
    });
  }

  private scheduleReconnect(): void {
    clearTimeout(this.reconnectTimer);
    const delay =
      Math.min(30_000, 1000 * 2 ** this.reconnectAttempts) * (0.8 + Math.random() * 0.4);
    this.reconnectAttempts++;
    this.reconnectTimer = window.setTimeout(async () => {
      await this.refreshSession(); // reconnects the stream if still authenticated
      if (this.state.session?.authenticated) this.connectStream(true);
    }, delay);
  }

  /** If nothing arrives for a while the connection is silently dead: reconnect and reconcile. */
  private kickWatchdog(): void {
    clearTimeout(this.watchdog);
    this.watchdog = window.setTimeout(() => {
      this.set({ stream: 'reconnecting' });
      this.connectStream(true);
    }, WATCHDOG_MS);
  }

  private disconnectStream(): void {
    clearTimeout(this.watchdog);
    clearTimeout(this.reconnectTimer);
    this.source?.close();
    this.source = null;
    this.set({ stream: 'idle' });
  }
}

export const store = new Store();
