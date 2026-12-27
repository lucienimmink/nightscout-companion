import { EventEmitter } from 'node:events';
import type {
  ConnectionState,
  DashboardResponse,
  GlucoseReading,
  GlucoseSnapshot,
  HistoryResponse,
  PumpStatus,
  SeriesResponse,
  StorageStatsResponse,
  SyncStatus,
  Treatment,
} from '@nsc/contracts';
import type { FastifyBaseLogger } from 'fastify';
import type { ConnectionRepository } from '../connections/repository.ts';
import type { ReadingStore } from '../history/store.ts';
import { NightscoutClient, type ClientOptions } from '../nightscout/client.ts';
import { withDeltas } from '../nightscout/normalize.ts';
import { BatteryHistory } from '../nightscout/battery.ts';
import {
  latestEvent,
  NO_DEVICE_STATUS,
  parseDeviceStatus,
  PUMP_MAX_AGE_MS,
  withoutExpired,
  type DeviceStatus,
} from '../nightscout/pump.ts';
import { UpstreamError } from '../nightscout/http.ts';
import { ReadingCache } from './cache.ts';
import { BasalLoader, type BasalSummary } from '../history/basal-loader.ts';

const DAY_MS = 24 * 3600_000;
type PumpChanges = Omit<PumpStatus, keyof DeviceStatus>;
const NO_CHANGES: PumpChanges = {
  siteChangedAt: null,
  insulinChangedAt: null,
  sensorChangedAt: null,
  pumpDataAt: null,
};
const NO_BASAL: BasalSummary = { basalUnits: null, basalError: null };
const OVERLAP_MS = 15 * 60_000;
const MAX_BACKOFF_MS = 5 * 60_000;
const HISTORY_MAX_COUNT = 10_000;
/** Entries per request to Nightscout; older pages are fetched with an upper time bound. */
const PAGE_SIZE = 1000;
/** A catch-up after downtime may page through this many requests in one poll. */
const LIVE_MAX_PAGES = 200;
/** The history import fetches this much per step, with a pause between steps. */
const IMPORT_CHUNK_MS = 2 * DAY_MS;
const IMPORT_MAX_PAGES = 4;
const IMPORT_DELAY_MS = 2000;
const IMPORT_RETRY_MS = 5 * 60_000;
const PRUNE_EVERY_MS = 3600_000;
const HISTORY_CACHE_TTL_MS = 60_000;
const HISTORY_CACHE_SIZE = 20;
/** Treatments can be edited or deleted upstream, so the 24 h window is re-read, not appended. */
const TREATMENTS_REFRESH_MS = 60_000;
const TREATMENTS_MAX_COUNT = 1000;
const PUMP_REFRESH_MS = 60_000;
/** Loop documents are large (they contain predictions); a few cover several uploaders. */
const DEVICE_STATUS_COUNT = 10;
/** Changes of the set, reservoir and sensor: rare, so looked up less often. */
const CHANGES_REFRESH_MS = 5 * 60_000;
/**
 * How long a set, reservoir or sensor can plausibly be in use. When the last registered change
 * is older, newer ones were not registered, and its age would be wrong: it is left out.
 */
const SITE_MAX_MS = 14 * DAY_MS;
const SENSOR_MAX_MS = 16 * DAY_MS;
/** `enteredBy` and `device` of tconnectsync, which uploads Tandem pumps. */
const TCONNECTSYNC = 'Pump (tconnectsync)';
/** Treatments for long periods (series): enough for 90 days of frequent logging. */
const SERIES_TREATMENTS_MAX_COUNT = 20_000;

export interface SyncServiceOptions {
  repo: ConnectionRepository;
  store: ReadingStore;
  /** Days of readings to import and keep in the database. */
  historyDays: number;
  client: ClientOptions;
  pollIntervalMs: number;
  staleAfterMs: number;
  logger: FastifyBaseLogger;
  now?: () => number;
  random?: () => number;
}

