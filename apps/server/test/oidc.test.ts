import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import type { LightMyRequestResponse } from 'fastify';
import type { CustomFetch } from 'openid-client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '@itinera/shared';
import { CSRF_HEADER, CSRF_VALUE } from '../src/app';
import { OidcClient } from '../src/auth/oidc';
import { loadConfig } from '../src/config';
import { safeReturnTo } from '../src/routes/oidc';
import { createTestApp, type TestApp } from './helpers';

const ISSUER = 'https://auth.example.net/application/o/itinera/';
const AUTHORIZE = 'https://auth.example.net/application/o/authorize/';
const CLIENT_ID = 'itinera-test-client';
const CLIENT_SECRET = 'client-secret-that-must-stay-out-of-logs';
const PUBLIC_URL = 'https://itinera.example.net';
const OIDC_ENV = { PUBLIC_URL, OIDC_ISSUER: ISSUER, OIDC_CLIENT_ID: CLIENT_ID, OIDC_CLIENT_SECRET: CLIENT_SECRET };

// One key for all tests: generating RSA keys is slow.
const KEY = generateKeyPairSync('rsa', { modulusLength: 2048 });

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const base64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

type Claims = Record<string, unknown>;

/**
 * An OpenID provider in memory, laid out like Authentik: discovery, JWKS, token and userinfo endpoints, and
 * ID tokens signed with a key made for the test run. `authorize` plays the browser's visit to its sign-in page.
 */
class FakeProvider {
  /** Who signs in at the provider; these claims go into the ID token. */
  person: Claims = { sub: 'ak-1', email: 'reisende@example.com', email_verified: true, name: 'Reisende', groups: ['itinera'] };
  /** Overrides for the next ID tokens (wrong nonce, audience, …). */
  tamper: Claims = {};
  /** What the userinfo endpoint answers; the person's claims by default. */
  userinfo: Claims | null = null;
  signingKey: KeyObject = KEY.privateKey;
  discoveryDown = false;
  /** Everything secret the provider handed out: none of it may show up in the log. */
  readonly secrets: string[] = [];
  readonly calls: string[] = [];
  private readonly codes = new Map<string, { nonce: string; challenge: string; person: Claims }>();

  fetch: CustomFetch = async (url, options) => {
    const { pathname } = new URL(url);
    this.calls.push(pathname);
    switch (pathname) {
      case '/application/o/itinera/.well-known/openid-configuration':
        if (this.discoveryDown) return new Response('Bad Gateway', { status: 502 });
        return json({
          issuer: ISSUER,
          authorization_endpoint: AUTHORIZE,
          token_endpoint: 'https://auth.example.net/application/o/token/',
          userinfo_endpoint: 'https://auth.example.net/application/o/userinfo/',
          jwks_uri: 'https://auth.example.net/application/o/itinera/jwks/',
          response_types_supported: ['code'],
          subject_types_supported: ['public'],
          id_token_signing_alg_values_supported: ['RS256'],
          token_endpoint_auth_methods_supported: ['client_secret_post', 'client_secret_basic'],
          code_challenge_methods_supported: ['S256'],
        });
      case '/application/o/itinera/jwks/':
        return json({ keys: [{ ...KEY.publicKey.export({ format: 'jwk' }), kid: 'test-key', use: 'sig', alg: 'RS256' }] });
      case '/application/o/token/':
        return this.token(new URLSearchParams(options.body instanceof URLSearchParams ? options.body : String(options.body)));
      case '/application/o/userinfo/':
        if (!options.headers.authorization?.startsWith('Bearer ')) return json({ error: 'invalid_token' }, 401);
        return json(this.userinfo ?? this.person);
    }
    return json({ error: 'not_found' }, 404);
  };

  private token(body: URLSearchParams): Response {
    const pending = this.codes.get(body.get('code') ?? '');
    this.codes.delete(body.get('code') ?? '');
    const verifier = body.get('code_verifier') ?? '';
    const valid =
      pending &&
      body.get('grant_type') === 'authorization_code' &&
      body.get('client_id') === CLIENT_ID &&
      body.get('client_secret') === CLIENT_SECRET &&
      body.get('redirect_uri') === `${PUBLIC_URL}/api/auth/oidc/callback` &&
      createHash('sha256').update(verifier).digest('base64url') === pending.challenge;
    if (!valid) return json({ error: 'invalid_grant' }, 400);
    const now = Math.floor(Date.now() / 1000);
    const header = { alg: 'RS256', kid: 'test-key', typ: 'JWT' };
    const payload = {
      iss: ISSUER,
      aud: CLIENT_ID,
      iat: now,
      exp: now + 300,
      nonce: pending.nonce,
      ...pending.person,
      ...this.tamper,
    };
    const input = `${base64url(header)}.${base64url(payload)}`;
    const idToken = `${input}.${sign('sha256', Buffer.from(input), this.signingKey).toString('base64url')}`;
    const accessToken = randomBytes(24).toString('hex');
    this.secrets.push(idToken, accessToken, verifier);
    return json({ access_token: accessToken, token_type: 'Bearer', expires_in: 300, id_token: idToken });
  }

