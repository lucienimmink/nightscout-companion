import { createHash, randomBytes } from 'node:crypto';
import type { Db } from '../persistence/db.ts';

export const SESSION_COOKIE = 'nsc_session';

export interface Session {
  idHash: string;
  userId: string;
  csrfToken: string;
  expiresAt: number;
}

const hashId = (id: string) => createHash('sha256').update(id).digest('hex');

/**
 * Opaque, server-side sessions. Only a SHA-256 of the session id is stored, so a leaked
 * database does not yield usable cookies.
 */
export class SessionStore {
  private readonly db: Db;
  private readonly ttlMs: number;

  constructor(db: Db, ttlMs: number) {
    this.db = db;
    this.ttlMs = ttlMs;
  }

  create(userId: string): { id: string; session: Session } {
    const id = randomBytes(32).toString('base64url');
    const session: Session = {
      idHash: hashId(id),
      userId,
      csrfToken: randomBytes(24).toString('base64url'),
      expiresAt: Date.now() + this.ttlMs,
    };
    this.db
      .prepare(
        'INSERT INTO sessions (id_hash, user_id, csrf_token, created_at, expires_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(
        session.idHash,
        userId,
        session.csrfToken,
        new Date().toISOString(),
        new Date(session.expiresAt).toISOString(),
      );
    return { id, session };
  }

  get(id: string | undefined): Session | undefined {
    if (!id || id.length > 128) return undefined;
    const row = this.db
      .prepare('SELECT id_hash, user_id, csrf_token, expires_at FROM sessions WHERE id_hash = ?')
      .get(hashId(id)) as
      { id_hash: string; user_id: string; csrf_token: string; expires_at: string } | undefined;
    if (!row) return undefined;
    const expiresAt = Date.parse(row.expires_at);
    if (expiresAt <= Date.now()) {
      this.deleteByHash(row.id_hash);
      return undefined;
    }
    return { idHash: row.id_hash, userId: row.user_id, csrfToken: row.csrf_token, expiresAt };
  }

  isValidHash(idHash: string): boolean {
    const row = this.db.prepare('SELECT expires_at FROM sessions WHERE id_hash = ?').get(idHash) as
      { expires_at: string } | undefined;
    return !!row && Date.parse(row.expires_at) > Date.now();
  }

  deleteByHash(idHash: string): void {
    this.db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(idHash);
  }

  /** Ends all sessions of a user except one; returns the ended session hashes. */
  deleteForUser(userId: string, exceptHash?: string): string[] {
    const rows = this.db.prepare('SELECT id_hash FROM sessions WHERE user_id = ?').all(userId) as {
      id_hash: string;
    }[];
    const ended = rows.map((r) => r.id_hash).filter((h) => h !== exceptHash);
    for (const h of ended) this.deleteByHash(h);
    return ended;
  }

  purgeExpired(): void {
    this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString());
  }
}
