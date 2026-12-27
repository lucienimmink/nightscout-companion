import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import { ConnectionRepository } from '../src/connections/repository.ts';
import { UpstreamPolicy } from '../src/nightscout/ssrf.ts';
import { openDatabase } from '../src/persistence/db.ts';
import { SecretStore } from '../src/persistence/secrets.ts';
import { SyncService } from '../src/sync/service.ts';
import { ReadingStore } from '../src/history/store.ts';
import { randomBytes } from 'node:crypto';
import { startMockNightscout, syntheticEntries, type MockNightscout } from './helpers.ts';

let mock: MockNightscout;
let sync: SyncService;
let clock: number;

function setup(logger = pino({ level: 'silent' }), opts: { historyDays?: number } = {}) {
  const db = openDatabase(':memory:');
  const keys = { current: randomBytes(32), previous: [] };
  const repo = new ConnectionRepository(db, new SecretStore(db, keys));
  const store = new ReadingStore(db, keys);
  const c = repo.create({ name: 'Mock', baseUrl: mock.url, authType: 'none' });
  repo.activate(c.id);
  sync = new SyncService({
    repo,
    store,
    historyDays: opts.historyDays ?? 90,
    client: { policy: new UpstreamPolicy(['127.0.0.1']), timeoutMs: 500, maxBytes: 1_000_000 },
    pollIntervalMs: 30_000,
    staleAfterMs: 15 * 60_000,
    logger,
    now: () => clock,
    random: () => 0.5,
  });
  return { repo, store, db, connectionId: c.id };
}

beforeEach(async () => {
  mock = await startMockNightscout();
  clock = Date.now();
});
afterEach(async () => {
  await sync?.stop();
  await mock.close();
});

