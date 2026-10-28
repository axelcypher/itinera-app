import { isIP } from 'node:net';
import path from 'node:path';
import { z } from 'zod';
import { PLACES_PROVIDERS, type PlacesProviderName } from '@itinera/shared';

const bool = z.enum(['true', 'false', '1', '0', 'yes', 'no']).transform((v) => v === 'true' || v === '1' || v === 'yes');

/**
 * Which proxies may set X-Forwarded-*: "false", a hop count ("1" = only the proxy in front, e.g. Traefik;
 * "true" means the same) or a comma-separated list of addresses/CIDRs. Trusting every hop would let a
 * client pick the IP that rate limits count.
 */
const trustProxy = z
  .string()
  .trim()
  .transform((value, ctx): false | number | string[] => {
    const v = value.toLowerCase();
    if (['false', 'no', '0'].includes(v)) return false;
    if (['true', 'yes'].includes(v)) return 1;
    if (/^\d+$/.test(v)) return Number(v);
    const list = value
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    if (list.length > 0 && list.every(isProxyAddress)) return list;
    ctx.addIssue({ code: 'custom', message: 'false, Anzahl Proxys oder Liste von IPs/CIDRs erwartet' });
    return z.NEVER;
  });

/** proxy-addr's named ranges, or an IP address with an optional prefix length that fits its family. */
const NAMED_RANGES = new Set(['loopback', 'linklocal', 'uniquelocal']);
function isProxyAddress(value: string): boolean {
  if (NAMED_RANGES.has(value)) return true;
  const [address = '', prefix, ...rest] = value.split('/');
  const family = isIP(address);
  if (family === 0 || rest.length > 0) return false;
  if (prefix === undefined) return true;
  return /^\d{1,3}$/.test(prefix) && Number(prefix) <= (family === 4 ? 32 : 128);
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATA_DIR: z.string().default('./data'),
  WEB_DIST: z.string().optional(),
  /** Server-side key for Places API (New) and Routes API. Never sent to the browser. */
  GOOGLE_MAPS_API_KEY: z.string().optional(),
  /** Referrer-restricted key for the Maps JavaScript API in the browser; falls back to GOOGLE_MAPS_API_KEY. */
  GOOGLE_MAPS_BROWSER_KEY: z.string().optional(),
  /**
   * Without a browser key the map would need the server key in the browser, where it cannot be
   * referrer-restricted. Development allows that with a warning; production only with this opt-in.
   */
  GOOGLE_MAPS_SHARE_SERVER_KEY: bool.optional(),
  GOOGLE_MAPS_MAP_ID: z.string().optional(),
  PLACES_PROVIDER: z.enum(PLACES_PROVIDERS).optional(),
  PLACES_LANGUAGE: z
    .string()
    .regex(/^[a-z]{2}(-[A-Z]{2})?$/)
    .default('de'),
  ALLOW_REGISTRATION: bool.default(false),
  /** When set, creating an account requires this token (protects the first sign-up on a reachable host). */
  SETUP_TOKEN: z.string().min(12).optional(),
  /** Set behind a TLS-terminating proxy (Traefik) so secure cookies and client IPs work. */
  TRUST_PROXY: trustProxy.default(false),
  COOKIE_SECURE: bool.optional(),
  SESSION_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  MAX_UPLOAD_MB: z.coerce.number().int().min(1).max(200).default(20),
  /** Daily consistent database snapshots kept in DATA_DIR/backups; 0 turns them off. */
  BACKUP_KEEP_DAYS: z.coerce.number().int().min(0).max(365).default(7),
  /** Immich base URL as the server reaches it, e.g. https://immich.example.net. */
  IMMICH_URL: z.url({ protocol: /^https?$/ }).optional(),
  /** Immich API key with album.read, asset.read and asset.view. Never sent to the browser. */
  IMMICH_API_KEY: z.string().optional(),
  /** Where the browser opens Immich ("In Immich öffnen"), when it differs from IMMICH_URL. */
  IMMICH_PUBLIC_URL: z.url({ protocol: /^https?$/ }).optional(),
  /** Comma-separated e-mail addresses of the accounts that may use the Immich library; default: the first account. */
  IMMICH_USERS: z.string().optional(),
});

