import fs from 'node:fs';
import path from 'node:path';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import type { CustomFetch } from 'openid-client';
import { describeOidcError, OidcClient, OidcError } from './auth/oidc';
import { AuthStore } from './auth/store';
import { ApiTokenStore } from './auth/tokens';
import type { Config } from './config';
import type { AppContext } from './context';
import { snapshotDatabase } from './db/backup';
import { migrate, openDatabase, type Db } from './db/database';
import { HttpError, registerErrorHandler } from './http/errors';
import { ImmichLibrary, type PhotoLibrary } from './photos/immich';
import { GoogleUsage, LimitedPlacesProvider } from './places/budget';
import { GooglePlacesProvider } from './places/google';
import { DisabledPlacesProvider, MockPlacesProvider } from './places/mock';
import type { PlacesProvider } from './places/provider';
import { PlacePhotoStore } from './places/photo-store';
import { PlacesService, type ImageFetch } from './places/service';
import { authRoutes, SESSION_COOKIE, setSessionCookie } from './routes/auth';
import { coverRoutes } from './routes/cover';
import { exportRoutes } from './routes/export';
import { activityRoutes } from './routes/activity';
import { extrasRoutes } from './routes/extras';
import { TOKEN_ROUTES } from './mcp/server';
import { MCP_PATH, mcpRoutes } from './routes/mcp';
import { oidcRoutes } from './routes/oidc';
import { photoRoutes } from './routes/photos';
import { savedPlacesRoutes } from './routes/saved';
import { shareRoutes } from './routes/share';
import { statsRoutes } from './routes/stats';
import { tokenRoutes } from './routes/tokens';
import { SavedPlacesStore } from './saved/store';
import { placesRoutes } from './routes/places';
import { tripRoutes } from './routes/trips';
import { visitedPlacesRoutes } from './routes/visited';
import { weatherRoutes } from './routes/weather';
import { TripActivityStore } from './trips/activity-store';
import { TripExtrasStore } from './trips/extras-store';
import { TripStore } from './trips/store';
import { UploadStorage } from './uploads/storage';
import { MockWeather, OpenMeteoWeather, type WeatherProvider } from './weather/provider';
import { WeatherService } from './weather/service';

const HOUSEKEEPING_INTERVAL_MS = 60 * 60 * 1000;

export const CSRF_HEADER = 'x-requested-with';
export const CSRF_VALUE = 'itinera';

/** Routes that need no user: a Bearer header there is ignored and they answer as to anyone. */
const PUBLIC_ROUTES: ReadonlySet<string> = new Set([
  '/api/health',
  '/api/config',
  '/api/calendar/:file',
  '/api/public/:token',
  '/api/public/:token/places/:placeId',
  '/api/public/:token/place-photo',
  '/api/public/:token/photos/:photoId',
  '/api/public/:token/cover',
]);

/** Methods that change nothing: all a read-only access token may use. */
const READING_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

/** The credentials of an `Authorization: Bearer …` header ('' when empty); null for no or another scheme. */
function bearerToken(header: string | undefined): string | null {
  const match = header ? /^Bearer(?:\s+(.*))?$/i.exec(header.trim()) : null;
  return match ? (match[1] ?? '').trim() : null;
}

export interface BuildOptions {
  db?: Db;
  provider?: PlacesProvider;
  /** Replaces the Immich library of the configuration (tests). */
  photos?: PhotoLibrary;
  /** Replaces the download of Google place photos (tests). */
  imageFetch?: ImageFetch;
  /** Replaces fetch for the requests to the OIDC provider (tests). */
  oidcFetch?: CustomFetch;
  /** Receives the log even in the test environment, which otherwise logs nothing (tests). */
  logStream?: { write: (line: string) => void };
  /** Replaces the weather service of the configuration (tests); null for none. */
  weather?: WeatherProvider | null;
}

export function createProvider(config: Config): PlacesProvider {
  switch (config.placesProvider) {
    case 'google':
      return new GooglePlacesProvider(config.googleApiKey!, config.placesLanguage);
    case 'mock':
      return new MockPlacesProvider();
    case 'disabled':
      return new DisabledPlacesProvider();
  }
}

/** Google, the provider that costs money, goes behind the usage limits; fixtures and "disabled" do not. */
function limitedProvider(provider: PlacesProvider, db: Db, config: Config, log: FastifyBaseLogger): PlacesProvider {
  return provider.name === 'google'
    ? new LimitedPlacesProvider(provider, new GoogleUsage(db, config.googleLimits, log))
    : provider;
}

