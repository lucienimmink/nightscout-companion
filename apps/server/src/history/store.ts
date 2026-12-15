import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { TREND_DIRECTIONS, type GlucoseReading, type TrendDirection } from '@nsc/contracts';
import { transaction, type Db } from '../persistence/db.ts';
import { Keyring, type Sealed } from '../persistence/secrets.ts';
import { sortAndDedupe, withDeltas } from '../nightscout/normalize.ts';

/** Readings before a range are loaded too, so the first reading in it gets its delta. */
const DELTA_LOOKBACK_MS = 10 * 60_000;
const DIRECTIONS = new Set<string>(TREND_DIRECTIONS);

/** Compact form inside one encrypted day: deltas are recomputed when read. */
interface StoredReading {
  i: string;
  t: number;
  v: number;
  d?: TrendDirection;
  s?: string;
}

export interface Coverage {
  sourceUrl: string;
  /** Everything Nightscout had in [fromMs, toMs] is stored. */
  fromMs: number;
  toMs: number;
}

interface DayRow extends Sealed {
  day: string;
}

/** What is stored for one connection (see ReadingStore.stats). */
export interface StoredStats {
  count: number;
  days: number;
  oldestMs: number | null;
  newestMs: number | null;
  /** The readings as JSON, before compression and encryption. */
  rawBytes: number;
  /** The sealed rows: ciphertext, IV and tag. */
  storedBytes: number;
  /** Median seconds between consecutive readings; null with fewer than 2. */
  intervalSeconds: number | null;
}

const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const aad = (connectionId: string, day: string) => `reading-day:${connectionId}:${day}`;

function toStored(r: GlucoseReading): StoredReading {
  return {
    i: r.id,
    t: Date.parse(r.timestamp),
    v: r.valueMgDl,
    ...(r.direction ? { d: r.direction } : {}),
    ...(r.source ? { s: r.source } : {}),
  };
}

function fromStored(r: StoredReading): GlucoseReading {
  return {
    id: r.i,
    timestamp: new Date(r.t).toISOString(),
    valueMgDl: r.v,
    ...(r.d && DIRECTIONS.has(r.d) ? { direction: r.d } : {}),
    ...(r.s ? { source: r.s } : {}),
  };
}

/**
 * Readings copied from Nightscout, encrypted at rest. Each connection has one row per UTC day
 * holding that day's readings as deflated JSON, sealed with AES-256-GCM. The associated data
 * names the connection and day, so a row only decrypts in its own place.
 */
export class ReadingStore {
  private readonly db: Db;
  private readonly keyring: Keyring;
  /** stats() decrypts every day, so its result is kept until a day is written or removed. */
  private statsCache = new Map<string, { version: string; value: StoredStats }>();

  constructor(db: Db, keys: { current: Buffer; previous: Buffer[] }) {
    this.db = db;
    this.keyring = new Keyring(keys);
  }

  private readDay(connectionId: string, day: string): StoredReading[] {
    const row = this.db
      .prepare(
        'SELECT day, key_id, iv, tag, ciphertext FROM reading_days WHERE connection_id = ? AND day = ?',
      )
      .get(connectionId, day) as DayRow | undefined;
    return row ? this.open(connectionId, row) : [];
  }

  private open(connectionId: string, row: DayRow): StoredReading[] {
    const plain = inflateRawSync(this.keyring.open(row, aad(connectionId, row.day)));
    return JSON.parse(plain.toString('utf8')) as StoredReading[];
  }

  private writeDay(connectionId: string, day: string, readings: StoredReading[]): void {
    const sealed = this.keyring.seal(
      deflateRawSync(Buffer.from(JSON.stringify(readings), 'utf8')),
      aad(connectionId, day),
    );
    this.db
      .prepare(
        `INSERT INTO reading_days (connection_id, day, key_id, iv, tag, ciphertext, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (connection_id, day) DO UPDATE SET key_id = excluded.key_id,
           iv = excluded.iv, tag = excluded.tag, ciphertext = excluded.ciphertext,
           updated_at = excluded.updated_at`,
      )
      .run(
        connectionId,
        day,
        sealed.key_id,
        sealed.iv,
        sealed.tag,
        sealed.ciphertext,
        new Date().toISOString(),
      );
  }

