import { randomBytes } from 'node:crypto';
import type { WebAuthnCredential } from '@simplewebauthn/server';
import type { Passkey } from '@nsc/contracts';
import type { Db } from '../persistence/db.ts';

interface Row {
  id: string;
  user_id: string;
  name: string;
  public_key: Uint8Array;
  counter: number;
  transports: string | null;
  backed_up: number;
  created_at: string;
  last_used_at: string | null;
}

const toDto = (r: Row): Passkey => ({
  id: r.id,
  name: r.name,
  backedUp: r.backed_up === 1,
  createdAt: r.created_at,
  lastUsedAt: r.last_used_at,
});

/** Registered passkeys (WebAuthn credentials). The id is the credential id, base64url. */
export class PasskeyStore {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  add(userId: string, name: string, credential: WebAuthnCredential, backedUp: boolean): Passkey {
    const createdAt = new Date().toISOString();
    this.db
      .prepare(
        'INSERT INTO passkeys (id, user_id, name, public_key, counter, transports, backed_up, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        credential.id,
        userId,
        name,
        credential.publicKey,
        credential.counter,
        credential.transports ? JSON.stringify(credential.transports) : null,
        backedUp ? 1 : 0,
        createdAt,
      );
    return { id: credential.id, name, backedUp, createdAt, lastUsedAt: null };
  }

  list(userId: string): Passkey[] {
    const rows = this.db
      .prepare('SELECT * FROM passkeys WHERE user_id = ? ORDER BY created_at')
      .all(userId) as unknown as Row[];
    return rows.map(toDto);
  }

  /** Credentials of a user, to exclude them when registering another one. */
  credentials(userId: string): { id: string; transports?: string[] }[] {
    const rows = this.db
      .prepare('SELECT id, transports FROM passkeys WHERE user_id = ?')
      .all(userId) as unknown as Pick<Row, 'id' | 'transports'>[];
    return rows.map((r) => ({
      id: r.id,
      ...(r.transports ? { transports: JSON.parse(r.transports) as string[] } : {}),
    }));
  }

  find(id: string): { userId: string; credential: WebAuthnCredential } | undefined {
    const r = this.db.prepare('SELECT * FROM passkeys WHERE id = ?').get(id) as Row | undefined;
    if (!r) return undefined;
    return {
      userId: r.user_id,
      credential: {
        id: r.id,
        publicKey: new Uint8Array(r.public_key),
        counter: r.counter,
        ...(r.transports ? { transports: JSON.parse(r.transports) as string[] } : {}),
      },
    };
  }

  markUsed(id: string, counter: number, backedUp: boolean): void {
    this.db
      .prepare('UPDATE passkeys SET counter = ?, backed_up = ?, last_used_at = ? WHERE id = ?')
      .run(counter, backedUp ? 1 : 0, new Date().toISOString(), id);
  }

  delete(userId: string, id: string): boolean {
    const r = this.db.prepare('DELETE FROM passkeys WHERE id = ? AND user_id = ?').run(id, userId);
    return Number(r.changes) > 0;
  }
}

/**
 * WebAuthn challenges, kept in memory for a few minutes and usable once. A restart only means
 * the user starts the passkey prompt again.
 */
export class ChallengeStore {
  private readonly items = new Map<string, { challenge: string; expiresAt: number }>();
  private readonly ttlMs: number;
  private readonly max = 1000;

  constructor(ttlMs = 5 * 60_000) {
    this.ttlMs = ttlMs;
  }

  /** Stores a challenge under a key, or under a new random key that is returned. */
  put(challenge: string, key = randomBytes(24).toString('base64url')): string {
    this.purge();
    // Bounded: unauthenticated callers can create login challenges.
    if (this.items.size >= this.max) {
      const oldest = this.items.keys().next().value;
      if (oldest !== undefined) this.items.delete(oldest);
    }
    this.items.set(key, { challenge, expiresAt: Date.now() + this.ttlMs });
    return key;
  }

  take(key: string | undefined): string | undefined {
    if (!key) return undefined;
    const item = this.items.get(key);
    this.items.delete(key);
    return item && item.expiresAt > Date.now() ? item.challenge : undefined;
  }

  private purge(): void {
    const now = Date.now();
    for (const [k, v] of this.items) if (v.expiresAt <= now) this.items.delete(k);
  }
}
