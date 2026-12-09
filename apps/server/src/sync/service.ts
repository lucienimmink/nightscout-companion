import { EventEmitter } from 'node:events';
import type {
  ConnectionState,
  DashboardResponse,
  GlucoseReading,
  GlucoseSnapshot,
  HistoryResponse,
  SyncStatus,
} from '@nsc/contracts';
import type { FastifyBaseLogger } from 'fastify';
import type { ConnectionRepository } from '../connections/repository.ts';
import { NightscoutClient, type ClientOptions } from '../nightscout/client.ts';
import { withDeltas } from '../nightscout/normalize.ts';
import { UpstreamError } from '../nightscout/http.ts';
import { ReadingCache } from './cache.ts';

const DAY_MS = 24 * 3600_000;
const OVERLAP_MS = 15 * 60_000;
const MAX_BACKOFF_MS = 5 * 60_000;
const HISTORY_MAX_COUNT = 10_000;
const HISTORY_CACHE_TTL_MS = 60_000;
const HISTORY_CACHE_SIZE = 20;

export interface SyncServiceOptions {
  repo: ConnectionRepository;
  client: ClientOptions;
  pollIntervalMs: number;
  staleAfterMs: number;
  logger: FastifyBaseLogger;
  now?: () => number;
  random?: () => number;
}

export interface SyncEvents {
  glucose: [readings: GlucoseReading[]];
  status: [status: SyncStatus];
  resync: [reason: 'connection_changed' | 'cache_reset'];
}

/**
 * One poll loop for the single active connection. Browsers never trigger upstream polls;
 * they receive the results via SSE. On errors it backs off exponentially with jitter and
 * keeps the last known data, marked stale, without ever inventing values.
 */
export class SyncService extends EventEmitter<SyncEvents> {
  private readonly cache = new ReadingCache(DAY_MS + OVERLAP_MS, 5000);
  private connection: { id: string; name: string } | null = null;
  private client: NightscoutClient | null = null;
  private generation = 0;
  private timer: NodeJS.Timeout | undefined;
  private inflight: AbortController | undefined;
  private running: Promise<void> | undefined;
  private historyCache = new Map<string, { at: number; value: HistoryResponse }>();
  private status: {
    state: ConnectionState;
    lastSuccessAt: number | null;
    lastAttemptAt: number | null;
    nextAttemptAt: number | null;
    consecutiveFailures: number;
    lastError: { code: string; message: string } | null;
  } = this.initialStatus();
  private lastEmitted = '';
  private readonly now: () => number;
  private readonly random: () => number;

  private readonly opts: SyncServiceOptions;

  constructor(opts: SyncServiceOptions) {
    super();
    this.opts = opts;
    this.now = opts.now ?? Date.now;
    this.random = opts.random ?? Math.random;
  }

  private initialStatus() {
    return {
      state: 'disconnected' as ConnectionState,
      lastSuccessAt: null,
      lastAttemptAt: null,
      nextAttemptAt: null,
      consecutiveFailures: 0,
      lastError: null,
    };
  }

  /** (Re)loads the active connection. Call after any change to connections. */
  reload(reason: 'connection_changed' | 'cache_reset' = 'connection_changed'): void {
    this.stopLoop();
    this.cache.clear();
    this.historyCache.clear();
    this.status = this.initialStatus();
    this.connection = null;
    this.client = null;

    const active = this.opts.repo.getActive();
    if (active) {
      try {
        this.client = new NightscoutClient(
          {
            baseUrl: active.baseUrl,
            authType: active.authType,
            secret: this.opts.repo.readSecret(active),
          },
          this.opts.client,
        );
        this.connection = { id: active.id, name: active.name };
      } catch (err) {
        this.connection = { id: active.id, name: active.name };
        this.status.lastError = { code: 'blocked', message: (err as Error).message };
        this.opts.logger.warn(
          { connectionId: active.id },
          'active connection is not allowed by upstream policy',
        );
      }
    }
    this.emitStatus(true);
    this.emit('resync', reason);
    if (this.client) this.schedule(0);
  }

  async stop(): Promise<void> {
    this.stopLoop();
    await this.running?.catch(() => undefined);
  }

  private stopLoop(): void {
    this.generation++;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.inflight?.abort();
    this.inflight = undefined;
  }

  private schedule(delayMs: number): void {
    clearTimeout(this.timer);
    this.status.nextAttemptAt = this.now() + delayMs;
    const gen = this.generation;
    this.timer = setTimeout(() => {
      if (gen !== this.generation) return;
      this.running = this.poll(gen);
    }, delayMs);
    this.timer.unref?.();
  }

  /** Exposed for tests: runs one poll immediately. */
  async pollNow(): Promise<void> {
    clearTimeout(this.timer);
    await this.poll(this.generation);
  }