  /** Adds readings; ones already stored (same id or time) are kept as they are. Returns the count added. */
  merge(connectionId: string, readings: GlucoseReading[]): number {
    const byDay = new Map<string, GlucoseReading[]>();
    for (const r of readings) {
      const day = r.timestamp.slice(0, 10);
      const list = byDay.get(day);
      if (list) list.push(r);
      else byDay.set(day, [r]);
    }
    let added = 0;
    transaction(this.db, () => {
      for (const [day, incoming] of byDay) {
        const existing = this.readDay(connectionId, day).map(fromStored);
        const merged = sortAndDedupe([...existing, ...incoming]);
        if (merged.length === existing.length) continue;
        added += merged.length - existing.length;
        this.writeDay(connectionId, day, merged.map(toStored));
      }
    });
    return added;
  }

  /** Stored readings in [fromMs, toMs], ascending, with deltas. */
  range(connectionId: string, fromMs: number, toMs: number): GlucoseReading[] {
    const start = fromMs - DELTA_LOOKBACK_MS;
    const rows = this.db
      .prepare(
        `SELECT day, key_id, iv, tag, ciphertext FROM reading_days
         WHERE connection_id = ? AND day >= ? AND day <= ? ORDER BY day`,
      )
      .all(connectionId, dayOf(start), dayOf(toMs)) as unknown as DayRow[];
    const all = rows
      .flatMap((row) => this.open(connectionId, row))
      .filter((r) => r.t >= start && r.t <= toMs)
      .map(fromStored);
    return withDeltas(sortAndDedupe(all)).filter((r) => Date.parse(r.timestamp) >= fromMs);
  }

  /** Values only, for long periods: [epoch ms, mg/dL] pairs in [fromMs, toMs], ascending. */
  values(connectionId: string, fromMs: number, toMs: number): { t: number[]; v: number[] } {
    const rows = this.db
      .prepare(
        `SELECT day, key_id, iv, tag, ciphertext FROM reading_days
         WHERE connection_id = ? AND day >= ? AND day <= ? ORDER BY day`,
      )
      .all(connectionId, dayOf(fromMs), dayOf(toMs)) as unknown as DayRow[];
    const t: number[] = [];
    const v: number[] = [];
    for (const row of rows) {
      for (const r of this.open(connectionId, row)) {
        if (r.t < fromMs || r.t > toMs) continue;
        t.push(r.t);
        v.push(r.v);
      }
    }
    return { t, v };
  }

  coverage(connectionId: string): Coverage | null {
    const row = this.db
      .prepare(
        'SELECT source_url, complete_from, complete_to FROM reading_coverage WHERE connection_id = ?',
      )
      .get(connectionId) as
      { source_url: string; complete_from: number; complete_to: number } | undefined;
    return row
      ? { sourceUrl: row.source_url, fromMs: row.complete_from, toMs: row.complete_to }
      : null;
  }

  setCoverage(connectionId: string, c: Coverage): void {
    this.db
      .prepare(
        `INSERT INTO reading_coverage (connection_id, source_url, complete_from, complete_to)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (connection_id) DO UPDATE SET source_url = excluded.source_url,
           complete_from = excluded.complete_from, complete_to = excluded.complete_to`,
      )
      .run(connectionId, c.sourceUrl, Math.round(c.fromMs), Math.round(c.toMs));
  }

  /** Removes everything stored for a connection. */
  clear(connectionId: string): void {
    transaction(this.db, () => {
      this.db.prepare('DELETE FROM reading_days WHERE connection_id = ?').run(connectionId);
      this.db.prepare('DELETE FROM reading_coverage WHERE connection_id = ?').run(connectionId);
    });
  }