describe('SyncService', () => {
  it('loads 24h of history, then only polls for new readings', async () => {
    mock.entries = syntheticEntries(300, clock - 60_000);
    setup();
    sync.reload();
    await sync.pollNow();
    const snap = sync.getSnapshot();
    expect(snap.history.length).toBeGreaterThan(280);
    expect(snap.history.length).toBeLessThanOrEqual(289);
    expect(snap.current?.valueMgDl).toBeDefined();
    expect(snap.stale).toBe(false);
    expect(snap.connectionStatus).toBe('connected');

    const added: unknown[] = [];
    sync.on('glucose', (r) => added.push(...r));
    mock.entries.unshift(...syntheticEntries(1, clock, 1, 150));
    await sync.pollNow();
    expect(added).toHaveLength(1);
    // The incremental poll asks only for a short window.
    const last = mock.requests.at(-1)!;
    expect(Number(last.query.get('find[date][$gte]'))).toBeGreaterThan(clock - 20 * 60_000);
    expect(sync.getSnapshot().current?.valueMgDl).toBe(150);
  });

  it('marks data stale when the latest reading is too old, without inventing values', async () => {
    mock.entries = syntheticEntries(10, clock - 30 * 60_000);
    setup();
    sync.reload();
    await sync.pollNow();
    const snap = sync.getSnapshot();
    expect(snap.stale).toBe(true);
    expect(snap.current?.timestamp).toBe(new Date(clock - 30 * 60_000).toISOString());
  });

  it('keeps last known data on errors, degrades, and backs off with a growing delay', async () => {
    mock.entries = syntheticEntries(5, clock - 60_000);
    setup();
    sync.reload();
    await sync.pollNow();
    mock.mode = '500';
    const delays: number[] = [];
    for (let i = 0; i < 3; i++) {
      await sync.pollNow();
      const s = sync.getSyncStatus();
      delays.push(Date.parse(s.nextAttemptAt!) - clock);
    }
    const status = sync.getSyncStatus();
    expect(status.state).toBe('degraded');
    expect(status.consecutiveFailures).toBe(3);
    expect(status.lastError?.code).toBe('http_status');
    expect(delays[1]).toBeGreaterThan(delays[0]!);
    expect(delays[2]).toBeGreaterThan(delays[1]!);
    expect(sync.getSnapshot().history).toHaveLength(5);

    mock.mode = 'ok';
    await sync.pollNow();
    expect(sync.getSyncStatus().state).toBe('connected');
  });

  it('logs an outage once and its recovery, and each retry only in debug mode', async () => {
    const logs = (level: string) => {
      const lines: { msg: string; level: number }[] = [];
      const stream = { write: (l: string) => lines.push(JSON.parse(l)) };
      return { lines, logger: pino({ level }, stream) };
    };
    for (const level of ['info', 'debug']) {
      const { lines, logger } = logs(level);
      mock.mode = 'ok';
      mock.entries = syntheticEntries(5, clock - 60_000);
      setup(logger);
      sync.reload();
      await sync.pollNow();
      mock.mode = '500';
      for (let i = 0; i < 3; i++) await sync.pollNow();
      mock.mode = 'ok';
      await sync.pollNow();
      const msgs = lines.map((l) => l.msg);
      const failed = msgs.filter((m) => m === 'nightscout poll failed').length;
      expect(failed).toBe(level === 'info' ? 1 : 3);
      expect(msgs.filter((m) => m === 'nightscout reachable again')).toHaveLength(1);
      expect(msgs.includes('nightscout poll')).toBe(level === 'debug');
      await sync.stop();
    }
  });

  it('reports disconnected on authentication errors', async () => {
    mock.mode = '401';
    setup();
    sync.reload();
    await sync.pollNow();
    expect(sync.getSyncStatus()).toMatchObject({
      state: 'disconnected',
      lastError: { code: 'unauthorized' },
    });
    expect(sync.getSnapshot()).toMatchObject({ current: null, stale: true });
  });

  it('honours Retry-After on HTTP 429', async () => {
    mock.mode = '429';
    setup();
    sync.reload();
    await sync.pollNow();
    const s = sync.getSyncStatus();
    expect(s.lastError?.code).toBe('http_status');
    expect(Date.parse(s.nextAttemptAt!) - clock).toBeGreaterThanOrEqual(1000);
  });

  it('handles timeouts as failures', async () => {
    mock.mode = 'slow';
    setup();
    sync.reload();
    await sync.pollNow();
    expect(sync.getSyncStatus().lastError?.code).toBe('timeout');
  });

  it('loads treatments with the glucose poll and re-reads them at most once a minute', async () => {
    mock.entries = syntheticEntries(5, clock - 60_000);
    mock.treatments = [
      {
        _id: 't1',
        created_at: new Date(clock - 3600_000).toISOString(),
        eventType: 'Meal Bolus',
        carbs: 30,
        insulin: 3,
      },
    ];
    setup();
    sync.reload();
    const emitted: unknown[] = [];
    sync.on('treatments', (t) => emitted.push(t));
    await sync.pollNow();
    expect(sync.getSnapshot().treatments).toMatchObject([
      { id: 't1', carbsGrams: 30, insulinUnits: 3 },
    ]);
    expect(emitted).toHaveLength(1);

    mock.treatments.push({
      _id: 't2',
      created_at: new Date(clock - 60_000).toISOString(),
      carbs: 12,
    });
    await sync.pollNow();
    expect(sync.getSnapshot().treatments).toHaveLength(1); // within the refresh interval
    clock += 61_000;
    await sync.pollNow();
    expect(sync.getSnapshot().treatments.map((t) => t.id)).toEqual(['t1', 't2']);
    expect(emitted).toHaveLength(2);

    // Deleted upstream: gone after the next refresh.
    mock.treatments = mock.treatments.filter((t) => t._id !== 't1');
    clock += 61_000;
    await sync.pollNow();
    expect(sync.getSnapshot().treatments.map((t) => t.id)).toEqual(['t2']);
  });

  it('keeps glucose connected when treatments are not permitted', async () => {
    mock.entries = syntheticEntries(5, clock - 60_000);
    mock.treatmentsMode = 'denied';
    setup();
    sync.reload();
    await sync.pollNow();
    const status = sync.getSyncStatus();
    expect(status.state).toBe('connected');
    expect(status.lastError).toBeNull();
    expect(status.treatmentsError?.code).toBe('unauthorized');
    expect(sync.getSnapshot().history).toHaveLength(5);
    expect(sync.getSnapshot().treatments).toEqual([]);
  });

  it('loads the pump status, emits changes, and keeps it through a failure', async () => {
    const at = (min: number) => new Date(clock - min * 60_000).toISOString();
    mock.entries = syntheticEntries(5, clock - 60_000);
    mock.deviceStatus = [{ created_at: at(1), pump: { reservoir: 90 } }];
    mock.treatments = [
      { _id: 's1', eventType: 'Site Change', created_at: at(3000) },
      { _id: 's2', eventType: 'Sensor Start', created_at: at(9000) },
      { _id: 's3', eventType: 'Sensor Change', created_at: at(8000) },
    ];
    const [site, sensor] = [at(3000), at(8000)];
    setup();
    sync.reload();
    const emitted: unknown[] = [];
    sync.on('pump', (p) => emitted.push(p));
    await sync.pollNow();
    expect(sync.getDashboard().pump).toMatchObject({
      pump: { reservoirUnits: 90 },
      iob: null,
      siteChangedAt: site,
      sensorChangedAt: sensor,
    });
    expect(emitted).toHaveLength(1);

    clock += 61_000;
    mock.deviceStatusMode = '500';
    await sync.pollNow();
    expect(sync.getSyncStatus()).toMatchObject({
      state: 'connected',
      pumpError: { code: 'http_status' },
    });
    expect(sync.getDashboard().pump?.pump?.reservoirUnits).toBe(90);

    clock += 61_000;
    mock.deviceStatusMode = 'ok';
    await sync.pollNow();
    expect(sync.getSyncStatus().pumpError).toBeNull();
    expect(emitted).toHaveLength(1);
  });

  it('t:slim via tconnectsync: finds its status between phone uploads', async () => {
    const at = (min: number) => new Date(clock - min * 60_000).toISOString();
    const by = 'Pump (tconnectsync)';
    mock.entries = syntheticEntries(5, clock - 60_000);
    mock.deviceStatus = [
      ...Array.from({ length: 200 }, (_, i) => ({ created_at: at(i * 5), uploaderBattery: 50 })),
      { device: by, created_at: at(1100), pump: { battery: { percent: 65, voltage: 3.9 } } },
    ];
    mock.treatments = [
      { eventType: 'Temp Basal', enteredBy: by, created_at: at(330) },
      { eventType: 'Insulin Change', enteredBy: by, created_at: at(3500) },
      { eventType: 'Bolus', enteredBy: 'someone else', created_at: at(5), insulin: 1 },
    ];
    const [battery, data, insulin] = [at(1100), at(330), at(3500)];
    setup();
    sync.reload();
    await sync.pollNow();
    expect(sync.getDashboard().pump).toMatchObject({
      pump: { batteryPercent: 65, at: battery },
      pumpDataAt: data,
      insulinChangedAt: insulin,
    });
  });

  it('estimates when the battery is empty from earlier values, and retries a failed lookup', async () => {
    const at = (min: number) => new Date(clock - min * 60_000).toISOString();
    const by = 'Pump (tconnectsync)';
    mock.entries = syntheticEntries(5, clock - 60_000);
    // 1% per hour, a value every 30 minutes for 3 days, between those of a phone.
    mock.deviceStatus = Array.from({ length: 144 }, (_, i) => [
      { created_at: at(i * 30), uploaderBattery: 50 },
      { device: by, created_at: at(i * 30 + 1), pump: { battery: { percent: 20 + i / 2 } } },
    ]).flat();
    const start = clock;
    setup();
    sync.reload();
    await sync.pollNow();
    const hoursLeft = () => {
      const empty = sync.getDashboard().pump?.pump?.batteryEmptyAt;
      return empty === undefined ? null : (Date.parse(empty) - start) / 3600_000;
    };
    expect(hoursLeft()).toBeCloseTo(20, 0);
    const lookups = () =>
      mock.requests.filter(
        (r) => r.path.endsWith('devicestatus.json') && r.query.has('find[created_at][$lte]'),
      ).length;
    expect(lookups()).toBe(4);
    for (let i = 0; i < 9; i++) {
      clock += 61_000;
      mock.deviceStatusMode = i === 0 ? '500' : 'ok';
      await sync.pollNow();
    }
    expect(lookups()).toBe(28); // a week, once
    expect(hoursLeft()).toBeCloseTo(20, 0);
  });

  it('shows no sensor age when the last start is too old or the sensor was stopped', async () => {
    const at = (days: number) => new Date(clock - days * 86_400_000).toISOString();
    for (const treatments of [
      [{ eventType: 'Sensor Start', created_at: at(38) }],
      [
        { eventType: 'Sensor Start', created_at: at(5) },
        { eventType: 'Sensor Stop', created_at: at(1) },
      ],
    ]) {
      mock.entries = syntheticEntries(5, clock - 60_000);
      mock.treatments = treatments;
      setup();
      sync.reload();
      await sync.pollNow();
      expect(sync.getDashboard().pump).toBeNull();
      await sync.stop();
    }
  });

  it('keeps glucose connected when the pump status is not permitted, and has none for CGM only', async () => {
    mock.entries = syntheticEntries(5, clock - 60_000);
    mock.deviceStatusMode = 'denied';
    setup();
    sync.reload();
    await sync.pollNow();
    expect(sync.getSyncStatus()).toMatchObject({
      state: 'connected',
      lastError: null,
      treatmentsError: null,
      pumpError: { code: 'unauthorized' },
    });
    expect(sync.getDashboard().pump).toBeNull();
  });

  it('clears the cache and emits resync when the connection changes', async () => {
    mock.entries = syntheticEntries(5, clock - 60_000);
    const { repo } = setup();
    sync.reload();
    await sync.pollNow();
    const reasons: string[] = [];
    sync.on('resync', (r) => reasons.push(r));
    const other = repo.create({ name: 'Other', baseUrl: mock.url, authType: 'none' });
    repo.activate(other.id);
    sync.reload();
    expect(reasons).toEqual(['connection_changed']);
    expect(sync.getSnapshot().history).toHaveLength(0);
    expect(sync.getDashboard().connection?.id).toBe(other.id);
  });

  describe('stored history', () => {
    const DAY = 86_400_000;
    const sgvRequests = () => mock.requests.filter((r) => r.path.endsWith('sgv.json'));

    it('stores what it polls and imports older history in steps, in the background', async () => {
      mock.entries = syntheticEntries(288 * 10, clock - 60_000); // 10 days
      const { store, connectionId } = setup(undefined, { historyDays: 5 });
      sync.reload();
      await sync.pollNow();
      const first = store.coverage(connectionId)!;
      expect(clock - first.fromMs).toBeLessThan(DAY + 20 * 60_000);
      expect(await sync.getSeries(clock - 5 * DAY, clock)).toMatchObject({ importing: true });

      for (let i = 0; i < 10 && (await sync.getSeries(clock - DAY, clock)).importing; i++) {
        await sync.importNow();
      }
      const done = store.coverage(connectionId)!;
      expect(done.fromMs).toBeLessThanOrEqual(clock - 5 * DAY);
      const series = await sync.getSeries(clock - 5 * DAY, clock);
      expect(series.importing).toBe(false);
      expect(series.times.length).toBeGreaterThanOrEqual(5 * 288 - 1);
      expect(series.times.length).toBe(series.values.length);
      // Import steps ask for bounded, older ranges only.
      const importRequests = sgvRequests().slice(1);
      expect(importRequests.length).toBeGreaterThanOrEqual(2);
      for (const r of importRequests) {
        expect(Number(r.query.get('find[date][$lte]'))).toBeLessThanOrEqual(first.fromMs + 1);
      }
      // Nothing left to import: no more requests.
      const before = sgvRequests().length;
      await sync.importNow();
      expect(sgvRequests()).toHaveLength(before);
    });

    it('serves history ranges from storage once they are covered', async () => {
      mock.entries = syntheticEntries(288 * 3, clock - 60_000);
      setup(undefined, { historyDays: 3 });
      sync.reload();
      await sync.pollNow();
      for (let i = 0; i < 5; i++) await sync.importNow();
      const before = sgvRequests().length;
      const history = await sync.getHistory(clock - 2.5 * DAY, clock - 1.5 * DAY);
      expect(history.readings.length).toBeGreaterThanOrEqual(287);
      expect(history.readings[1]?.deltaMgDl).toBeDefined();
      expect(sgvRequests()).toHaveLength(before);
    });

    it('catches up after downtime by paging back, keeping the stored period whole', async () => {
      clock -= 4 * DAY; // readings from the future are rejected, so start in the past
      mock.entries = syntheticEntries(20, clock - 60_000);
      const { store, connectionId } = setup();
      sync.reload();
      await sync.pollNow();
      const startedFrom = store.coverage(connectionId)!.fromMs;

      // Four days later (1152 readings: more than one page of 1000).
      const offline = 4 * 288;
      clock += 4 * DAY;
      mock.entries = [...syntheticEntries(offline, clock - 60_000), ...mock.entries];
      const requestsBefore = sgvRequests().length;
      await sync.pollNow();
      expect(sync.getSyncStatus().lastError).toBeNull();
      expect(sgvRequests().length - requestsBefore).toBe(2);
      const cov = store.coverage(connectionId)!;
      expect(cov.fromMs).toBe(startedFrom);
      expect(cov.toMs).toBe(clock);
      expect(store.values(connectionId, startedFrom, clock).t).toHaveLength(20 + offline);
    });

    it('shows the stored readings right after a restart, marked stale until a poll succeeds', async () => {
      mock.entries = syntheticEntries(30, clock - 60_000);
      const { repo, store } = setup();
      sync.reload();
      await sync.pollNow();
      await sync.stop();

      mock.mode = '500';
      clock += 20 * 60_000;
      sync = new SyncService({
        repo,
        store,
        historyDays: 90,
        client: { policy: new UpstreamPolicy(['127.0.0.1']), timeoutMs: 500, maxBytes: 1_000_000 },
        pollIntervalMs: 30_000,
        staleAfterMs: 15 * 60_000,
        logger: pino({ level: 'silent' }),
        now: () => clock,
        random: () => 0.5,
      });
      sync.reload();
      const snap = sync.getSnapshot();
      expect(snap.history).toHaveLength(30);
      expect(snap.stale).toBe(true);
      expect(snap.connectionStatus).toBe('disconnected');
    });

    it('removes stored readings when the connection points to another Nightscout', async () => {
      mock.entries = syntheticEntries(10, clock - 60_000);
      const { repo, store, connectionId } = setup();
      sync.reload();
      await sync.pollNow();
      expect(store.dayCount(connectionId)).toBeGreaterThan(0);
      repo.update(connectionId, { baseUrl: `${mock.url}/other/` });
      sync.reload();
      expect(store.dayCount(connectionId)).toBe(0);
      expect(sync.getSnapshot().history).toHaveLength(0);
    });

    it('keeps the live data connected when an import step fails, and retries later', async () => {
      mock.entries = syntheticEntries(10, clock - 60_000);
      const { store, connectionId } = setup(undefined, { historyDays: 10 });
      sync.reload();
      await sync.pollNow();
      const from = store.coverage(connectionId)!.fromMs;
      mock.mode = '500';
      await sync.importNow();
      expect(sync.getSyncStatus()).toMatchObject({ state: 'connected', lastError: null });
      expect(store.coverage(connectionId)!.fromMs).toBe(from);
      expect((await sync.getSeries(clock - DAY, clock)).importing).toBe(false); // waiting to retry
      clock += 5 * 60_000 + 1;
      mock.mode = 'ok';
      expect((await sync.getSeries(clock - DAY, clock)).importing).toBe(true);
      await sync.importNow();
      expect(store.coverage(connectionId)!.fromMs).toBeLessThan(from);
    });
  });
});
