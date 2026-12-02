import { isIP } from 'node:net';
import path from 'node:path';
import { z } from 'zod';
import { PLACES_PROVIDERS, type PlacesProviderName } from '@itinera/shared';
import type { GoogleLimits } from './places/budget';
import { resolveFileVariables } from './secret-files';

export const WEATHER_PROVIDERS = ['open-meteo', 'mock', 'off'] as const;
export type WeatherProviderName = (typeof WEATHER_PROVIDERS)[number];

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
  /**
   * Google bills every request. Place lookups (details, search) and photos each per UTC day and month, and
   * autocomplete and routes per day: past a limit Itinera answers "limit reached" instead of calling
   * Google. 0 stops the bucket entirely.
   */
  GOOGLE_DAILY_LIMIT: z.coerce.number().int().min(0).default(300),
  GOOGLE_MONTHLY_LIMIT: z.coerce.number().int().min(0).default(1000),
  GOOGLE_AUTOCOMPLETE_DAILY_LIMIT: z.coerce.number().int().min(0).default(1000),
  GOOGLE_ROUTES_DAILY_LIMIT: z.coerce.number().int().min(0).default(1000),
  /** Google's free allowance for autocomplete and for routes is 10,000 a month each. */
  GOOGLE_AUTOCOMPLETE_MONTHLY_LIMIT: z.coerce.number().int().min(0).default(8000),
  GOOGLE_ROUTES_MONTHLY_LIMIT: z.coerce.number().int().min(0).default(5000),
  /** Days a downloaded Google place photo is kept in DATA_DIR/place-photos before it is fetched again; 0 (default) keeps it. */
  PLACE_PHOTO_DAYS: z.coerce.number().int().min(0).max(3650).default(0),
  /**
   * Where the weather of past trip days comes from (it is kept in the database once fetched): Open-Meteo
   * (no key), made-up values for working offline, or nothing. Default: mock with the offline places,
   * nothing in tests, else Open-Meteo.
   */
  WEATHER_PROVIDER: z.enum(WEATHER_PROVIDERS).optional(),
  PLACES_LANGUAGE: z
    .string()
    .regex(/^[a-z]{2}(-[A-Z]{2})?$/)
    .default('de'),
  ALLOW_REGISTRATION: bool.default(false),
  /**
   * When set, registering with a password requires this token (protects the first sign-up on a reachable host).
   * The OIDC provider cannot ask for it, so the first account cannot come from there unless OIDC_ALLOWED_GROUPS
   * says who may claim it.
   */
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
  /** Address the browser opens the app under, e.g. https://itinera.example.net; the OIDC redirect URL is built from it. */
  PUBLIC_URL: z.url({ protocol: /^https?$/ }).optional(),
  /** OpenID Connect issuer exactly as its discovery document names it (Authentik: …/application/o/<slug>/). */
  OIDC_ISSUER: z.url({ protocol: /^https$/ }).optional(),
  OIDC_CLIENT_ID: z.string().optional(),
  /** For a confidential client; without it the app is a public client (PKCE only). Never sent to the browser. */
  OIDC_CLIENT_SECRET: z.string().optional(),
  /** Provider name on the sign-in button ("Mit … anmelden"). */
  OIDC_NAME: z.string().trim().min(1).max(40).optional(),
  /** Comma-separated groups; when set, the `groups` claim must contain one of them. */
  OIDC_ALLOWED_GROUPS: z.string().optional(),
  /**
   * Treat the provider's e-mail addresses as verified even when it says otherwise (Authentik does by default),
   * so an existing account with the same address gets linked. Only for a provider whose users cannot choose
   * somebody else's address.
   */
  OIDC_TRUST_EMAIL: bool.optional(),
  /**
   * Whether a first sign-in through OIDC creates an account (default: ALLOW_REGISTRATION). true opens it for the
   * provider only, while ALLOW_REGISTRATION=false keeps the password registration form closed: the provider's own
   * access rules (group or policy bindings) decide who gets in.
   */
  OIDC_REGISTRATION: bool.optional(),
  /** false: sign-in and registration only through OIDC (refused at start-up without it). */
  PASSWORD_LOGIN: bool.default(true),
});

/** The Immich library of whoever runs the server; it is theirs, so only the listed accounts see it. */
export interface PhotosConfig {
  url: string;
  apiKey: string;
  webUrl: string;
  /** Lower-case e-mail addresses; null means the first account. */
  users: string[] | null;
}

/** Sign-in through an OpenID Connect provider (Authentik). */
export interface OidcConfig {
  issuer: string;
  clientId: string;
  /** Null for a public client. */
  clientSecret: string | null;
  /** Shown on the sign-in button. */
  name: string;
  /** PUBLIC_URL plus the callback path, as registered at the provider. */
  redirectUri: string;
  /** Null: every account of the provider may sign in. */
  allowedGroups: string[] | null;
  /** Link existing accounts by e-mail even without `email_verified`. */
  trustEmail: boolean;
  /** New identities get an account of their own (the very first account is always allowed). */
  allowRegistration: boolean;
}