export interface SyncEvents {
  glucose: [readings: GlucoseReading[]];
  treatments: [treatments: Treatment[]];
  pump: [pump: PumpStatus | null];
  status: [status: SyncStatus];
  resync: [reason: 'connection_changed' | 'cache_reset'];
}

/**
 * One poll loop for the single active connection. Browsers never trigger upstream polls;
 * they receive the results via SSE. On errors it backs off exponentially with jitter and
 * keeps the last known data, marked stale, without ever inventing values.
 *
 * Every reading it fetches is also stored, encrypted, in the database (ReadingStore). Between
 * live polls the same loop imports older history from Nightscout, a few days per step, until
 * `historyDays` are stored. History requests are answered from the database wherever the
 * stored readings are complete.
 */
export class SyncService extends EventEmitter<SyncEvents> {
  private readonly cache = new ReadingCache(DAY_MS + OVERLAP_MS, 5000);
  private connection: { id: string; name: string; baseUrl: string } | null = null;
  private client: NightscoutClient | null = null;
  private basal: BasalLoader | null = null;
  private generation = 0;
  private timer: NodeJS.Timeout | undefined;
  private inflight: AbortController | undefined;
  private running: Promise<void> | undefined;
  private historyCache = new Map<string, { at: number; value: HistoryResponse }>();
  /** Series treatments per range, so the page reloading during an import doesn't re-fetch. */
  private seriesTreatmentsCache = new Map<
    string,
    { at: number; value: { treatments: Treatment[]; treatmentsError: string | null } }
  >();
  private status: {
    state: ConnectionState;
    lastSuccessAt: number | null;
    lastAttemptAt: number | null;
    nextAttemptAt: number | null;
    consecutiveFailures: number;
    lastError: { code: string; message: string } | null;
  } = this.initialStatus();
  private lastEmitted = '';
  private treatments: Treatment[] = [];
  private treatmentsFetchedAt: number | null = null;
  private treatmentsError: { code: string; message: string } | null = null;
  private treatmentsKey = '';
  private deviceStatus: DeviceStatus = NO_DEVICE_STATUS;
  private battery = new BatteryHistory();
  private changes: PumpChanges = NO_CHANGES;
  private pumpFetchedAt: number | null = null;
  private changesFetchedAt: number | null = null;
  private pumpError: { code: string; message: string } | null = null;
  private lastLiveAt: number | null = null;
  private forceLive = false;
  private importRetryAt = 0;
  private importErrorCode: string | null = null;
  private lastPruneAt = 0;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly retentionMs: number;

  private readonly opts: SyncServiceOptions;

  constructor(opts: SyncServiceOptions) {
    super();
    this.opts = opts;
    this.now = opts.now ?? Date.now;
    this.random = opts.random ?? Math.random;
    this.retentionMs = opts.historyDays * DAY_MS;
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
    this.seriesTreatmentsCache.clear();
    this.status = this.initialStatus();
    this.treatments = [];
    this.treatmentsFetchedAt = null;
    this.treatmentsError = null;
    this.treatmentsKey = '';
    this.deviceStatus = NO_DEVICE_STATUS;
    this.battery = new BatteryHistory();
    this.changes = NO_CHANGES;
    this.pumpFetchedAt = null;
    this.changesFetchedAt = null;
    this.pumpError = null;
    this.connection = null;
    this.client = null;
    this.basal = null;
    this.lastLiveAt = null;
    this.forceLive = false;
    this.importRetryAt = 0;
    this.importErrorCode = null;
    this.lastPruneAt = 0;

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
        this.basal = new BasalLoader(this.client, this.now);
        this.connection = { id: active.id, name: active.name, baseUrl: active.baseUrl };
      } catch (err) {
        this.connection = { id: active.id, name: active.name, baseUrl: active.baseUrl };
        this.status.lastError = { code: 'blocked', message: (err as Error).message };
        this.opts.logger.warn(
          { connectionId: active.id },
          'active connection is not allowed by upstream policy',
        );
      }
      this.loadStored(this.connection);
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

