import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config.ts';
import { tempDataDir } from './helpers.ts';

/** Single-volume setup: the key file lives next to the database in the data directory. */
function env(dataDir: string, extra: Record<string, string> = {}) {
  return {
    NSC_DATA_DIR: dataDir,
    NSC_ENCRYPTION_KEY_FILE: path.join(dataDir, 'encryption_key'),
    ...extra,
  };
}

describe('encryption key in the data directory', () => {
  it('reads an existing key file', () => {
    const dir = tempDataDir();
    const key = Buffer.alloc(32, 3);
    writeFileSync(path.join(dir, 'encryption_key'), key.toString('base64'));
    const config = loadConfig(env(dir));
    expect(config.encryptionKeys.current.equals(key)).toBe(true);
    expect(config.encryptionKeyGenerated).toBeUndefined();
    // Readings are kept for at least two years unless configured otherwise.
    expect(config.historyDays).toBe(730);
    expect(loadConfig(env(dir, { NSC_HISTORY_DAYS: '1095' })).historyDays).toBe(1095);
  });

  it('explains a missing key file instead of crashing', () => {
    expect(() => loadConfig(env(tempDataDir()))).toThrow(
      /Cannot read NSC_ENCRYPTION_KEY_FILE .*ENOENT/,
    );
  });

  it('creates the key on first start when asked to, and reuses it afterwards', () => {
    const dir = tempDataDir();
    const first = loadConfig(env(dir, { NSC_ENCRYPTION_KEY_GENERATE: 'true' }));
    const file = path.join(dir, 'encryption_key');
    expect(first.encryptionKeyGenerated).toBe(file);
    expect(Buffer.from(readFileSync(file, 'utf8').trim(), 'base64')).toHaveLength(32);

    const second = loadConfig(env(dir, { NSC_ENCRYPTION_KEY_GENERATE: 'true' }));
    expect(second.encryptionKeyGenerated).toBeUndefined();
    expect(second.encryptionKeys.current.equals(first.encryptionKeys.current)).toBe(true);
  });

  it('never replaces a lost key while a database exists', () => {
    const dir = tempDataDir();
    writeFileSync(path.join(dir, 'companion.db'), '');
    expect(() => loadConfig(env(dir, { NSC_ENCRYPTION_KEY_GENERATE: 'true' }))).toThrow(
      /missing, but a database exists/,
    );
  });

  it('needs a file path to generate into', () => {
    expect(() =>
      loadConfig({ NSC_DATA_DIR: tempDataDir(), NSC_ENCRYPTION_KEY_GENERATE: 'true' }),
    ).toThrow(ConfigError);
  });
});

describe('NSC_PUBLIC_URL', () => {
  const base = {
    NSC_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
    NSC_DATA_DIR: tempDataDir(),
  };
  it('keeps the origin, including a non-default port', () => {
    expect(
      loadConfig({ ...base, NSC_PUBLIC_URL: 'https://www.example.org:6443/companion/' })
        .publicOrigin,
    ).toBe('https://www.example.org:6443');
  });
  it('is optional', () => {
    expect(loadConfig(base).publicOrigin).toBeUndefined();
    expect(loadConfig({ ...base, NSC_PUBLIC_URL: '' }).publicOrigin).toBeUndefined();
  });
  it('rejects something that is not an http(s) address', () => {
    expect(() => loadConfig({ ...base, NSC_PUBLIC_URL: 'ftp://example.org' })).toThrow();
    expect(() => loadConfig({ ...base, NSC_PUBLIC_URL: 'example.org' })).toThrow();
  });
});