  /**
   * Drops whole days that ended before `beforeMs` and moves the coverage start up to match.
   * Returns the number of days removed.
   */
  prune(connectionId: string, beforeMs: number): number {
    const firstKept = dayOf(beforeMs);
    return transaction(this.db, () => {
      const removed = this.db
        .prepare('DELETE FROM reading_days WHERE connection_id = ? AND day < ?')
        .run(connectionId, firstKept).changes;
      const cov = this.coverage(connectionId);
      const keptFromMs = Date.parse(`${firstKept}T00:00:00.000Z`);
      if (cov && cov.fromMs < keptFromMs) {
        this.setCoverage(connectionId, { ...cov, fromMs: Math.min(keptFromMs, cov.toMs) });
      }
      return Number(removed);
    });
  }

  /**
   * Re-encrypts days not sealed with the current key. Stored readings are a copy of
   * Nightscout, so a connection whose days use a key that is no longer configured is cleared
   * and imported again instead of failing. Returns the counts.
   */
  rotate(): { reencrypted: number; cleared: number } {
    const rows = this.db
      .prepare(
        'SELECT connection_id, day, key_id, iv, tag, ciphertext FROM reading_days WHERE key_id <> ?',
      )
      .all(this.keyring.currentId) as unknown as (DayRow & { connection_id: string })[];
    const lost = new Set<string>();
    let reencrypted = 0;
    transaction(this.db, () => {
      for (const row of rows) {
        if (lost.has(row.connection_id)) continue;
        if (!this.keyring.has(row.key_id)) {
          lost.add(row.connection_id);
          continue;
        }
        this.writeDay(row.connection_id, row.day, this.open(row.connection_id, row));
        reencrypted++;
      }
    });
    for (const id of lost) this.clear(id);
    return { reencrypted, cleared: lost.size };
  }

  /**
   * Counts and sizes of what is stored for a connection. Reading counts are inside the encrypted
   * rows, so every day is opened once; the result is cached until the rows change.
   */
  stats(connectionId: string): StoredStats {
    const version = this.db
      .prepare(
        `SELECT COUNT(*) AS n, MAX(updated_at) AS at, MIN(day) AS lo, MAX(day) AS hi
         FROM reading_days WHERE connection_id = ?`,
      )
      .get(connectionId) as { n: number; at: string | null; lo: string | null; hi: string | null };
    const key = `${version.n}:${version.at}:${version.lo}:${version.hi}`;
    const hit = this.statsCache.get(connectionId);
    if (hit?.version === key) return hit.value;

    const rows = this.db
      .prepare(
        `SELECT day, key_id, iv, tag, ciphertext FROM reading_days
         WHERE connection_id = ? ORDER BY day`,
      )
      .all(connectionId) as unknown as DayRow[];
    let count = 0;
    let rawBytes = 0;
    let storedBytes = 0;
    let oldestMs: number | null = null;
    let newestMs: number | null = null;
    const gaps: number[] = [];
    let prev: number | null = null;
    for (const row of rows) {
      storedBytes += row.ciphertext.length + row.iv.length + row.tag.length;
      const plain = inflateRawSync(this.keyring.open(row, aad(connectionId, row.day)));
      rawBytes += plain.length;
      const readings = JSON.parse(plain.toString('utf8')) as StoredReading[];
      for (const r of readings) {
        count++;
        oldestMs = oldestMs === null ? r.t : Math.min(oldestMs, r.t);
        newestMs = newestMs === null ? r.t : Math.max(newestMs, r.t);
        if (prev !== null && r.t > prev) gaps.push(r.t - prev);
        prev = r.t;
      }
    }
    gaps.sort((a, b) => a - b);
    const value: StoredStats = {
      count,
      days: rows.length,
      oldestMs,
      newestMs,
      rawBytes,
      storedBytes,
      intervalSeconds: gaps.length ? Math.round(gaps[Math.floor(gaps.length / 2)]! / 1000) : null,
    };
    this.statsCache.set(connectionId, { version: key, value });
    return value;
  }

  /** For tests and diagnostics: the number of stored days of a connection. */
  dayCount(connectionId: string): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS n FROM reading_days WHERE connection_id = ?')
      .get(connectionId) as { n: number };
    return Number(row.n);
  }
}