  /** Exposed for tests: runs one live poll immediately. */
  async pollNow(): Promise<void> {
    clearTimeout(this.timer);
    this.forceLive = true;
    await this.poll(this.generation);
  }

  /** Exposed for tests: runs one history import step immediately. */
  async importNow(): Promise<void> {
    clearTimeout(this.timer);
    const client = this.client;
    if (client && this.connection) {
      await this.importStep(
        client,
        this.connection.id,
        this.generation,
        new AbortController().signal,
      );
    }
  }

  /**
   * Fills the in-memory 24 h with what is stored, so the dashboard has the last known data
   * right after a restart (marked stale until a poll succeeds). A changed URL means another
   * Nightscout, so its stored readings are dropped.
   */
  private loadStored(conn: { id: string; baseUrl: string }): void {
    const { store, logger } = this.opts;
    try {
      const cov = store.coverage(conn.id);
      if (cov && cov.sourceUrl !== conn.baseUrl) {
        store.clear(conn.id);
        logger.info({ connectionId: conn.id }, 'nightscout url changed, stored readings removed');
        return;
      }
      const now = this.now();
      this.cache.merge(store.range(conn.id, now - DAY_MS - OVERLAP_MS, now + 5 * 60_000), now);
    } catch (err) {
      store.clear(conn.id);
      logger.error({ err, connectionId: conn.id }, 'stored readings unreadable, importing again');
    }
  }

  /** One tick: a live poll when due, otherwise one step of the history import. */
  private async poll(gen: number): Promise<void> {
    const client = this.client;
    const conn = this.connection;
    if (!client || !conn) return;
    const controller = new AbortController();
    this.inflight = controller;
    try {
      const now = this.now();
      const liveDue =
        this.forceLive ||
        this.lastLiveAt === null ||
        this.status.consecutiveFailures > 0 ||
        now - this.lastLiveAt >= this.opts.pollIntervalMs - 1000;
      this.forceLive = false;
      if (liveDue) {
        try {
          await this.pollLive(client, conn, gen, controller.signal);
        } catch (err) {
          if (gen === this.generation) this.handleFailure(err);
          return;
        }
        if (gen !== this.generation) return;
        await this.refreshTreatments(client, gen, controller.signal);
        if (gen !== this.generation) return;
        await this.refreshPump(client, gen, controller.signal);
      } else {
        await this.importStep(client, conn.id, gen, controller.signal);
      }
      if (gen !== this.generation) return;
      const untilLive = Math.max(0, (this.lastLiveAt ?? 0) + this.opts.pollIntervalMs - this.now());
      this.schedule(this.importPending(conn.id) ? Math.min(untilLive, IMPORT_DELAY_MS) : untilLive);
      if (liveDue) this.emitStatus(false);
    } finally {
      if (this.inflight === controller) this.inflight = undefined;
    }
  }

