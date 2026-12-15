import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

/** Reads FOO, or the contents of the file named in FOO_FILE (Docker secrets). */
function fromEnvOrFile(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const file = env[`${name}_FILE`];
  if (file) {
    try {
      return readFileSync(file, 'utf8').trim();
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? 'error';
      throw new ConfigError(`Cannot read ${name}_FILE (${file}): ${code}`);
    }
  }
  const value = env[name];
  return value === undefined || value === '' ? undefined : value;
}

const EnvSchema = z.object({
  NSC_HOST: z.string().default('0.0.0.0'),
  NSC_PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  NSC_DATA_DIR: z.string().default('./data'),
  NSC_WEB_DIR: z.string().optional(),
  NSC_LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  NSC_TRUST_PROXY: z.string().default('false'),
  NSC_COOKIE_SECURE: z.enum(['auto', 'true', 'false']).default('auto'),
  /** The address users open the app at, e.g. https://companion.example.org:6443 (passkeys). */
  NSC_PUBLIC_URL: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v : undefined))
    .pipe(
      z
        .url({ protocol: /^https?$/ })
        .transform((u) => new URL(u).origin)
        .optional(),
    ),
  NSC_LOGIN_RATE_LIMIT: z.coerce.number().int().min(1).max(1000).default(10),
  NSC_SESSION_TTL_HOURS: z.coerce
    .number()
    .int()
    .min(1)
    .max(24 * 90)
    .default(24 * 14),
  NSC_POLL_INTERVAL_SECONDS: z.coerce.number().int().min(10).max(300).default(30),
  NSC_STALE_AFTER_MINUTES: z.coerce.number().int().min(5).max(60).default(15),
  NSC_HISTORY_DAYS: z.coerce.number().int().min(1).max(3650).default(730),
  NSC_UPSTREAM_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(10000),
  NSC_UPSTREAM_MAX_BYTES: z.coerce
    .number()
    .int()
    .min(1024)
    .max(64 * 1024 * 1024)
    .default(16 * 1024 * 1024),
  NSC_UPSTREAM_ALLOWLIST: z.string().default(''),
  NSC_ENCRYPTION_KEY_GENERATE: z.enum(['true', 'false']).default('false'),
  NSC_BOOTSTRAP_NIGHTSCOUT_URL: z.string().optional(),
  NSC_BOOTSTRAP_NIGHTSCOUT_NAME: z.string().default('Nightscout'),
  NSC_BOOTSTRAP_NIGHTSCOUT_AUTH_TYPE: z
    .enum(['none', 'access-token', 'api-secret'])
    .default('none'),
});

export interface AppConfig {
  host: string;
  port: number;
  dataDir: string;
  dbPath: string;
  webDir: string | undefined;
  logLevel: string;
  trustProxy: boolean | string | ((address: string, hop: number) => boolean);
  cookieSecure: 'auto' | boolean;
  /** Origin from NSC_PUBLIC_URL; when unset, passkeys use the request's host and protocol. */
  publicOrigin: string | undefined;
  sessionTtlMs: number;
  /** Login and setup attempts per minute per client IP. */
  loginRateLimit: number;
  pollIntervalMs: number;
  staleAfterMs: number;
  /** Days of readings to import from Nightscout and keep (encrypted) in the database. */
  historyDays: number;
  upstreamTimeoutMs: number;
  upstreamMaxBytes: number;
  upstreamAllowlist: string[];
  encryptionKeys: { current: Buffer; previous: Buffer[] };
  /** Set when the key file was created at this start (NSC_ENCRYPTION_KEY_GENERATE). */
  encryptionKeyGenerated: string | undefined;
  setupToken: string | undefined;
  bootstrapConnection:
    | {
        name: string;
        baseUrl: string;
        authType: 'none' | 'access-token' | 'api-secret';
        secret?: string;
      }
    | undefined;
}

export class ConfigError extends Error {}

/**
 * Opt-in (NSC_ENCRYPTION_KEY_GENERATE=true): create the key file named by
 * NSC_ENCRYPTION_KEY_FILE on the very first start, e.g. inside the data volume for a
 * single-volume setup. Never when a database already exists: a missing key file then means it
 * was lost or the path is wrong, and a new key would make the stored credentials unreadable.
 */
