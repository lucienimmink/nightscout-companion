import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { DEVICE_TOKEN_PREFIX, type DeviceToken } from '@nsc/contracts';
import type { Db } from '../persistence/db.ts';

interface Row {
  id: string;
  user_id: string;
  name: string;
  created_at: string;
  last_used_at: string | null;
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const toDto = (r: Row): DeviceToken => ({
  id: r.id,
  name: r.name,
  createdAt: r.created_at,
  lastUsedAt: r.last_used_at,
});

/** "Last used" is written at most this often, so a widget polling every minute doesn't write every time. */
const LAST_USED_RESOLUTION_MS = 5 * 60_000;

/**
 * Read-only tokens for widgets (desklet, KWGT, …). They only unlock the widget endpoint, never
 * the rest of the API. Like sessions, only a SHA-256 of the token is stored.
 */
export class DeviceTokenStore {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  create(userId: string, name: string): DeviceToken & { token: string } {
    const token = DEVICE_TOKEN_PREFIX + randomBytes(32).toString('base64url');
    const row: Row = {
      id: randomUUID(),
      user_id: userId,
      name,
      created_at: new Date().toISOString(),
      last_used_at: null,
    };
    this.db
      .prepare(
        'INSERT INTO device_tokens (id, user_id, name, token_hash, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(row.id, userId, name, hashToken(token), row.created_at);
    return { ...toDto(row), token };
  }

  list(userId: string): DeviceToken[] {
    const rows = this.db
      .prepare('SELECT * FROM device_tokens WHERE user_id = ? ORDER BY created_at')
      .all(userId) as unknown as Row[];
    return rows.map(toDto);
  }

  /** Returns whether a token of this user was deleted. */
  delete(userId: string, id: string): boolean {
    const r = this.db
      .prepare('DELETE FROM device_tokens WHERE id = ? AND user_id = ?')
      .run(id, userId);
    return Number(r.changes) > 0;
  }

  /** The user id the token belongs to, or undefined. Records when it was last used. */
  verify(token: string | undefined): string | undefined {
    if (!token || !token.startsWith(DEVICE_TOKEN_PREFIX) || token.length > 128) return undefined;
    const row = this.db
      .prepare('SELECT * FROM device_tokens WHERE token_hash = ?')
      .get(hashToken(token)) as Row | undefined;
    if (!row) return undefined;
    const now = Date.now();
    if (!row.last_used_at || now - Date.parse(row.last_used_at) > LAST_USED_RESOLUTION_MS) {
      this.db
        .prepare('UPDATE device_tokens SET last_used_at = ? WHERE id = ?')
        .run(new Date(now).toISOString(), row.id);
    }
    return row.user_id;
  }
}