export function createWeatherProvider(config: Config): WeatherProvider | null {
  switch (config.weatherProvider) {
    case 'open-meteo':
      return new OpenMeteoWeather();
    case 'mock':
      return new MockWeather();
    case 'off':
      return null;
  }
}

// Google Maps JS needs these origins (see Google's CSP guide for the Maps JavaScript API).
const GOOGLE = ['https://*.googleapis.com', 'https://*.gstatic.com', 'https://*.google.com', 'https://*.ggpht.com'];

/** Icon files in the web root that other sites may embed (favicon, PWA and touch icons). */
const APP_ICON = /^(favicon[\w-]*|icon-[\w-]+|apple-touch-icon)\.(svg|png)$/;

/** Paths whose next segment is a secret: calendar subscriptions and public presentation links. */
const SECRET_PATHS = /(\/api\/calendar|\/api\/public|\/share)\/[^/]+.*$/i;

/**
 * A request URL as it may appear in the log: without the query (it carries place searches, and the code
 * and state of an OIDC sign-in) and without the secrets of calendar subscriptions and public links,
 * which are in the path.
 */
export function logUrl(url: string): string {
  const path = url.split('?')[0]!;
  let decoded = path;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    // Malformed escapes: judge the raw path.
  }
  const secret = SECRET_PATHS.exec(decoded);
  // Everything after the secret goes too: it would only tell which photo or place was looked at.
  return secret ? `${decoded.slice(0, secret.index)}${secret[1]!.toLowerCase()}/[redacted]` : path;
}