  private async poll(gen: number): Promise<void> {
    const client = this.client;
    if (!client) return;
    const controller = new AbortController();
    this.inflight = controller;
    const now = this.now();
    this.status.lastAttemptAt = now;
    const latest = this.cache.latest;
    const fromMs = latest ? Date.parse(latest.timestamp) - OVERLAP_MS : now - DAY_MS - OVERLAP_MS;
    try {
      const { readings, truncated } = await client.fetchEntries(
        { count: latest ? 200 : 3000, fromMs },
        controller.signal,
      );
      if (gen !== this.generation) return;
      if (this.cache.coverageStartMs === null) {
        this.cache.coverageStartMs = truncated
          ? Date.parse(readings[0]?.timestamp ?? '') || now
          : fromMs;
      }
      const added = this.cache.merge(readings, this.now());
      this.status = {
        ...this.status,
        state: 'connected',
        lastSuccessAt: this.now(),
        consecutiveFailures: 0,
        lastError: null,
      };
      if (added.length > 0) {
        this.historyCache.clear();
        this.emit('glucose', added);
      }
      this.schedule(this.opts.pollIntervalMs);
      this.emitStatus(false);
    } catch (err) {
      if (gen !== this.generation) return;
      this.handleFailure(err);
    } finally {
      if (this.inflight === controller) this.inflight = undefined;
    }
  }

  private handleFailure(err: unknown): void {
    const failures = this.status.consecutiveFailures + 1;
    const e = err instanceof UpstreamError ? err : undefined;
    const authProblem = e?.kind === 'http_status' && (e.status === 401 || e.status === 403);
    const fatal = authProblem || e?.kind === 'blocked';
    const code = e ? (authProblem ? 'unauthorized' : e.kind) : 'internal';
    const message = e?.message ?? 'Unexpected synchronisation error';
    if (!e) this.opts.logger.error({ err }, 'unexpected sync error');
    else
      this.opts.logger.warn({ kind: e.kind, status: e.status, failures }, 'nightscout poll failed');

    const exp = Math.min(this.opts.pollIntervalMs * 2 ** (failures - 1), MAX_BACKOFF_MS);
    const jittered = exp * (0.8 + this.random() * 0.4);
    const delay = Math.max(jittered, e?.retryAfterMs ?? 0, fatal ? 60_000 : 0);
    this.status = {
      ...this.status,
      state:
        fatal || failures >= 5 || this.cache.latest === undefined ? 'disconnected' : 'degraded',
      consecutiveFailures: failures,
      lastError: { code, message },
    };
    this.schedule(Math.min(delay, MAX_BACKOFF_MS * 2));
    this.emitStatus(false);
  }

  private emitStatus(force: boolean): void {
    const s = this.getSyncStatus();
    // Only meaningful changes: state, error, or a fresh "last success" at most once a minute.
    const key = JSON.stringify([
      s.connectionId,
      s.state,
      s.lastError?.code,
      s.consecutiveFailures,
      Math.floor((this.status.lastSuccessAt ?? 0) / 60_000),
    ]);
    if (!force && key === this.lastEmitted) return;
    this.lastEmitted = key;
    this.emit('status', s);
  }

  getSyncStatus(): SyncStatus {
    const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
    return {
      connectionId: this.connection?.id ?? null,
      state: this.status.state,
      lastSuccessAt: iso(this.status.lastSuccessAt),
      lastAttemptAt: iso(this.status.lastAttemptAt),
      nextAttemptAt: iso(this.status.nextAttemptAt),
      consecutiveFailures: this.status.consecutiveFailures,
      lastError: this.status.lastError,
      pollIntervalSeconds: Math.round(this.opts.pollIntervalMs / 1000),
    };
  }

  getSnapshot(): GlucoseSnapshot {
    const now = this.now();
    const history = this.cache.range(now - DAY_MS, now + 5 * 60_000);
    const current = history.at(-1) ?? null;
    const latestMs = current ? Date.parse(current.timestamp) : null;
    return {
      current,
      history,
      fetchedAt:
        this.status.lastSuccessAt === null
          ? null
          : new Date(this.status.lastSuccessAt).toISOString(),
      latestReadingAt: current?.timestamp ?? null,
      connectionStatus: this.status.state,
      stale: latestMs === null || now - latestMs > this.opts.staleAfterMs,
      staleAfterSeconds: Math.round(this.opts.staleAfterMs / 1000),
    };
  }

  getDashboard(): DashboardResponse {
    return {
      connection: this.connection,
      snapshot: this.getSnapshot(),
      sync: this.getSyncStatus(),
    };
  }

  hasActiveConnection(): boolean {
    return this.client !== null;
  }

  /** History for an arbitrary range: from the cache when it covers the range, else upstream. */
  async getHistory(fromMs: number, toMs: number): Promise<HistoryResponse> {
    const range = { from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString() };
    const coverage = this.cache.coverageStartMs;
    if (coverage !== null && fromMs >= coverage && this.status.lastSuccessAt !== null) {
      return { ...range, readings: this.cache.range(fromMs, toMs), truncated: false };
    }
    const client = this.client;
    if (!client) return { ...range, readings: [], truncated: false };

    const key = `${this.generation}:${Math.floor(fromMs / 60_000)}:${Math.floor(toMs / 60_000)}`;
    const hit = this.historyCache.get(key);
    if (hit && this.now() - hit.at < HISTORY_CACHE_TTL_MS) return hit.value;

    const { readings, truncated } = await client.fetchEntries({
      count: HISTORY_MAX_COUNT,
      fromMs,
      toMs,
    });
    const value: HistoryResponse = { ...range, readings: withDeltas(readings), truncated };
    this.historyCache.set(key, { at: this.now(), value });
    while (this.historyCache.size > HISTORY_CACHE_SIZE) {
      this.historyCache.delete(this.historyCache.keys().next().value!);
    }
    return value;
  }
}