  /**
   * Fetches everything since the stored readings end (or the last 24 h), stores it and
   * updates the in-memory 24 h. After downtime this pages back until the gap is closed.
   */
  private async pollLive(
    client: NightscoutClient,
    conn: { id: string; baseUrl: string },
    gen: number,
    signal: AbortSignal,
  ): Promise<void> {
    const { store, logger } = this.opts;
    const now = this.now();
    this.status.lastAttemptAt = now;
    const cov = store.coverage(conn.id);
    const continues = cov !== null && cov.toMs >= now - this.retentionMs;
    const fromMs = continues ? cov.toMs - OVERLAP_MS : now - DAY_MS - OVERLAP_MS;
    const { readings, completeFromMs } = await this.fetchRange(
      client,
      fromMs,
      undefined,
      signal,
      LIVE_MAX_PAGES,
    );
    if (gen !== this.generation) return;

    store.merge(conn.id, readings);
    // Contiguous with what was stored: extend it. Otherwise a new period starts here and the
    // import fills in the rest.
    const joined = continues && completeFromMs <= cov.toMs;
    store.setCoverage(conn.id, {
      sourceUrl: conn.baseUrl,
      fromMs: joined ? cov.fromMs : completeFromMs,
      toMs: now,
    });
    if (now - this.lastPruneAt >= PRUNE_EVERY_MS) {
      this.lastPruneAt = now;
      const removed = store.prune(conn.id, now - this.retentionMs);
      if (removed > 0) logger.debug({ days: removed }, 'removed stored readings past retention');
    }

    const added = this.cache.merge(readings, this.now());
    const recoveredAfter = this.status.consecutiveFailures;
    this.lastLiveAt = this.now();
    this.status = {
      ...this.status,
      state: 'connected',
      lastSuccessAt: this.now(),
      consecutiveFailures: 0,
      lastError: null,
    };
    if (recoveredAfter > 0) {
      logger.info({ failures: recoveredAfter }, 'nightscout reachable again');
    }
    logger.debug({ received: readings.length, added: added.length }, 'nightscout poll');
    if (added.length > 0) {
      this.historyCache.clear();
      this.emit('glucose', added);
    }
  }

  /**
   * All entries in [fromMs, toMs]. Nightscout returns the newest `count` entries of a range,
   * so a full page means older ones were cut off: the next request ends just before the
   * oldest one received. `completeFromMs` is the start of what was fetched completely.
   */
  private async fetchRange(
    client: NightscoutClient,
    fromMs: number,
    toMs: number | undefined,
    signal: AbortSignal,
    maxPages: number,
  ): Promise<{ readings: GlucoseReading[]; completeFromMs: number }> {
    const all: GlucoseReading[] = [];
    let upper = toMs;
    for (let page = 0; page < maxPages; page++) {
      const { readings, truncated } = await client.fetchEntries(
        { count: PAGE_SIZE, fromMs, ...(upper === undefined ? {} : { toMs: upper }) },
        signal,
      );
      all.push(...readings);
      if (!truncated) return { readings: all, completeFromMs: fromMs };
      const oldest = readings[0];
      if (!oldest) break;
      upper = Date.parse(oldest.timestamp) - 1;
      if (upper < fromMs) return { readings: all, completeFromMs: fromMs };
    }
    const oldestMs = all.reduce((min, r) => Math.min(min, Date.parse(r.timestamp)), Infinity);
    return { readings: all, completeFromMs: Number.isFinite(oldestMs) ? oldestMs : this.now() };
  }

  private importPending(connectionId: string): boolean {
    if (this.now() < this.importRetryAt) return false;
    const cov = this.opts.store.coverage(connectionId);
    return cov !== null && cov.fromMs > this.now() - this.retentionMs;
  }

  /**
   * One step of the history import: the days just before the stored period. Best effort: a
   * failure never affects the live data; it is retried after a few minutes.
   */
  private async importStep(
    client: NightscoutClient,
    connectionId: string,
    gen: number,
    signal: AbortSignal,
  ): Promise<void> {
    const { store, logger } = this.opts;
    const cov = store.coverage(connectionId);
    const target = this.now() - this.retentionMs;
    if (!cov || cov.fromMs <= target) return;
    const chunkFrom = Math.max(target, cov.fromMs - IMPORT_CHUNK_MS);
    try {
      const { readings, completeFromMs } = await this.fetchRange(
        client,
        chunkFrom,
        cov.fromMs,
        signal,
        IMPORT_MAX_PAGES,
      );
      if (gen !== this.generation) return;
      store.merge(connectionId, readings);
      const latest = store.coverage(connectionId) ?? cov;
      store.setCoverage(connectionId, {
        ...latest,
        fromMs: Math.min(latest.fromMs, completeFromMs),
      });
      this.importErrorCode = null;
      if (completeFromMs <= target) {
        logger.info({ days: this.opts.historyDays }, 'history import complete');
      } else {
        logger.debug({ received: readings.length }, 'history import step');
      }
    } catch (err) {
      if (gen !== this.generation) return;
      this.importRetryAt = this.now() + IMPORT_RETRY_MS;
      const e = err instanceof UpstreamError ? err : undefined;
      const code = e?.kind ?? 'internal';
      if (!e) logger.error({ err }, 'unexpected history import error');
      else {
        logger[this.importErrorCode === code ? 'debug' : 'warn'](
          { kind: e.kind, status: e.status },
          'history import failed, retrying later',
        );
      }
      this.importErrorCode = code;
    }
  }