export async function buildApp(config: Config, options: BuildOptions = {}): Promise<FastifyInstance> {
  const logOptions = {
    level: config.logLevel,
    redact: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'],
    serializers: {
      req: (req: { method: string; url: string; ip?: string }) => ({
        method: req.method,
        url: logUrl(req.url),
        remoteAddress: req.ip,
      }),
    },
  };
  const app = Fastify({
    logger: options.logStream
      ? { ...logOptions, stream: options.logStream }
      : config.env === 'test'
        ? false
        : { ...logOptions, ...(config.env === 'development' ? { transport: { target: 'pino-pretty' } } : {}) },
    // A hop count becomes "trust the n nearest proxies" (proxy-addr semantics).
    trustProxy:
      typeof config.trustProxy === 'number'
        ? (_address: string, hop: number) => hop < (config.trustProxy as number)
        : config.trustProxy,
    bodyLimit: 1024 * 1024,
  });

  const db = options.db ?? openDatabase(config.databasePath);
  migrate(db);
  const trips = new TripStore(db);
  const ctx: AppContext = {
    config,
    db,
    auth: new AuthStore(db, config.sessionDays),
    tokens: new ApiTokenStore(db),
    trips,
    extras: new TripExtrasStore(db),
    activity: new TripActivityStore(db),
    places: new PlacesService(
      db,
      limitedProvider(options.provider ?? createProvider(config), db, config, app.log),
      config.placesLanguage,
      app.log,
      new PlacePhotoStore(config.placePhotosDir, config.placePhotoMaxAgeMs),
      options.imageFetch,
    ),
    saved: new SavedPlacesStore(db),
    photos: options.photos ?? (config.photos ? new ImmichLibrary(config.photos.url, config.photos.apiKey) : null),
    uploads: new UploadStorage(config.uploadsDir),
    oidc: config.oidc ? new OidcClient(config.oidc, options.oidcFetch) : null,
    weather: new WeatherService(
      db,
      trips,
      options.weather === undefined ? createWeatherProvider(config) : options.weather,
      app.log,
    ),
  };
  const housekeeping = async () => {
    try {
      ctx.auth.pruneExpiredSessions();
      ctx.places.pruneCache();
      ctx.trips.purgeDeletedItems();
      await snapshotDatabase(db, config.backupDir, config.backupKeepDays, app.log);
    } catch (error) {
      app.log.error({ err: error }, 'housekeeping failed');
    }
    // Not waited for: the weather service may be slow or away, and the start must not depend on it.
    void ctx.weather.fillAll().catch((error: unknown) => app.log.error({ err: error }, 'weather housekeeping failed'));
  };
  await housekeeping();
  const housekeepingTimer = setInterval(() => void housekeeping(), HOUSEKEEPING_INTERVAL_MS);
  housekeepingTimer.unref();
  // Only at start-up: nothing is uploading yet, so every file without a row is a leftover.
  await ctx.uploads.sweepOrphans(ctx.extras.storageKeys(), app.log);
  app.addHook('onClose', async () => {
    clearInterval(housekeepingTimer);
    if (!options.db) db.close();
  });
  // Not refused at start-up: with accounts in place the combination is fine. On a fresh install nobody could get in.
  if (config.oidc && !config.passwordLogin && config.setupToken && !config.oidc.allowedGroups && ctx.auth.countUsers() === 0) {
    app.log.warn(
      'No account exists and none can be created: with PASSWORD_LOGIN=false and SETUP_TOKEN set, the first account ' +
        'comes through OIDC only with OIDC_ALLOWED_GROUPS. Set it, or remove SETUP_TOKEN or PASSWORD_LOGIN=false.',
    );
  }
  // Discovery happens at the first sign-in; trying it once at start-up puts a wrong issuer into the log early.
  // Never blocking: password sign-in has to work while the provider is down.
  const oidc = ctx.oidc;
  if (oidc) {
    app.addHook('onListen', async () => {
      void oidc.discover().then(
        () => app.log.info({ issuer: config.oidc!.issuer }, 'OIDC provider discovered'),
        (error: unknown) =>
          app.log.warn(
            { oidc: describeOidcError(error instanceof OidcError ? error.original : error), issuer: config.oidc!.issuer },
            'OIDC provider discovery failed; retried at the next sign-in',
          ),
      );
    });
  }

  registerErrorHandler(app);

  // An empty body with a JSON content type (DELETE/POST from some clients) means "no body", not an error.
  // Everything else still goes through Fastify's parser with its prototype-poisoning protection.
  const parseJson = app.getDefaultJsonParser('error', 'error');
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) =>
    body === '' ? done(null, undefined) : parseJson(request, body as string, done),
  );

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        // 'unsafe-eval' is required by the Maps JavaScript API; the app's own bundle needs neither it nor inline scripts.
        scriptSrc: ["'self'", "'unsafe-eval'", 'blob:', ...GOOGLE],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        imgSrc: ["'self'", 'data:', 'blob:', ...GOOGLE, 'https://*.googleusercontent.com'],
        connectSrc: ["'self'", 'data:', 'blob:', ...GOOGLE],
        fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
        workerSrc: ["'self'", 'blob:'],
        frameSrc: ['https://*.google.com'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: config.cookieSecure ? [] : null,
      },
    },
    // HSTS only makes sense behind TLS; on plain http://localhost it would just be noise.
    strictTransportSecurity: config.cookieSecure ? { maxAge: 31536000, includeSubDomains: true } : false,
    // Google's map tiles and photos are cross-origin images without CORP headers.
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'same-origin' },
  });
  await app.register(cookie);
  await app.register(rateLimit, { global: false });
  await app.register(multipart, { limits: { fileSize: config.maxUploadBytes, files: 1, fields: 5 } });

  app.decorateRequest('user', null);
  app.decorateRequest('readOnlyToken', false);
  app.addHook('onRequest', async (request, reply) => {
    // The matched route decides, not the raw URL: "/%61pi/…" reaches the same handlers as "/api/…".
    const route = request.routeOptions.url;
    const mcp = route === MCP_PATH;
    if (!route?.startsWith('/api/') && !mcp) return;
    const bearer = bearerToken(request.headers.authorization);
    if (bearer !== null && PUBLIC_ROUTES.has(route)) return;
    if (bearer !== null || mcp) {
      // A token request ignores cookies, and needs no CSRF header: a cross-site page cannot make the
      // browser send an Authorization header, so it is no ambient credential.
      // Only what the MCP tools use: a leaked token must not mint tokens, share or delete trips.
      if (!mcp && !TOKEN_ROUTES.has(`${request.method} ${route}`)) {
        throw new HttpError(403, 'session_required', 'Nur mit einer Anmeldung im Browser möglich, nicht mit einem Zugriffstoken');
      }
      const resolved = bearer ? ctx.tokens.resolve(bearer) : undefined;
      if (!resolved) {
        void reply.header('WWW-Authenticate', 'Bearer');
        throw new HttpError(401, 'invalid_token', bearer ? 'Zugriffstoken ungültig oder widerrufen' : 'Zugriffstoken fehlt');
      }
      // A read-only token writes nothing. MCP is always a POST: there it gets only the reading tools, and
      // the API calls any tool makes come back through this guard with the same token, so a writing one
      // would be refused here all the same.
      if (resolved.readOnly && !mcp && !READING_METHODS.has(request.method)) {
        throw new HttpError(403, 'read_only', 'Dieser Zugriffstoken darf nur lesen');
      }
      request.user = resolved.user;
      request.readOnlyToken = resolved.readOnly;
      return;
    }
    // A custom header cannot be set cross-site without a CORS preflight, which this API never grants;
    // together with SameSite=Lax cookies that blocks CSRF on every state-changing call.
    if (!READING_METHODS.has(request.method) && request.headers[CSRF_HEADER] !== CSRF_VALUE) {
      throw new HttpError(403, 'csrf', 'Fehlender Anfrage-Header');
    }
    const token = request.cookies[SESSION_COOKIE];
    if (!token) return;
    const session = ctx.auth.resolveSession(token);
    if (!session) {
      void reply.clearCookie(SESSION_COOKIE, { path: '/' });
      return;
    }
    request.user = session.user;
    if (session.renewedUntil) setSessionCookie(ctx, reply, token, session.renewedUntil);
  });

  // Docker polls this every 30 s; logging each poll would bury real requests.
  app.get('/api/health', { logLevel: 'warn' }, async () => {
    db.prepare('SELECT 1').get();
    return { status: 'ok' };
  });

  await app.register(async (api) => {
    await authRoutes(api, ctx);
    await oidcRoutes(api, ctx);
    await placesRoutes(api, ctx);
    await tripRoutes(api, ctx);
    await extrasRoutes(api, ctx);
    await activityRoutes(api, ctx);
    await exportRoutes(api, ctx);
    await photoRoutes(api, ctx);
    await coverRoutes(api, ctx);
    await statsRoutes(api, ctx);
    await weatherRoutes(api, ctx);
    await shareRoutes(api, ctx);
    await savedPlacesRoutes(api, ctx);
    await visitedPlacesRoutes(api, ctx);
    await tokenRoutes(api, ctx);
    await mcpRoutes(api, ctx);
  });

  const webDist = config.webDist;
  const indexHtml = webDist ? path.join(webDist, 'index.html') : null;
  if (webDist && indexHtml && fs.existsSync(indexHtml)) {
    await app.register(fastifyStatic, {
      root: webDist,
      wildcard: false,
      // Vite puts content hashes into asset names, so they can be cached for good.
      setHeaders: (res, filePath) => {
        const immutable = filePath.includes(`${path.sep}assets${path.sep}`);
        void res.header('Cache-Control', immutable ? 'public, max-age=31536000, immutable' : 'no-cache');
        // App icons may be embedded by other origins (the homelab dashboard shows icon-192.png).
        if (APP_ICON.test(path.basename(filePath))) void res.header('Cross-Origin-Resource-Policy', 'cross-origin');
      },
    });
  }

  app.setNotFoundHandler(async (request, reply) => {
    let pathname = request.url.split('?')[0]!;
    try {
      pathname = decodeURIComponent(pathname);
    } catch {
      // Malformed escapes: treat the raw path as is.
    }
    // Files (hashed assets of an older build, favicon, …) get a real 404: an HTML page in their place
    // would only produce a confusing MIME error in the browser.
    const isFile = pathname.startsWith('/assets/') || /\.[a-z0-9]{1,8}$/i.test(pathname);
    // Nor do /.well-known/ lookups: an MCP client probing for OAuth metadata after a 401 needs a plain "no".
    const isMetadata = pathname.startsWith('/.well-known/');
    const isPageRequest =
      (request.method === 'GET' || request.method === 'HEAD') && !pathname.startsWith('/api/') && !isFile && !isMetadata;
    if (isPageRequest && indexHtml && fs.existsSync(indexHtml)) {
      // Client-side routes: every unknown page path gets the SPA shell. A public presentation link is
      // a secret: search engines must not index it even when it gets posted somewhere.
      if (/^\/share\//i.test(pathname)) void reply.header('X-Robots-Tag', 'noindex, nofollow');
      return reply.header('Cache-Control', 'no-cache').type('text/html').sendFile('index.html');
    }
    return reply.status(404).send({ error: 'not_found', message: 'Nicht gefunden' });
  });

  return app;
}
