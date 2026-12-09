import { buildApp } from './app.ts';
import { ConfigError, loadConfig } from './config.ts';

async function main() {
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(`[config] ${err.message}`);
      process.exit(78);
    }
    throw err;
  }

  const { app, services } = await buildApp(config);
  services.start();

  if (config.encryptionKeyGenerated) {
    app.log.warn(
      `Created a new encryption key at ${config.encryptionKeyGenerated}. Back it up: without it, ` +
        'stored Nightscout credentials cannot be decrypted.',
    );
  }

  if (services.users.count() === 0) {
    const token = services.setupGuard.displayToken;
    if (token) {
      app.log.warn(
        `First-run setup required. Open the app and use this one-time setup token: ${token} ` +
          '(valid until the first administrator is created or the server restarts)',
      );
    } else {
      app.log.warn('First-run setup required. Use the setup token from NSC_SETUP_TOKEN.');
    }
  }

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    app.log.info({ signal }, 'shutting down');
    const force = setTimeout(() => process.exit(1), 10_000);
    force.unref();
    try {
      await app.close();
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, 'error during shutdown');
      process.exit(1);
    }
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  await app.listen({ host: config.host, port: config.port });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
