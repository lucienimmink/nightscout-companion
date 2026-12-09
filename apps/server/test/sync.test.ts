import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import { ConnectionRepository } from '../src/connections/repository.ts';
import { UpstreamPolicy } from '../src/nightscout/ssrf.ts';
import { openDatabase } from '../src/persistence/db.ts';
import { SecretStore } from '../src/persistence/secrets.ts';
import { SyncService } from '../src/sync/service.ts';
import { randomBytes } from 'node:crypto';
import { startMockNightscout, syntheticEntries, type MockNightscout } from './helpers.ts';

let mock: MockNightscout;
let sync: SyncService;
let clock: number;

function setup() {
  const db = openDatabase(':memory:');
  const repo = new ConnectionRepository(
    db,
    new SecretStore(db, { current: randomBytes(32), previous: [] }),
  );
  const c = repo.create({ name: 'Mock', baseUrl: mock.url, authType: 'none' });
  repo.activate(c.id);
  sync = new SyncService({
    repo,
    client: { policy: new UpstreamPolicy(['127.0.0.1']), timeoutMs: 500, maxBytes: 1_000_000 },
    pollIntervalMs: 30_000,
    staleAfterMs: 15 * 60_000,
    logger: pino({ level: 'silent' }),
    now: () => clock,
    random: () => 0.5,
  });
  return { repo };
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
});
