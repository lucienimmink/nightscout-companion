import {
  SSE_EVENTS,
  type DashboardResponse,
  type GlucoseUpdatedEvent,
  type SessionResponse,
  type SyncStatus,
} from '@nsc/contracts/client';
import { api, ApiError, setCsrfToken, setUnauthorizedHandler } from '../services/api.ts';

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
  };
  private listeners = new Set<Listener>();
  private source: EventSource | null = null;
  private watchdog: number | undefined;
  private reconnectTimer: number | undefined;
  private reconnectAttempts = 0;

  constructor() {
    setUnauthorizedHandler(() => void this.refreshSession());
    window.addEventListener('online', () => {
      this.set({ online: true });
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
    try {
      const session = await api.session();
      this.applySession(session);
    } catch (err) {
      this.set({ sessionError: err instanceof ApiError ? err.message : 'Could not load session' });
    }
  }

  applySession(session: SessionResponse): void {
    setCsrfToken(session.csrfToken);
    this.set({ session, sessionError: null });
    if (session.authenticated) {
      this.connectStream(false);
    } else {
      this.disconnectStream();
      this.set({ dashboard: null });
    }
  }

  async logout(): Promise<void> {
    try {
      await api.logout();
    } finally {
      this.disconnectStream();
      await this.refreshSession();
    }
  }

  async reloadDashboard(): Promise<void> {
    try {
      this.set({ dashboard: await api.dashboard(), dashboardError: null });
    } catch (err) {
      this.set({ dashboardError: err instanceof ApiError ? err.message : 'Could not load data' });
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
      if (d) this.set({ dashboard: d, dashboardError: null, stream: 'open' });
      this.kickWatchdog();
    });
    source.addEventListener(SSE_EVENTS.glucoseUpdated, (e) => {
      const d = parse<GlucoseUpdatedEvent>(e);
      if (d) this.set({ dashboard: d.dashboard, dashboardError: null });
      this.kickWatchdog();
    });
    source.addEventListener(SSE_EVENTS.connectionStatus, (e) => {
      const sync = parse<SyncStatus>(e);
      const dashboard = this.state.dashboard;
      if (sync && dashboard) {
        this.set({
          dashboard: {
            ...dashboard,
            sync,
            snapshot: { ...dashboard.snapshot, connectionStatus: sync.state },
          },
        });
      }
      this.kickWatchdog();
    });
    source.addEventListener(SSE_EVENTS.heartbeat, () => this.kickWatchdog());
    source.addEventListener(SSE_EVENTS.resyncRequired, () => {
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
