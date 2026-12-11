import { randomBytes } from 'node:crypto';
import type { GlucoseReading } from '@nsc/contracts';
import { describe, expect, it } from 'vitest';
import { ConnectionRepository } from '../src/connections/repository.ts';
import { ReadingStore } from '../src/history/store.ts';
import { openDatabase, type Db } from '../src/persistence/db.ts';
import { SecretStore } from '../src/persistence/secrets.ts';

const DAY = 86_400_000;
const T0 = Date.parse('2026-11-01T00:00:00.000Z');

/** Synthetic readings every 5 minutes, values 100..199 repeating. */
function readings(fromMs: number, count: number): GlucoseReading[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `r${fromMs + i * 300_000}`,
    timestamp: new Date(fromMs + i * 300_000).toISOString(),
    valueMgDl: 100 + (i % 100),
    direction: 'Flat' as const,
    source: 'synthetic-fixture',
  }));
}

function setup(keys = { current: randomBytes(32), previous: [] as Buffer[] }, db?: Db) {
  const database = db ?? openDatabase(':memory:');
  const repo = new ConnectionRepository(database, new SecretStore(database, keys));
  const id = db
    ? repo.list()[0]!.id
    : repo.create({ name: 'Mock', baseUrl: 'https://ns.example', authType: 'none' }).id;
  return { db: database, store: new ReadingStore(database, keys), id, keys };
}

describe('ReadingStore', () => {
  it('stores readings encrypted per day and reads them back with deltas', () => {
    const { db, store, id } = setup();
    // 600 readings from 22:00 on day 1: they span three UTC days.
    const input = readings(T0 - 2 * 3600_000, 600);
    expect(store.merge(id, input)).toBe(600);
    expect(store.dayCount(id)).toBe(3);

    const rows = db.prepare('SELECT day, ciphertext FROM reading_days').all() as {
      day: string;
      ciphertext: Uint8Array;
    }[];
    for (const row of rows) {
      const text = Buffer.from(row.ciphertext).toString('latin1');
      expect(text).not.toContain('synthetic-fixture');
      expect(text).not.toContain('valueMgDl');
    }

    const out = store.range(id, T0, T0 + 3600_000);
    expect(out).toHaveLength(13);
    expect(out[0]).toMatchObject({ timestamp: new Date(T0).toISOString(), direction: 'Flat' });
    // The first reading of the range still gets its delta from the reading before it.
    expect(out[0]!.deltaMgDl).toBe(1);
    expect(store.values(id, T0, T0 + 3600_000).v).toEqual(out.map((r) => r.valueMgDl));
  });

  it('keeps readings already stored and counts only new ones', () => {
    const { store, id } = setup();
    store.merge(id, readings(T0, 10));
    const changed = readings(T0, 12).map((r) => ({ ...r, valueMgDl: 300 }));
    expect(store.merge(id, changed)).toBe(2);
    const out = store.range(id, T0, T0 + DAY);
    expect(out).toHaveLength(12);
    expect(out[0]!.valueMgDl).toBe(100);
    expect(store.merge(id, readings(T0, 12))).toBe(0);
  });

  it('binds each row to its connection and day', () => {
    const { db, store, id } = setup();
    store.merge(id, readings(T0, 300)); // two days
    const [a, b] = db
      .prepare('SELECT day, iv, tag, ciphertext FROM reading_days ORDER BY day')
      .all() as { day: string; iv: Uint8Array; tag: Uint8Array; ciphertext: Uint8Array }[];
    // Move day A's ciphertext into day B's row: it must not decrypt there.
    db.prepare('UPDATE reading_days SET iv = ?, tag = ?, ciphertext = ? WHERE day = ?').run(
      a!.iv,
      a!.tag,
      a!.ciphertext,
      b!.day,
    );
    expect(() => store.range(id, T0, T0 + 2 * DAY)).toThrow();
  });

  it('prunes whole days and moves the coverage start with them', () => {
    const { store, id } = setup();
    store.merge(id, readings(T0, 288 * 5));
    store.setCoverage(id, { sourceUrl: 'https://ns.example', fromMs: T0, toMs: T0 + 5 * DAY });
    expect(store.prune(id, T0 + 2 * DAY + 3600_000)).toBe(2);
    expect(store.dayCount(id)).toBe(3);
    expect(store.coverage(id)?.fromMs).toBe(T0 + 2 * DAY);
  });

  it('re-encrypts with a new key, and drops days whose key is gone', () => {
    const oldKey = randomBytes(32);
    const first = setup({ current: oldKey, previous: [] });
    first.store.merge(first.id, readings(T0, 300));
    first.store.setCoverage(first.id, { sourceUrl: 'x', fromMs: T0, toMs: T0 + DAY });

    const newKey = randomBytes(32);
    const rotating = setup({ current: newKey, previous: [oldKey] }, first.db);
    expect(rotating.store.rotate()).toEqual({ reencrypted: 2, cleared: 0 });
    const after = setup({ current: newKey, previous: [] }, first.db);
    expect(after.store.range(after.id, T0, T0 + 2 * DAY)).toHaveLength(300);

    // A key that is no longer configured: the copy is removed so it can be imported again.
    const lost = setup({ current: randomBytes(32), previous: [] }, first.db);
    expect(lost.store.rotate()).toEqual({ reencrypted: 0, cleared: 1 });
    expect(lost.store.dayCount(lost.id)).toBe(0);
    expect(lost.store.coverage(lost.id)).toBeNull();
  });

  it('is removed with its connection', () => {
    const { db, store, id } = setup();
    store.merge(id, readings(T0, 10));
    store.setCoverage(id, { sourceUrl: 'x', fromMs: T0, toMs: T0 + DAY });
    db.prepare('DELETE FROM connections WHERE id = ?').run(id);
    expect(store.dayCount(id)).toBe(0);
    expect(store.coverage(id)).toBeNull();
  });
});
