import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../src/persistence/db.ts';
import { SecretStore } from '../src/persistence/secrets.ts';

describe('SecretStore', () => {
  it('encrypts at rest and decrypts', () => {
    const db = openDatabase(':memory:');
    const store = new SecretStore(db, { current: randomBytes(32), previous: [] });
    const id = store.create('my-token-value');
    const row = db.prepare('SELECT ciphertext FROM secrets WHERE id = ?').get(id) as {
      ciphertext: Uint8Array;
    };
    expect(Buffer.from(row.ciphertext).toString('utf8')).not.toContain('my-token-value');
    expect(store.read(id)).toBe('my-token-value');
  });

  it('rotates to a new key and still reads with the old one listed as previous', () => {
    const db = openDatabase(':memory:');
    const oldKey = randomBytes(32);
    const newKey = randomBytes(32);
    const id = new SecretStore(db, { current: oldKey, previous: [] }).create('secret-1');

    expect(() => new SecretStore(db, { current: newKey, previous: [] }).read(id)).toThrow(
      /unknown key/,
    );

    const rotating = new SecretStore(db, { current: newKey, previous: [oldKey] });
    expect(rotating.rotate()).toBe(1);
    expect(new SecretStore(db, { current: newKey, previous: [] }).read(id)).toBe('secret-1');
  });

  it('detects tampering via the GCM tag and row-bound AAD', () => {
    const db = openDatabase(':memory:');
    const store = new SecretStore(db, { current: randomBytes(32), previous: [] });
    const a = store.create('aaa');
    const b = store.create('bbb');
    // Swap ciphertexts between rows: AAD (row id) must make this fail.
    db.exec(`UPDATE secrets SET id = 'tmp' WHERE id = '${a}'`);
    db.exec(`UPDATE secrets SET id = '${a}' WHERE id = '${b}'`);
    expect(() => store.read(a)).toThrow();
  });
});
