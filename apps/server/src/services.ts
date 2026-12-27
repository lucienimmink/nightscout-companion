import type { FastifyBaseLogger } from 'fastify';
import { SetupTokenGuard } from './auth/bootstrap.ts';
import { DeviceTokenStore } from './auth/device-tokens.ts';
import { ChallengeStore, PasskeyStore } from './auth/passkeys.ts';
import { SessionStore } from './auth/sessions.ts';
import { UserRepository } from './auth/users.ts';
import type { AppConfig } from './config.ts';
import { ConnectionRepository } from './connections/repository.ts';
import { EventBroadcaster } from './events/broadcaster.ts';
import type { ClientOptions } from './nightscout/client.ts';
import { UpstreamPolicy, UrlPolicyError } from './nightscout/ssrf.ts';
import { openDatabase, type Db } from './persistence/db.ts';
import { PreferenceRepository } from './preferences/repository.ts';
import { SecretStore } from './persistence/secrets.ts';
import { ReadingStore } from './history/store.ts';
import { SyncService } from './sync/service.ts';
import { SSE_EVENTS } from '@nsc/contracts';

export interface Services {
  config: AppConfig;
  db: Db;
  users: UserRepository;
  sessions: SessionStore;
  deviceTokens: DeviceTokenStore;
  passkeys: PasskeyStore;
  preferences: PreferenceRepository;
  challenges: ChallengeStore;
  setupGuard: SetupTokenGuard;
  secrets: SecretStore;
  readings: ReadingStore;
  connections: ConnectionRepository;
  policy: UpstreamPolicy;
  clientOptions: ClientOptions;
  sync: SyncService;
  broadcaster: EventBroadcaster;
  start(): void;
  stop(): Promise<void>;
}

export function createServices(config: AppConfig, logger: FastifyBaseLogger): Services {
  const db = openDatabase(config.dbPath);
  const secrets = new SecretStore(db, config.encryptionKeys);
  const rotated = secrets.rotate();
  if (rotated > 0)
    logger.info({ count: rotated }, 're-encrypted secrets with the current encryption key');
  const readings = new ReadingStore(db, config.encryptionKeys);
  const { reencrypted, cleared } = readings.rotate();
  if (reencrypted > 0)
    logger.info(
      { days: reencrypted },
      're-encrypted stored readings with the current encryption key',
    );
  if (cleared > 0)
    logger.warn(
      { connections: cleared },
      'stored readings used an unknown encryption key; they are removed and imported again',
    );

  const users = new UserRepository(db);
  const sessions = new SessionStore(db, config.sessionTtlMs);
  const connections = new ConnectionRepository(db, secrets);
  const policy = new UpstreamPolicy(config.upstreamAllowlist);
  const clientOptions: ClientOptions = {
    policy,
    timeoutMs: config.upstreamTimeoutMs,
    maxBytes: config.upstreamMaxBytes,
  };
  const sync = new SyncService({
    repo: connections,
    store: readings,
    historyDays: config.historyDays,
    client: clientOptions,
    pollIntervalMs: config.pollIntervalMs,
    staleAfterMs: config.staleAfterMs,
    logger: logger.child({ module: 'sync' }),
  });
  const broadcaster = new EventBroadcaster({
    heartbeatMs: 20_000,
    maxClients: 100,
    isSessionValid: (hash) => sessions.isValidHash(hash),
  });

  sync.on('glucose', (added) =>
    broadcaster.broadcast(SSE_EVENTS.glucoseUpdated, { added, dashboard: sync.getDashboard() }),
  );
  sync.on('treatments', () =>
    broadcaster.broadcast(SSE_EVENTS.treatmentsUpdated, { dashboard: sync.getDashboard() }),
  );
  sync.on('pump', () =>
    broadcaster.broadcast(SSE_EVENTS.pumpUpdated, { dashboard: sync.getDashboard() }),
  );
  sync.on('status', (status) => broadcaster.broadcast(SSE_EVENTS.connectionStatus, status));
  sync.on('resync', (reason) => broadcaster.broadcast(SSE_EVENTS.resyncRequired, { reason }));

  // Optional bootstrap from the environment: only when no connection exists yet.
  if (config.bootstrapConnection && connections.list().length === 0) {
    try {
      policy.validateUrl(config.bootstrapConnection.baseUrl);
      const created = connections.create(config.bootstrapConnection);
      connections.activate(created.id);
      logger.info(
        { connectionId: created.id },
        'created connection from NSC_BOOTSTRAP_NIGHTSCOUT_URL',
      );
    } catch (err) {
      const message = err instanceof UrlPolicyError ? err.message : 'invalid bootstrap connection';
      logger.error({ reason: message }, 'ignoring NSC_BOOTSTRAP_NIGHTSCOUT_URL');
    }
  }

  let purgeTimer: NodeJS.Timeout | undefined;
  return {
    config,
    db,
    users,
    sessions,
    deviceTokens: new DeviceTokenStore(db),
    passkeys: new PasskeyStore(db),
    preferences: new PreferenceRepository(db),
    challenges: new ChallengeStore(),
    setupGuard: new SetupTokenGuard(config.setupToken),
    secrets,
    readings,
    connections,
    policy,
    clientOptions,
    sync,
    broadcaster,
    start() {
      broadcaster.start();
      sync.reload('cache_reset');
      sessions.purgeExpired();
      purgeTimer = setInterval(() => sessions.purgeExpired(), 3600_000);
      purgeTimer.unref();
    },
    async stop() {
      clearInterval(purgeTimer);
      broadcaster.closeAll();
      await sync.stop();
    },
  };
}