  /** Best effort: a treatments failure never affects glucose data or the sync state. */
  private async refreshTreatments(client: NightscoutClient, gen: number, signal: AbortSignal) {
    const now = this.now();
    if (
      this.treatmentsFetchedAt !== null &&
      now - this.treatmentsFetchedAt < TREATMENTS_REFRESH_MS
    ) {
      return;
    }
    this.treatmentsFetchedAt = now;
    try {
      const { treatments } = await client.fetchTreatments(
        { count: TREATMENTS_MAX_COUNT, fromMs: now - DAY_MS - OVERLAP_MS },
        signal,
      );
      if (gen !== this.generation) return;
      const hadError = this.treatmentsError !== null;
      this.treatmentsError = null;
      const key = JSON.stringify(treatments);
      if (key !== this.treatmentsKey) {
        this.treatmentsKey = key;
        this.treatments = treatments;
        this.historyCache.clear();
        this.emit('treatments', treatments);
      } else if (hadError) {
        this.emitStatus(true);
      }
    } catch (err) {
      if (gen !== this.generation) return;
      const e = err instanceof UpstreamError ? err : undefined;
      const denied = e?.kind === 'http_status' && (e.status === 401 || e.status === 403);
      const next = {
        code: denied ? 'unauthorized' : (e?.kind ?? 'internal'),
        message: denied
          ? 'No permission to read treatments (the token needs the "readable" role).'
          : (e?.message ?? 'Could not load treatments'),
      };
      if (this.treatmentsError?.code !== next.code) {
        this.treatmentsError = next;
        this.opts.logger.warn({ kind: e?.kind, status: e?.status }, 'nightscout treatments failed');
        this.emitStatus(true);
      }
    }
  }

  /**
   * Pump, loop and site/sensor changes. Best effort, like treatments: a failure keeps what is
   * known (every part is shown with its age) and never affects glucose data.
   */
  private async refreshPump(client: NightscoutClient, gen: number, signal: AbortSignal) {
    const now = this.now();
    if (this.pumpFetchedAt !== null && now - this.pumpFetchedAt < PUMP_REFRESH_MS) return;
    this.pumpFetchedAt = now;
    const before = JSON.stringify(this.getPump());
    const changesDue =
      this.changesFetchedAt === null || now - this.changesFetchedAt >= CHANGES_REFRESH_MS;
    if (changesDue) this.changesFetchedAt = now;
    const [status, changes] = await Promise.allSettled([
      this.fetchDeviceStatus(client, now, changesDue, signal),
      changesDue ? this.fetchChanges(client, now, signal) : this.changes,
    ]);
    if (gen !== this.generation) return;

    if (changes.status === 'fulfilled') this.changes = changes.value;
    else {
      // Usually the same cause as a treatments failure, which is reported already.
      this.changesFetchedAt = null;
      this.opts.logger.debug({ err: changes.reason }, 'nightscout site and sensor changes failed');
    }

    const errorBefore = this.pumpError?.code;
    if (status.status === 'fulfilled') {
      this.deviceStatus = parseDeviceStatus(status.value, this.deviceStatus, now);
      this.pumpError = null;
      this.battery.add(status.value, now);
      await this.batteryStep(client, now, signal);
      if (gen !== this.generation) return;
    } else {
      const e = status.reason instanceof UpstreamError ? status.reason : undefined;
      const denied = e?.kind === 'http_status' && (e.status === 401 || e.status === 403);
      this.pumpError = {
        code: denied ? 'unauthorized' : (e?.kind ?? 'internal'),
        message: denied
          ? 'No permission to read the pump status.'
          : (e?.message ?? 'Could not load the pump status'),
      };
      if (this.pumpError.code !== errorBefore) {
        this.opts.logger.warn(
          { kind: e?.kind, status: e?.status, ...(e ? {} : { err: status.reason }) },
          'nightscout device status failed',
        );
      }
    }
    const pump = this.getPump();
    if (JSON.stringify(pump) !== before) this.emit('pump', pump);
    if (this.pumpError?.code !== errorBefore) this.emitStatus(true);
  }