function generateKeyFile(env: NodeJS.ProcessEnv, dbPath: string): string | undefined {
  const file = env.NSC_ENCRYPTION_KEY_FILE;
  if (!file) {
    throw new ConfigError(
      'NSC_ENCRYPTION_KEY_GENERATE=true needs NSC_ENCRYPTION_KEY_FILE: the path to create the key at.',
    );
  }
  if (existsSync(file)) return undefined;
  if (existsSync(dbPath)) {
    throw new ConfigError(
      `The encryption key file ${file} is missing, but a database exists (${dbPath}). ` +
        'Not creating a new key: restore the key file from your backup (a new key cannot ' +
        'decrypt the stored Nightscout credentials).',
    );
  }
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    // wx: never overwrite; 0600: readable by the container user only.
    writeFileSync(file, `${randomBytes(32).toString('base64')}\n`, { mode: 0o600, flag: 'wx' });
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code ?? 'error';
    throw new ConfigError(`Cannot create the encryption key file ${file}: ${code}`);
  }
  return file;
}

function parseKey(raw: string, name: string): Buffer {
  const trimmed = raw.trim();
  const key = /^[0-9a-f]{64}$/i.test(trimmed)
    ? Buffer.from(trimmed, 'hex')
    : Buffer.from(trimmed, 'base64');
  if (key.length !== 32) {
    throw new ConfigError(
      `${name} must be 32 bytes, base64 or hex encoded. Generate one with: ` +
        `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`,
    );
  }
  return key;
}

function parseTrustProxy(value: string): AppConfig['trustProxy'] {
  if (value === 'true') return true;
  if (value === 'false' || value === '') return false;
  if (/^\d+$/.test(value)) {
    const hops = Number(value);
    return (_address, hop) => hop < hops;
  }
  return value; // comma separated IPs/CIDRs
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new ConfigError(`Invalid configuration: ${issues}`);
  }
  const e = parsed.data;
  const dataDir = path.resolve(e.NSC_DATA_DIR);
  const dbPath = path.join(dataDir, 'companion.db');

  const encryptionKeyGenerated =
    e.NSC_ENCRYPTION_KEY_GENERATE === 'true' ? generateKeyFile(env, dbPath) : undefined;
  const rawKey = fromEnvOrFile(env, 'NSC_ENCRYPTION_KEY');
  if (!rawKey) {
    throw new ConfigError(
      'NSC_ENCRYPTION_KEY (or NSC_ENCRYPTION_KEY_FILE) is required to encrypt Nightscout credentials. ' +
        `Generate one with: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`,
    );
  }
  const rawPrevious = fromEnvOrFile(env, 'NSC_ENCRYPTION_KEY_PREVIOUS');
  const previous = rawPrevious
    ? rawPrevious
        .split(',')
        .filter((k) => k.trim())
        .map((k) => parseKey(k, 'NSC_ENCRYPTION_KEY_PREVIOUS'))
    : [];

  const bootstrapUrl = e.NSC_BOOTSTRAP_NIGHTSCOUT_URL?.trim();
  const bootstrapSecret = fromEnvOrFile(env, 'NSC_BOOTSTRAP_NIGHTSCOUT_SECRET');

  return {
    host: e.NSC_HOST,
    port: e.NSC_PORT,
    dataDir,
    dbPath,
    webDir: e.NSC_WEB_DIR ? path.resolve(e.NSC_WEB_DIR) : undefined,
    logLevel: e.NSC_LOG_LEVEL,
    trustProxy: parseTrustProxy(e.NSC_TRUST_PROXY),
    cookieSecure: e.NSC_COOKIE_SECURE === 'auto' ? 'auto' : e.NSC_COOKIE_SECURE === 'true',
    publicOrigin: e.NSC_PUBLIC_URL,
    sessionTtlMs: e.NSC_SESSION_TTL_HOURS * 3600_000,
    loginRateLimit: e.NSC_LOGIN_RATE_LIMIT,
    pollIntervalMs: e.NSC_POLL_INTERVAL_SECONDS * 1000,
    staleAfterMs: e.NSC_STALE_AFTER_MINUTES * 60_000,
    historyDays: e.NSC_HISTORY_DAYS,
    upstreamTimeoutMs: e.NSC_UPSTREAM_TIMEOUT_MS,
    upstreamMaxBytes: e.NSC_UPSTREAM_MAX_BYTES,
    upstreamAllowlist: e.NSC_UPSTREAM_ALLOWLIST.split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
    encryptionKeys: { current: parseKey(rawKey, 'NSC_ENCRYPTION_KEY'), previous },
    encryptionKeyGenerated,
    setupToken: fromEnvOrFile(env, 'NSC_SETUP_TOKEN'),
    bootstrapConnection: bootstrapUrl
      ? {
          name: e.NSC_BOOTSTRAP_NIGHTSCOUT_NAME,
          baseUrl: bootstrapUrl,
          authType: e.NSC_BOOTSTRAP_NIGHTSCOUT_AUTH_TYPE,
          ...(bootstrapSecret ? { secret: bootstrapSecret } : {}),
        }
      : undefined,
  };
}
