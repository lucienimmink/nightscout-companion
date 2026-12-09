import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Db } from './db.ts';

/**
 * Credentials the BFF must use later cannot be hashed, so they are encrypted with
 * AES-256-GCM. The key lives outside SQLite (env var / Docker secret). Each row stores
 * the id of the key that encrypted it, so keys can be rotated.
 */
export function keyId(key: Buffer): string {
  return createHash('sha256').update(key).digest('hex').slice(0, 16);
}

interface SecretRow {
  id: string;
  key_id: string;
  iv: Uint8Array;
  tag: Uint8Array;
  ciphertext: Uint8Array;
}

export class SecretStore {
  private readonly keys = new Map<string, Buffer>();
  private readonly currentId: string;
  private readonly current: Buffer;

  private readonly db: Db;

  constructor(db: Db, keys: { current: Buffer; previous: Buffer[] }) {
    this.db = db;
    this.current = keys.current;
    this.currentId = keyId(keys.current);
    this.keys.set(this.currentId, keys.current);
    for (const k of keys.previous) this.keys.set(keyId(k), k);
  }

  create(plaintext: string): string {
    const id = randomUUID();
    const { iv, tag, ciphertext } = this.encrypt(plaintext, id);
    this.db
      .prepare(
        'INSERT INTO secrets (id, key_id, iv, tag, ciphertext, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(id, this.currentId, iv, tag, ciphertext, new Date().toISOString());
    return id;
  }

  read(id: string): string {
    const row = this.db.prepare('SELECT * FROM secrets WHERE id = ?').get(id) as
      SecretRow | undefined;
    if (!row) throw new Error('Secret not found');
    const key = this.keys.get(row.key_id);
    if (!key) {
      throw new Error(
        `Secret was encrypted with an unknown key (${row.key_id}). Provide it in NSC_ENCRYPTION_KEY_PREVIOUS.`,
      );
    }
    const decipher = createDecipheriv('aes-256-gcm', key, row.iv);
    decipher.setAAD(Buffer.from(row.id));
    decipher.setAuthTag(row.tag);
    return Buffer.concat([decipher.update(row.ciphertext), decipher.final()]).toString('utf8');
  }

  delete(id: string): void {
    this.db.prepare('DELETE FROM secrets WHERE id = ?').run(id);
  }

  /** Re-encrypts every secret not encrypted with the current key. Returns the count. */
  rotate(): number {
    const rows = this.db
      .prepare('SELECT id FROM secrets WHERE key_id <> ?')
      .all(this.currentId) as { id: string }[];
    for (const { id } of rows) {
      const plaintext = this.read(id);
      const { iv, tag, ciphertext } = this.encrypt(plaintext, id);
      this.db
        .prepare('UPDATE secrets SET key_id = ?, iv = ?, tag = ?, ciphertext = ? WHERE id = ?')
        .run(this.currentId, iv, tag, ciphertext, id);
    }
    return rows.length;
  }

  private encrypt(plaintext: string, id: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.current, iv);
    cipher.setAAD(Buffer.from(id));
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return { iv, tag: cipher.getAuthTag(), ciphertext };
  }
}