  /** The person signs in at the provider, which sends the browser back with a code: returns that callback path. */
  authorize(location: string): string {
    const url = new URL(location);
    expect(`${url.origin}${url.pathname}`).toBe(AUTHORIZE);
    const params = url.searchParams;
    const code = randomBytes(16).toString('hex');
    this.codes.set(code, { nonce: params.get('nonce')!, challenge: params.get('code_challenge')!, person: { ...this.person } });
    this.secrets.push(code, params.get('state')!, params.get('nonce')!, params.get('code_challenge')!);
    const back = new URL(params.get('redirect_uri')!);
    back.search = new URLSearchParams({ code, state: params.get('state')! }).toString();
    return `${back.pathname}${back.search}`;
  }
}

/** A browser: keeps every cookie the app sets, the session as well as the OIDC transaction cookie. */
class Browser {
  readonly cookies = new Map<string, string>();
  /** Every cookie value the app ever set here. */
  readonly seen: string[] = [];

  constructor(private readonly t: TestApp) {}

  async request(method: 'GET' | 'POST', url: string, payload?: object, headers: Record<string, string> = {}) {
    const cookie = [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
    const response = await this.t.app.inject({
      method,
      url,
      payload,
      headers: { ...(method === 'POST' ? { [CSRF_HEADER]: CSRF_VALUE } : {}), ...(cookie ? { cookie } : {}), ...headers },
    });
    for (const set of response.cookies as { name: string; value: string; expires?: Date }[]) {
      if (!set.value || (set.expires && set.expires.getTime() <= Date.now())) {
        this.cookies.delete(set.name);
      } else {
        this.cookies.set(set.name, set.value);
        this.seen.push(set.value);
      }
    }
    return response;
  }

  get = (url: string) => this.request('GET', url);
  post = (url: string, payload: object) => this.request('POST', url, payload);

  async start(returnTo?: string) {
    const response = await this.get(
      `/api/auth/oidc/start${returnTo === undefined ? '' : `?returnTo=${encodeURIComponent(returnTo)}`}`,
    );
    expect(response.statusCode).toBe(302);
    return response;
  }

  /** Button, provider, back to the app: the app's answer to the provider's redirect. */
  async signIn(provider: FakeProvider, returnTo?: string) {
    return this.get(provider.authorize((await this.start(returnTo)).headers.location as string));
  }

  async me() {
    const response = await this.get('/api/auth/me');
    return response.statusCode === 200 ? (response.json() as { user: { id: string; email: string; name: string } }).user : null;
  }
}

const redirectOf = (response: LightMyRequestResponse) => {
  expect(response.statusCode).toBe(302);
  return response.headers.location as string;
};

describe('OIDC configuration', () => {
  it('is off without issuer and client id, and refuses half a configuration', () => {
    expect(loadConfig({})).toMatchObject({ oidc: null, passwordLogin: true, publicUrl: null });
    expect(() => loadConfig({ PUBLIC_URL, OIDC_ISSUER: ISSUER })).toThrow(/OIDC_ISSUER and OIDC_CLIENT_ID must be set together/);
    expect(() => loadConfig({ PUBLIC_URL, OIDC_CLIENT_ID: CLIENT_ID })).toThrow(/together/);
    expect(() => loadConfig({ OIDC_CLIENT_SECRET: CLIENT_SECRET })).toThrow(/OIDC_CLIENT_SECRET only work/);
    expect(() => loadConfig({ OIDC_ALLOWED_GROUPS: 'admins', OIDC_TRUST_EMAIL: 'true' })).toThrow(
      /OIDC_ALLOWED_GROUPS, OIDC_TRUST_EMAIL/,
    );
    expect(() => loadConfig({ OIDC_ISSUER: ISSUER, OIDC_CLIENT_ID: CLIENT_ID })).toThrow(/PUBLIC_URL/);
    expect(() => loadConfig({ ...OIDC_ENV, OIDC_ISSUER: 'http://auth.example.net/application/o/itinera/' })).toThrow(
      /OIDC_ISSUER/,
    );
    for (const bad of [
      'https://itinera.example.net/?x=1',
      'https://itinera.example.net/app',
      'https://u:p@itinera.example.net',
    ]) {
      expect(() => loadConfig({ ...OIDC_ENV, PUBLIC_URL: bad })).toThrow(/PUBLIC_URL must be a plain origin/);
    }
  });

  it('never locks everybody out: no password sign-in only with OIDC', () => {
    expect(() => loadConfig({ PASSWORD_LOGIN: 'false' })).toThrow(/PASSWORD_LOGIN=false needs OIDC/);
    expect(loadConfig({ ...OIDC_ENV, PASSWORD_LOGIN: 'false' }).passwordLogin).toBe(false);
  });

  it('builds the redirect URL from PUBLIC_URL and reads the options', () => {
    const config = loadConfig({
      ...OIDC_ENV,
      PUBLIC_URL: 'https://itinera.example.net/',
      OIDC_ALLOWED_GROUPS: ' itinera, admins ,',
      OIDC_TRUST_EMAIL: 'true',
    });
    expect(config.oidc).toEqual({
      issuer: ISSUER,
      clientId: CLIENT_ID,
      clientSecret: CLIENT_SECRET,
      name: 'Authentik',
      redirectUri: 'https://itinera.example.net/api/auth/oidc/callback',
      allowedGroups: ['itinera', 'admins'],
      trustEmail: true,
    });
    expect(loadConfig({ ...OIDC_ENV, OIDC_CLIENT_SECRET: '', OIDC_NAME: 'Homelab' }).oidc).toMatchObject({
      clientSecret: null,
      name: 'Homelab',
      allowedGroups: null,
      trustEmail: false,
    });
  });
});

describe('return paths after signing in', () => {
  it('keeps paths of the app and sends everything else home', () => {
    expect(safeReturnTo('/trips/abc?tab=map#day-2')).toBe('/trips/abc?tab=map#day-2');
    expect(safeReturnTo('/')).toBe('/');
    for (const bad of [
      undefined,
      ['/trips'],
      '',
      'trips',
      'https://evil.example',
      '//evil.example',
      '/\\evil.example',
      '/\t/evil.example',
      '/\n/evil.example',
      'javascript:alert(1)',
      '/api/auth/oidc/start',
      '/API',
      `/${'x'.repeat(1001)}`,
    ]) {
      expect(safeReturnTo(bad)).toBe('/');
    }
  });
});

describe('pending sign-ins', () => {
  it('keeps at most 1000, dropping the oldest, so a flood of starts cannot grow memory', async () => {
    const config = loadConfig({ ...OIDC_ENV }).oidc!;
    const client = new OidcClient(config, new FakeProvider().fetch);
    const stateOf = (url: URL) => url.searchParams.get('state')!;
    const first = stateOf(await client.start('browser', '/'));
    const second = stateOf(await client.start('browser', '/'));
    let last = '';
    for (let i = 0; i < 999; i++) last = stateOf(await client.start('browser', '/'));
    expect(client.take(first, 'browser')).toBeNull();
    expect(client.take(second, 'browser')).toMatchObject({ state: second, returnTo: '/' });
    expect(client.take(last, 'browser')).toMatchObject({ state: last });
    // Taken means gone.
    expect(client.take(last, 'browser')).toBeNull();
  });
});

describe('sign-in through OIDC', () => {
  let t: TestApp | undefined;
  let provider: FakeProvider;

  const setup = async (env: Record<string, string> = {}, logStream?: { write: (line: string) => void }) => {
    provider = new FakeProvider();
    t = await createTestApp({ ...OIDC_ENV, ...env }, undefined, undefined, { oidcFetch: provider.fetch, logStream });
    return new Browser(t);
  };
  const users = () => (t!.db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
  const identities = () => t!.db.prepare('SELECT issuer, subject, user_id FROM oidc_identities').all();

  afterEach(async () => {
    vi.useRealTimers();
    await t?.close();
    t = undefined;
  });

  it('tells the web app about the provider', async () => {
    const browser = await setup({ OIDC_NAME: 'Homelab' });
    const config = (await browser.get('/api/config')).json() as AppConfig;
    expect(config).toMatchObject({ oidc: { name: 'Homelab' }, passwordLogin: true });
  });

  it('sends the browser to the provider with PKCE, state and nonce, remembered in a short-lived cookie', async () => {
    const browser = await setup({ COOKIE_SECURE: 'true' });
    const first = await browser.start();
    const url = new URL(redirectOf(first));
    expect(`${url.origin}${url.pathname}`).toBe(AUTHORIZE);
    const params = Object.fromEntries(url.searchParams);
    expect(params).toMatchObject({
      response_type: 'code',
      client_id: CLIENT_ID,
      redirect_uri: 'https://itinera.example.net/api/auth/oidc/callback',
      scope: 'openid email profile',
      code_challenge_method: 'S256',
    });
    expect(params.code_challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(params.state!.length).toBeGreaterThanOrEqual(32);
    expect(params.nonce!.length).toBeGreaterThanOrEqual(32);
    expect(params).not.toHaveProperty('client_secret');
    expect(first.headers['cache-control']).toBe('no-store');

    const cookie = first.cookies.find((c) => c.name === 'itinera_oidc')!;
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', secure: true, path: '/api/auth/oidc', maxAge: 600 });
    // The cookie binds the browser, not one attempt: a second start keeps it and gets its own state.
    const second = new URL(redirectOf(await browser.start())).searchParams;
    expect(browser.cookies.get('itinera_oidc')).toBe(cookie.value);
    expect(second.get('state')).not.toBe(params.state);
    expect(second.get('nonce')).not.toBe(params.nonce);
    expect(second.get('code_challenge')).not.toBe(params.code_challenge);
  });

  it('creates the first account, signs in with it, and knows the identity next time', async () => {
    const browser = await setup();
    const callback = await browser.signIn(provider, '/trips/abc');
    expect(redirectOf(callback)).toBe('/trips/abc');
    expect(callback.headers['cache-control']).toBe('no-store');
    const session = callback.cookies.find((c) => c.name === 'itinera_session')!;
    expect(session).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    expect(callback.cookies.find((c) => c.name === 'itinera_oidc')?.value).toBe('');
    const me = await browser.me();
    expect(me).toMatchObject({ email: 'reisende@example.com', name: 'Reisende' });
    expect(identities()).toEqual([{ issuer: ISSUER, subject: 'ak-1', user_id: me!.id }]);

    // The account has no password: no password opens it.
    const stored = t!.db.prepare('SELECT password_hash FROM users').get() as { password_hash: string };
    expect(stored.password_hash).toBe('!oidc');
    const password = await new Browser(t!).post('/api/auth/login', { email: 'reisende@example.com', password: '!oidc' });
    expect(password.statusCode).toBe(401);

    // Known by its subject, even after the address changed at the provider.
    provider.person = { ...provider.person, email: 'neu@example.com', name: 'Anders' };
    const again = new Browser(t!);
    expect(redirectOf(await again.signIn(provider))).toBe('/');
    expect(await again.me()).toEqual(me);
    expect(users()).toBe(1);
  });

  it('links an existing account by its verified e-mail address', async () => {
    const browser = await setup();
    await browser.post('/api/auth/register', { email: 'Reisende@Example.com', name: 'Konto', password: 'geheim-genug' });
    const account = await browser.me();
    const oldSession = browser.cookies.get('itinera_session')!;
    provider.person = { ...provider.person, email: 'REISENDE@example.com' };

    expect(redirectOf(await browser.signIn(provider))).toBe('/');
    expect(await browser.me()).toEqual(account);
    expect(identities()).toEqual([{ issuer: ISSUER, subject: 'ak-1', user_id: account!.id }]);
    expect(users()).toBe(1);
    // The session the browser had before was replaced, not kept alongside.
    const old = await t!.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: `itinera_session=${oldSession}` } });
    expect(old.statusCode).toBe(401);
    // The password still works.
    expect(
      (await new Browser(t!).post('/api/auth/login', { email: 'reisende@example.com', password: 'geheim-genug' })).statusCode,
    ).toBe(200);
  });

  it('does not link by an unverified address, unless OIDC_TRUST_EMAIL says so', async () => {
    let browser = await setup();
    await new Browser(t!).post('/api/auth/register', { email: 'reisende@example.com', name: 'Konto', password: 'geheim-genug' });
    provider.person = { ...provider.person, email_verified: false };
    expect(redirectOf(await browser.signIn(provider))).toBe('/login?error=oidc_email_unverified');
    expect(await browser.me()).toBeNull();
    expect(identities()).toEqual([]);
    await t!.close();

    browser = await setup({ OIDC_TRUST_EMAIL: 'true' });
    await new Browser(t!).post('/api/auth/register', { email: 'reisende@example.com', name: 'Konto', password: 'geheim-genug' });
    provider.person = { ...provider.person, email_verified: false };
    expect(redirectOf(await browser.signIn(provider))).toBe('/');
    expect((await browser.me())?.name).toBe('Konto');
  });

  it('creates further accounts only where registration is open', async () => {
    let browser = await setup();
    await new Browser(t!).post('/api/auth/register', { email: 'erste@example.com', name: 'Erste', password: 'geheim-genug' });
    expect(redirectOf(await browser.signIn(provider))).toBe('/login?error=oidc_registration_closed');
    expect(users()).toBe(1);
    await t!.close();

    browser = await setup({ ALLOW_REGISTRATION: 'true' });
    await new Browser(t!).post('/api/auth/register', { email: 'erste@example.com', name: 'Erste', password: 'geheim-genug' });
    provider.person = { sub: 'ak-2', email: 'zweite@example.com', email_verified: false, preferred_username: 'zweite' };
    expect(redirectOf(await browser.signIn(provider))).toBe('/');
    expect(await browser.me()).toMatchObject({ email: 'zweite@example.com', name: 'zweite' });
    expect(users()).toBe(2);
  });

  it('needs an e-mail address, and asks the userinfo endpoint when the ID token has none', async () => {
    const browser = await setup();
    provider.person = { sub: 'ak-1', name: 'Reisende' };
    provider.userinfo = { sub: 'ak-1', email: 'aus-userinfo@example.com', email_verified: true };
    expect(redirectOf(await browser.signIn(provider))).toBe('/');
    expect((await browser.me())?.email).toBe('aus-userinfo@example.com');

    provider.person = { sub: 'ak-9' };
    provider.userinfo = { sub: 'ak-9', email: 'kein-mail' };
    const other = new Browser(t!);
    expect(redirectOf(await other.signIn(provider))).toBe('/login?error=oidc_no_email');
  });

  it('admits only members of OIDC_ALLOWED_GROUPS, on every sign-in', async () => {
    const browser = await setup({ OIDC_ALLOWED_GROUPS: 'itinera,admins' });
    provider.person = { ...provider.person, groups: ['family'] };
    expect(redirectOf(await browser.signIn(provider))).toBe('/login?error=oidc_group');
    expect(users()).toBe(0);

    provider.person = { ...provider.person, groups: ['family', 'admins'] };
    expect(redirectOf(await browser.signIn(provider))).toBe('/');

    provider.person = { ...provider.person, groups: undefined };
    const later = new Browser(t!);
    expect(redirectOf(await later.signIn(provider))).toBe('/login?error=oidc_group');
    expect(await later.me()).toBeNull();
  });

  it('refuses a callback without its pending login: wrong state, other browser, replay, expiry', async () => {
    const browser = await setup();
    const callback = provider.authorize(redirectOf(await browser.start()));
    const tampered = callback.replace(/state=[^&]+/, 'state=forged');
    expect(redirectOf(await browser.get(tampered))).toBe('/login?error=oidc_expired');

    // Someone else's callback URL does not sign this browser in, and uses the attempt up.
    const victim = await browser.start();
    const foreign = provider.authorize(redirectOf(victim));
    expect(redirectOf(await new Browser(t!).get(foreign))).toBe('/login?error=oidc_expired');
    expect(redirectOf(await browser.get(foreign))).toBe('/login?error=oidc_expired');

    // A callback works once, even with the cookie it was started with.
    const used = provider.authorize(redirectOf(await browser.start()));
    const binding = browser.cookies.get('itinera_oidc')!;
    expect(redirectOf(await browser.get(used))).toBe('/');
    browser.cookies.set('itinera_oidc', binding);
    expect(redirectOf(await browser.get(used))).toBe('/login?error=oidc_expired');

    vi.useFakeTimers({ toFake: ['Date'] });
    const late = provider.authorize(redirectOf(await browser.start()));
    vi.setSystemTime(Date.now() + 11 * 60 * 1000);
    expect(redirectOf(await browser.get(late))).toBe('/login?error=oidc_expired');
  });

  it('refuses ID tokens that do not hold up', async () => {
    const browser = await setup();
    provider.tamper = { nonce: 'replayed-nonce' };
    expect(redirectOf(await browser.signIn(provider))).toBe('/login?error=oidc_failed');
    provider.tamper = { aud: 'another-client' };
    expect(redirectOf(await browser.signIn(provider))).toBe('/login?error=oidc_failed');
    provider.tamper = { iss: 'https://evil.example/' };
    expect(redirectOf(await browser.signIn(provider))).toBe('/login?error=oidc_failed');
    provider.tamper = { exp: Math.floor(Date.now() / 1000) - 3600 };
    expect(redirectOf(await browser.signIn(provider))).toBe('/login?error=oidc_failed');
    provider.tamper = {};
    provider.signingKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
    expect(redirectOf(await browser.signIn(provider))).toBe('/login?error=oidc_failed');
    expect(await browser.me()).toBeNull();
    expect(users()).toBe(0);
  });

  it('reports the provider’s refusal', async () => {
    const browser = await setup();
    const denied = new URL(redirectOf(await browser.start())).searchParams.get('state')!;
    expect(redirectOf(await browser.get(`/api/auth/oidc/callback?error=access_denied&state=${denied}`))).toBe(
      '/login?error=oidc_denied',
    );
    const failed = new URL(redirectOf(await browser.start())).searchParams.get('state')!;
    expect(redirectOf(await browser.get(`/api/auth/oidc/callback?error=server_error&state=${failed}`))).toBe(
      '/login?error=oidc_failed',
    );
    expect(await browser.me()).toBeNull();
  });

  it('reports an unreachable provider and tries the discovery again next time', async () => {
    const browser = await setup();
    provider.discoveryDown = true;
    const unavailable = await browser.get('/api/auth/oidc/start');
    expect(redirectOf(unavailable)).toBe('/login?error=oidc_unavailable');
    expect(unavailable.cookies.find((c) => c.name === 'itinera_oidc')).toBeUndefined();
    provider.discoveryDown = false;
    expect(redirectOf(await browser.signIn(provider))).toBe('/');
  });

  it('refuses access tokens on the OIDC routes', async () => {
    await setup();
    for (const url of ['/api/auth/oidc/start', '/api/auth/oidc/callback?code=x&state=y']) {
      const response = await t!.app.inject({ method: 'GET', url, headers: { authorization: 'Bearer itn_whatever' } });
      expect(response.statusCode).toBe(403);
      expect(response.json().error).toBe('session_required');
    }
  });

  it('refuses password sign-in and registration when PASSWORD_LOGIN=false', async () => {
    const browser = await setup({ PASSWORD_LOGIN: 'false' });
    expect(((await browser.get('/api/config')).json() as AppConfig).passwordLogin).toBe(false);
    const register = await browser.post('/api/auth/register', { email: 'a@example.com', name: 'A', password: 'geheim-genug' });
    expect(register.statusCode).toBe(403);
    expect(register.json().error).toBe('password_login_disabled');
    expect((await browser.post('/api/auth/login', { email: 'a@example.com', password: 'geheim-genug' })).statusCode).toBe(403);
    // The first account comes from the provider instead.
    expect(redirectOf(await browser.signIn(provider))).toBe('/');
    expect(users()).toBe(1);
  });

  it('keeps codes, state, tokens and the client secret out of the log', async () => {
    const lines: string[] = [];
    const browser = await setup({}, { write: (line) => lines.push(line) });
    expect(redirectOf(await browser.signIn(provider))).toBe('/');
    provider.tamper = { nonce: 'replayed-nonce' };
    expect(redirectOf(await browser.signIn(provider))).toBe('/login?error=oidc_failed');

    const log = lines.join('\n');
    expect(log).toContain('"url":"/api/auth/oidc/callback"');
    expect(log).toContain('signed in through OIDC');
    expect(log).toContain('OIDC sign-in failed');
    expect(provider.secrets.length).toBeGreaterThanOrEqual(10);
    expect(browser.seen.length).toBeGreaterThanOrEqual(3);
    for (const secret of [...provider.secrets, CLIENT_SECRET, 'replayed-nonce', ...browser.seen]) {
      expect(log).not.toContain(secret);
    }
    // Nor the person's claims, which the library attaches to a failed check.
    expect(log).not.toContain('reisende@example.com');
  });

  it('has no OIDC routes when no provider is set up', async () => {
    t = await createTestApp();
    const response = await t.app.inject({ method: 'GET', url: '/api/auth/oidc/start' });
    expect(response.statusCode).toBe(404);
    expect(((await t.app.inject({ method: 'GET', url: '/api/config' })).json() as AppConfig).oidc).toBeNull();
  });
});