export const OIDC_CALLBACK_PATH = '/api/auth/oidc/callback';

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
  googleLimits: GoogleLimits;
  placePhotosDir: string;
  /** Null keeps downloaded place photos until their name changes. */
  placePhotoMaxAgeMs: number | null;
  weatherProvider: WeatherProviderName;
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
  /** The origin, without a trailing slash; null when not set. */
  publicUrl: string | null;
  /** Null when OIDC is not set up. */
  oidc: OidcConfig | null;
  /** Sign-in and registration with e-mail and password; only ever false together with OIDC. */
  passwordLogin: boolean;
}

/** An origin only: the app is always served from the root, and anything else would end up inside the redirect URL. */
function publicUrlOf(value: string | undefined): string | null {
  if (!value) return null;
  const url = new URL(value);
  if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
    throw new Error('PUBLIC_URL must be a plain origin like https://itinera.example.net');
  }
  return url.origin;
}

const OIDC_OPTIONS = ['OIDC_CLIENT_SECRET', 'OIDC_NAME', 'OIDC_ALLOWED_GROUPS', 'OIDC_TRUST_EMAIL', 'OIDC_REGISTRATION'] as const;

/** All or nothing, like Immich: a half-configured provider stops the start instead of failing at the first sign-in. */
function oidcConfig(e: z.infer<typeof envSchema>, publicUrl: string | null): OidcConfig | null {
  if (!e.OIDC_ISSUER && !e.OIDC_CLIENT_ID) {
    const stray = OIDC_OPTIONS.filter((key) => e[key] !== undefined);
    if (stray.length > 0) throw new Error(`${stray.join(', ')} only work with OIDC_ISSUER and OIDC_CLIENT_ID`);
    return null;
  }
  if (!e.OIDC_ISSUER || !e.OIDC_CLIENT_ID) throw new Error('OIDC_ISSUER and OIDC_CLIENT_ID must be set together');
  if (!publicUrl) throw new Error('OIDC needs PUBLIC_URL (the address the browser opens) for its redirect URL');
  const groups = e.OIDC_ALLOWED_GROUPS?.split(',')
    .map((group) => group.trim())
    .filter(Boolean);
  // Set but empty (" , ") must not quietly mean "everybody".
  if (groups?.length === 0) throw new Error('OIDC_ALLOWED_GROUPS names no group');
  return {
    issuer: e.OIDC_ISSUER,
    clientId: e.OIDC_CLIENT_ID,
    clientSecret: e.OIDC_CLIENT_SECRET ?? null,
    name: e.OIDC_NAME ?? 'Authentik',
    redirectUri: `${publicUrl}${OIDC_CALLBACK_PATH}`,
    allowedGroups: groups ?? null,
    trustEmail: e.OIDC_TRUST_EMAIL ?? false,
    allowRegistration: e.OIDC_REGISTRATION ?? e.ALLOW_REGISTRATION,
  };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(
    // Empty strings from compose files (`KEY=`) mean "not set". Secrets may come as <NAME>_FILE.
    Object.fromEntries(Object.entries(resolveFileVariables(env)).filter(([, v]) => v !== undefined && v !== '')),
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
  const publicUrl = publicUrlOf(e.PUBLIC_URL);
  const oidc = oidcConfig(e, publicUrl);
  // Never lock everybody out: without a provider, the password is the only way in.
  if (!e.PASSWORD_LOGIN && !oidc) throw new Error('PASSWORD_LOGIN=false needs OIDC (OIDC_ISSUER and OIDC_CLIENT_ID)');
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
    googleLimits: {
      placesPerDay: e.GOOGLE_DAILY_LIMIT,
      placesPerMonth: e.GOOGLE_MONTHLY_LIMIT,
      autocompletePerDay: e.GOOGLE_AUTOCOMPLETE_DAILY_LIMIT,
      autocompletePerMonth: e.GOOGLE_AUTOCOMPLETE_MONTHLY_LIMIT,
      routesPerDay: e.GOOGLE_ROUTES_DAILY_LIMIT,
      routesPerMonth: e.GOOGLE_ROUTES_MONTHLY_LIMIT,
    },
    placePhotosDir: path.join(dataDir, 'place-photos'),
    placePhotoMaxAgeMs: e.PLACE_PHOTO_DAYS === 0 ? null : e.PLACE_PHOTO_DAYS * 86_400_000,
    weatherProvider: e.WEATHER_PROVIDER ?? (e.NODE_ENV === 'test' ? 'off' : placesProvider === 'mock' ? 'mock' : 'open-meteo'),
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
    publicUrl,
    oidc,
    passwordLogin: e.PASSWORD_LOGIN,
  };
}