  /**
   * The newest documents. A phone that uploads its own battery every few minutes crowds out the
   * ones tconnectsync sends (hours late), so the newest of those is asked for separately.
   */
  private async fetchDeviceStatus(
    client: NightscoutClient,
    now: number,
    withTandem: boolean,
    signal: AbortSignal,
  ) {
    const fromMs = now - PUMP_MAX_AGE_MS;
    const [recent, tandem] = await Promise.all([
      client.fetchDeviceStatus({ count: DEVICE_STATUS_COUNT, fromMs }, signal),
      withTandem
        ? client.fetchDeviceStatus({ count: 1, fromMs, device: TCONNECTSYNC }, signal)
        : [],
    ]);
    return [...recent, ...tandem];
  }

  /** Looks up earlier battery values, a day per refresh. A failed step is tried again later. */
  private async batteryStep(client: NightscoutClient, now: number, signal: AbortSignal) {
    const battery = this.battery;
    const slots = battery.missingSlots();
    if (slots.length === 0) return;
    try {
      const found = await Promise.all(
        slots.map((slot) => client.fetchDeviceStatus({ count: 1, ...slot }, signal)),
      );
      battery.add(found.flat(), now);
      battery.slotsDone();
    } catch (err) {
      this.opts.logger.debug({ err }, 'nightscout battery history failed');
    }
  }

  private async fetchChanges(client: NightscoutClient, now: number, signal: AbortSignal) {
    const latest = async (
      query: { eventType: string } | { enteredBy: string },
      maxAgeMs: number,
    ) => {
      const { items } = await client.fetchTreatmentsOfType(
        { ...query, count: 1, fromMs: now - maxAgeMs, toMs: now },
        signal,
      );
      return latestEvent(items, now);
    };
    const [siteChangedAt, insulinChangedAt, change, start, stop, pumpDataAt] = await Promise.all([
      latest({ eventType: 'Site Change' }, SITE_MAX_MS),
      latest({ eventType: 'Insulin Change' }, SITE_MAX_MS),
      latest({ eventType: 'Sensor Change' }, SENSOR_MAX_MS),
      latest({ eventType: 'Sensor Start' }, SENSOR_MAX_MS),
      latest({ eventType: 'Sensor Stop' }, SENSOR_MAX_MS),
      latest({ enteredBy: TCONNECTSYNC }, PUMP_MAX_AGE_MS),
    ]);
    // UTC ISO strings sort by time.
    const started =
      [change, start]
        .filter((v) => v !== null)
        .sort()
        .at(-1) ?? null;
    const sensorChangedAt = started && stop && stop > started ? null : started;
    return { siteChangedAt, insulinChangedAt, sensorChangedAt, pumpDataAt };
  }

  /** The pump status, or null when Nightscout has nothing about a pump or sensor change. */
  private getPump(): PumpStatus | null {
    const status = withoutExpired(this.deviceStatus, this.now());
    const batteryEmptyAt =
      status.pump?.batteryPercent === undefined ? null : this.battery.emptyAt();
    if (status.pump && batteryEmptyAt) status.pump = { ...status.pump, batteryEmptyAt };
    const pump = { ...status, ...this.changes };
    return Object.values(pump).some((v) => v !== null) ? pump : null;
  }

