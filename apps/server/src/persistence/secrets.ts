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

export interface Sealed {
  key_id: string;
  iv: Uint8Array;
  tag: Uint8Array;
  ciphertext: Uint8Array;
}

/**
 * AES-256-GCM with the current key and any previous keys. The associated data binds each
 * ciphertext to the row it belongs to, so rows cannot be swapped around in the database.
 */
export class Keyring {
  private readonly keys = new Map<string, Buffer>();
  readonly currentId: string;
  private readonly current: Buffer;

  constructor(keys: { current: Buffer; previous: Buffer[] }) {
    this.current = keys.current;
    this.currentId = keyId(keys.current);
    this.keys.set(this.currentId, keys.current);
    for (const k of keys.previous) this.keys.set(keyId(k), k);
  }

  has(id: string): boolean {
    return this.keys.has(id);
  }

  seal(plaintext: Buffer, aad: string): Sealed {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.current, iv);
    cipher.setAAD(Buffer.from(aad));
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return { key_id: this.currentId, iv, tag: cipher.getAuthTag(), ciphertext };
  }

  open(row: Sealed, aad: string): Buffer {
    const key = this.keys.get(row.key_id);
    if (!key) {
      throw new Error(
        `Data was encrypted with an unknown key (${row.key_id}). Provide it in NSC_ENCRYPTION_KEY_PREVIOUS.`,
      );
    }
    const decipher = createDecipheriv('aes-256-gcm', key, row.iv);
    decipher.setAAD(Buffer.from(aad));
    decipher.setAuthTag(row.tag);
    return Buffer.concat([decipher.update(row.ciphertext), decipher.final()]);
  }
}

interface SecretRow extends Sealed {
  id: string;
}

export class SecretStore {
  private readonly keyring: Keyring;
  private readonly db: Db;

  constructor(db: Db, keys: { current: Buffer; previous: Buffer[] }) {
    this.db = db;
    this.keyring = new Keyring(keys);
  }

  create(plaintext: string): string {
    const id = randomUUID();
    const { key_id, iv, tag, ciphertext } = this.keyring.seal(Buffer.from(plaintext, 'utf8'), id);
    this.db
      .prepare(
        'INSERT INTO secrets (id, key_id, iv, tag, ciphertext, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(id, key_id, iv, tag, ciphertext, new Date().toISOString());
    return id;
  }

  read(id: string): string {
    const row = this.db.prepare('SELECT * FROM secrets WHERE id = ?').get(id) as
      SecretRow | undefined;
    if (!row) throw new Error('Secret not found');
    if (!this.keyring.has(row.key_id)) {
      throw new Error(
        `Secret was encrypted with an unknown key (${row.key_id}). Provide it in NSC_ENCRYPTION_KEY_PREVIOUS.`,
      );
    }
    return this.keyring.open(row, row.id).toString('utf8');
  }

  delete(id: string): void {
    this.db.prepare('DELETE FROM secrets WHERE id = ?').run(id);
  }

  /** Re-encrypts every secret not encrypted with the current key. Returns the count. */
  rotate(): number {
    const rows = this.db
      .prepare('SELECT id FROM secrets WHERE key_id <> ?')
      .all(this.keyring.currentId) as { id: string }[];
    for (const { id } of rows) {
      const { key_id, iv, tag, ciphertext } = this.keyring.seal(
        Buffer.from(this.read(id), 'utf8'),
        id,
      );
      this.db
        .prepare('UPDATE secrets SET key_id = ?, iv = ?, tag = ?, ciphertext = ? WHERE id = ?')
        .run(key_id, iv, tag, ciphertext, id);
    }
    return rows.length;
  }
}
