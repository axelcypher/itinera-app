import { buildApp } from './app';
import { loadConfig } from './config';

// Database, snapshots and uploads (boarding passes, ID scans) are for the app's user and group only.
process.umask(0o027);

const config = loadConfig();
const app = await buildApp(config);

app.log.info(
  {
    provider: config.placesProvider,
    dataDir: config.dataDir,
    web: config.webDist ?? 'not served',
    oidc: config.oidc?.issuer ?? 'off',
    passwordLogin: config.passwordLogin,
  },
  'starting Itinera',
);

if (config.googleApiKey && !config.googleBrowserKey) {
  app.log.warn(
    'GOOGLE_MAPS_BROWSER_KEY is not set: the map stays off (set GOOGLE_MAPS_SHARE_SERVER_KEY=true to allow the server key).',
  );
}
if (config.browserKeyIsServerKey) {
  app.log.warn(
    'GOOGLE_MAPS_BROWSER_KEY is not set: the server key is handed to signed-in browsers for the map. ' +
      'Create a separate key restricted to the Maps JavaScript API and your HTTP referrers.',
  );
}

// Below Docker's default 10 s stop grace period, so a hung close is logged before SIGKILL.
const SHUTDOWN_TIMEOUT_MS = 8_000;
const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'shutting down');
  // In-flight requests get a moment to finish; a hung close must not keep the container alive.
  const timer = setTimeout(() => {
    app.log.error('shutdown timed out');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  timer.unref();
  try {
    await app.close();
    process.exit(0);
  } catch (error) {
    app.log.error({ err: error }, 'shutdown failed');
    process.exit(1);
  }
};
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

try {
  await app.listen({ host: config.host, port: config.port });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