  private handleFailure(err: unknown): void {
    const failures = this.status.consecutiveFailures + 1;
    const e = err instanceof UpstreamError ? err : undefined;
    const authProblem = e?.kind === 'http_status' && (e.status === 401 || e.status === 403);
    const fatal = authProblem || e?.kind === 'blocked';
    const code = e ? (authProblem ? 'unauthorized' : e.kind) : 'internal';
    const message = e?.message ?? 'Unexpected synchronisation error';
    if (!e) this.opts.logger.error({ err }, 'unexpected sync error');
    else {
      // Once per outage (or when the cause changes); every retry only in debug mode.
      const changed = failures === 1 || this.status.lastError?.code !== code;
      this.opts.logger[changed ? 'warn' : 'debug'](
        { kind: e.kind, status: e.status, failures },
        'nightscout poll failed',
      );
    }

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
      treatmentsError: this.treatmentsError,
      pumpError: this.pumpError,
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
      treatments: this.treatmentsInRange(now - DAY_MS, now + 5 * 60_000),
    };
  }

  getDashboard(): DashboardResponse {
    return {
      connection: this.connection,
      snapshot: this.getSnapshot(),
      sync: this.getSyncStatus(),
      pump: this.getPump(),
    };
  }

  private treatmentsInRange(fromMs: number, toMs: number): Treatment[] {
    return this.treatments.filter((t) => {
      const ms = Date.parse(t.timestamp);
      return ms >= fromMs && ms <= toMs;
    });
  }

  /** Treatments for a history range; errors are reported, not thrown. */
  private async historyTreatments(
    client: NightscoutClient,
    fromMs: number,
    toMs: number,
    count = TREATMENTS_MAX_COUNT * 5,
  ): Promise<{ treatments: Treatment[]; treatmentsError: string | null }> {
    const cachedFrom = this.treatmentsFetchedAt === null ? null : this.treatmentsFetchedAt - DAY_MS;
    if (cachedFrom !== null && fromMs >= cachedFrom && this.treatmentsError === null) {
      return { treatments: this.treatmentsInRange(fromMs, toMs), treatmentsError: null };
    }
    try {
      const { treatments, truncated } = await client.fetchTreatments({ count, fromMs, toMs });
      if (truncated) {
        return {
          treatments: [],
          treatmentsError: 'There are too many treatments in this period to show them all.',
        };
      }
      return { treatments, treatmentsError: null };
    } catch (err) {
      const e = err instanceof UpstreamError ? err : undefined;
      const denied = e?.kind === 'http_status' && (e.status === 401 || e.status === 403);
      return {
        treatments: [],
        treatmentsError: denied
          ? 'No permission to read treatments.'
          : 'Treatments could not be loaded.',
      };
    }
  }

  /** Basal of a period, from the Nightscout profile and temp basals (see history/basal.ts). */
  private basalSummary(fromMs: number, toMs: number): Promise<BasalSummary> {
    return this.basal ? this.basal.summary(fromMs, toMs) : Promise.resolve(NO_BASAL);
  }

  /** What is stored for the active connection (see ReadingStore.stats), or null without one. */
  storedReadings(): StorageStatsResponse['readings'] {
    const conn = this.connection;
    if (!conn) return null;
    const st = this.opts.store.stats(conn.id);
    const cov = this.opts.store.coverage(conn.id);
    const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
    return {
      connectionName: conn.name,
      count: st.count,
      days: st.days,
      oldest: iso(st.oldestMs),
      newest: iso(st.newestMs),
      completeFrom: iso(cov?.fromMs ?? null),
      completeTo: iso(cov?.toMs ?? null),
      rawBytes: st.rawBytes,
      storedBytes: st.storedBytes,
      intervalSeconds: st.intervalSeconds,
      retentionDays: Math.round(this.retentionMs / DAY_MS),
      importing: this.client !== null && (cov === null || this.importPending(conn.id)),
    };
  }

  hasActiveConnection(): boolean {
    return this.client !== null;
  }

  /**
   * History for an arbitrary range: from the database when the stored readings cover it,
   * else from Nightscout (while the import has not reached that far back yet).
   */
  async getHistory(fromMs: number, toMs: number): Promise<HistoryResponse> {
    const range = { from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString() };
    const conn = this.connection;
    const cov = conn ? this.opts.store.coverage(conn.id) : null;
    if (conn && cov && fromMs >= cov.fromMs) {
      const client = this.client;
      const [t, b] = await Promise.all([
        client
          ? this.historyTreatments(client, fromMs, toMs)
          : { treatments: [], treatmentsError: null },
        this.basalSummary(fromMs, toMs),
      ]);
      const readings = this.opts.store.range(conn.id, fromMs, toMs);
      return { ...range, readings, truncated: false, ...t, ...b };
    }
    const client = this.client;
    if (!client)
      return {
        ...range,
        readings: [],
        truncated: false,
        treatments: [],
        treatmentsError: null,
        ...NO_BASAL,
      };

    const key = `${this.generation}:${Math.floor(fromMs / 60_000)}:${Math.floor(toMs / 60_000)}`;
    const hit = this.historyCache.get(key);
    if (hit && this.now() - hit.at < HISTORY_CACHE_TTL_MS) return hit.value;

    const [{ readings, truncated }, t, b] = await Promise.all([
      client.fetchEntries({ count: HISTORY_MAX_COUNT, fromMs, toMs }),
      this.historyTreatments(client, fromMs, toMs),
      this.basalSummary(fromMs, toMs),
    ]);
    const value: HistoryResponse = {
      ...range,
      readings: withDeltas(readings),
      truncated,
      ...t,
      ...b,
    };
    this.historyCache.set(key, { at: this.now(), value });
    while (this.historyCache.size > HISTORY_CACHE_SIZE) {
      this.historyCache.delete(this.historyCache.keys().next().value!);
    }
    return value;
  }

  /** Treatments of a long period, at most one Nightscout request per range and minute. */
  private async seriesTreatments(fromMs: number, toMs: number) {
    const client = this.client;
    if (!client) return { treatments: [], treatmentsError: null };
    const key = `${this.generation}:${Math.floor(fromMs / 60_000)}:${Math.floor(toMs / 60_000)}`;
    const hit = this.seriesTreatmentsCache.get(key);
    if (hit && this.now() - hit.at < HISTORY_CACHE_TTL_MS) return hit.value;
    const value = await this.historyTreatments(client, fromMs, toMs, SERIES_TREATMENTS_MAX_COUNT);
    this.seriesTreatmentsCache.set(key, { at: this.now(), value });
    while (this.seriesTreatmentsCache.size > HISTORY_CACHE_SIZE) {
      this.seriesTreatmentsCache.delete(this.seriesTreatmentsCache.keys().next().value!);
    }
    return value;
  }

  /**
   * Values only, for long periods (insights): the readings straight from the database, never
   * from Nightscout; only the treatments and the basal come from Nightscout (cached for a
   * minute). `storedFrom` says where the stored readings start, so a period before it is
   * reported as not available instead of looking like missing data.
   */
  async getSeries(fromMs: number, toMs: number): Promise<SeriesResponse> {
    const conn = this.connection;
    const cov = conn ? this.opts.store.coverage(conn.id) : null;
    const { t, v } = conn ? this.opts.store.values(conn.id, fromMs, toMs) : { t: [], v: [] };
    const [t2, b] = await Promise.all([
      this.seriesTreatments(fromMs, toMs),
      this.basalSummary(fromMs, toMs),
    ]);
    return {
      ...t2,
      ...b,
      from: new Date(fromMs).toISOString(),
      to: new Date(toMs).toISOString(),
      times: t.map((ms) => Math.round(ms / 1000)),
      values: v,
      storedFrom: cov ? new Date(cov.fromMs).toISOString() : null,
      importing:
        conn !== null && this.client !== null && (cov === null || this.importPending(conn.id)),
    };
  }
}