/** The Immich library of whoever runs the server; it is theirs, so only the listed accounts see it. */
export interface PhotosConfig {
  url: string;
  apiKey: string;
  webUrl: string;
  /** Lower-case e-mail addresses; null means the first account. */
  users: string[] | null;
}

export interface Config {
  env: 'development' | 'production' | 'test';
  host: string;
  port: number;
  logLevel: string;
  dataDir: string;
  databasePath: string;
  uploadsDir: string;
  webDist: string | null;
  placesProvider: PlacesProviderName;
  googleApiKey: string | null;
  googleBrowserKey: string | null;
  /** True when no separate browser key is set and the server key would go to the browser. */
  browserKeyIsServerKey: boolean;
  googleMapId: string | null;
  placesLanguage: string;
  allowRegistration: boolean;
  setupToken: string | null;
  trustProxy: false | number | string[];
  cookieSecure: boolean;
  sessionDays: number;
  maxUploadBytes: number;
  backupDir: string;
  backupKeepDays: number;
  /** Null when Immich is not set up. */
  photos: PhotosConfig | null;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(
    // Empty strings from compose files (`KEY=`) mean "not set".
    Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== '')),
  );
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid configuration: ${problems}`);
  }
  const e = parsed.data;
  const googleApiKey = e.GOOGLE_MAPS_API_KEY ?? null;
  const placesProvider = e.PLACES_PROVIDER ?? (googleApiKey ? 'google' : 'disabled');
  if (placesProvider === 'google' && !googleApiKey) {
    throw new Error('PLACES_PROVIDER=google requires GOOGLE_MAPS_API_KEY');
  }
  if (!!e.IMMICH_URL !== !!e.IMMICH_API_KEY) throw new Error('IMMICH_URL and IMMICH_API_KEY must be set together');
  const immichUsers = e.IMMICH_USERS?.split(',')
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
  const dataDir = path.resolve(e.DATA_DIR);
  const shareServerKey = e.GOOGLE_MAPS_SHARE_SERVER_KEY ?? e.NODE_ENV !== 'production';
  return {
    env: e.NODE_ENV,
    host: e.HOST,
    port: e.PORT,
    logLevel: e.LOG_LEVEL,
    dataDir,
    databasePath: path.join(dataDir, 'itinera.db'),
    uploadsDir: path.join(dataDir, 'uploads'),
    webDist: e.WEB_DIST ? path.resolve(e.WEB_DIST) : null,
    placesProvider,
    googleApiKey,
    googleBrowserKey: e.GOOGLE_MAPS_BROWSER_KEY ?? (shareServerKey ? googleApiKey : null),
    browserKeyIsServerKey: !e.GOOGLE_MAPS_BROWSER_KEY && shareServerKey && !!googleApiKey,
    googleMapId: e.GOOGLE_MAPS_MAP_ID ?? null,
    placesLanguage: e.PLACES_LANGUAGE,
    allowRegistration: e.ALLOW_REGISTRATION,
    setupToken: e.SETUP_TOKEN ?? null,
    trustProxy: e.TRUST_PROXY,
    cookieSecure: e.COOKIE_SECURE ?? e.TRUST_PROXY !== false,
    sessionDays: e.SESSION_DAYS,
    maxUploadBytes: e.MAX_UPLOAD_MB * 1024 * 1024,
    backupDir: path.join(dataDir, 'backups'),
    backupKeepDays: e.BACKUP_KEEP_DAYS,
    photos:
      e.IMMICH_URL && e.IMMICH_API_KEY
        ? {
            url: e.IMMICH_URL,
            apiKey: e.IMMICH_API_KEY,
            webUrl: (e.IMMICH_PUBLIC_URL ?? e.IMMICH_URL).replace(/\/+$/, ''),
            users: immichUsers?.length ? immichUsers : null,
          }
        : null,
  };
}
