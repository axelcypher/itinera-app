import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { registerSchema, type AppConfig, type OidcErrorCode, type User } from '@itinera/shared';
import { describeOidcError, OIDC_LOGIN_TTL_MS, OidcError, type OidcIdentity } from '../auth/oidc';
import { hasPassword, NO_PASSWORD } from '../auth/password';
import { OIDC_CALLBACK_PATH, type OidcConfig } from '../config';
import { requireUser, type AppContext } from '../context';
import { HttpError, parse } from '../http/errors';
import { SESSION_COOKIE, setSessionCookie } from './auth';

/** Ties a sign-in at the provider to the browser that started it; only sent to the OIDC routes. */
export const OIDC_COOKIE = 'itinera_oidc';
const OIDC_COOKIE_PATH = '/api/auth/oidc';
const BROWSER_ID = /^[A-Za-z0-9_-]{43}$/;

/**
 * Where to go after signing in: a path of this app only, in the normalised form the browser will follow.
 * One leading slash ("//host" is another site, and "/.//host" normalises to it), no backslashes (browsers read
 * "/\host" as "//host") or control characters (they drop tabs and newlines, turning "/\t/host" into "//host"),
 * not the API (also not as "/%61pi"). Normalising also percent-encodes "€" and friends, which a Location header
 * could not carry.
 */
export function safeReturnTo(value: unknown): string {
  if (typeof value !== 'string' || value.length > 1000) return '/';
  if (!/^\/(?![/\\])/.test(value) || /[\\\p{Cc}]/u.test(value)) return '/';
  const base = 'https://itinera.invalid';
  const url = new URL(value, base);
  if (url.origin !== base) return '/';
  let decoded: string;
  try {
    decoded = decodeURIComponent(url.pathname);
  } catch {
    return '/';
  }
  if (/^\/[/\\]/.test(url.pathname) || /^\/[/\\]/.test(decoded) || /^\/api(\/|$)/i.test(decoded)) return '/';
  return `${url.pathname}${url.search}${url.hash}`;
}

/** A (safe) return path with `?oidc=linked`: the page then says which provider account was just linked. */
function withLinkedMarker(returnTo: string): string {
  const url = new URL(returnTo, 'https://itinera.invalid');
  url.searchParams.set('oidc', 'linked');
  return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * The rate-limit bucket of a client address. IPv6 clients usually get a whole /64, so the bucket is that
 * network: one client could otherwise start sign-ins without limit and push other people's pending ones out.
 */
export function networkOf(ip: string): string {
  const address = ip.split('%')[0]!;
  if (!address.includes(':')) return address;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address);
  if (mapped) return mapped[1]!;
  // An embedded IPv4 address takes the room of two groups.
  const groups = (part: string) => (part ? part.split(':').flatMap((group) => (group.includes('.') ? ['0', '0'] : [group])) : []);
  const [head = '', tail] = address.split('::');
  const left = groups(head);
  const right = tail === undefined ? [] : groups(tail);
  const zeros = tail === undefined ? [] : Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0');
  const full = [...left, ...zeros, ...right];
  return `${full
    .slice(0, 4)
    .map((group) => parseInt(group, 16).toString(16))
    .join(':')}::/64`;
}

class Refusal extends Error {
  constructor(readonly code: OidcErrorCode) {
    super(code);
  }
}

type Outcome = 'known' | 'linked' | 'created';

/**
 * Checked at every sign-in through the provider, not only the first. It does not end what already exists:
 * open sessions, access tokens and a password of the account keep working (see the deploy README).
 */
function checkGroups(oidc: OidcConfig, identity: OidcIdentity): void {
  const allowed = oidc.allowedGroups;
  if (allowed && !identity.groups?.some((group) => allowed.includes(group))) throw new Refusal('oidc_group');
}

/**
 * The account for a verified identity. Known identities sign in to their account. A new one is linked to the
 * account with its e-mail address when the provider vouches for the address (or OIDC_TRUST_EMAIL says it may be
 * trusted anyway) and that account has no identity of this provider yet; otherwise it gets an account of its
 * own, where registration is open. Synchronous, so the checks and inserts cannot interleave with another sign-in.
 */
function accountFor(ctx: AppContext, oidc: OidcConfig, identity: OidcIdentity): { user: User; outcome: Outcome } {
  checkGroups(oidc, identity);
  return ctx.db.transaction((): { user: User; outcome: Outcome } => {
    const known = ctx.auth.findByIdentity(identity.issuer, identity.subject);
    if (known) {
      ctx.auth.touchIdentity(identity);
      return { user: known, outcome: 'known' };
    }
    const email = registerSchema.shape.email.safeParse(identity.email);
    if (!email.success) throw new Refusal('oidc_no_email');
    const existing = ctx.auth.findByEmail(email.data);
    if (existing) {
      // Unverified, the address proves nothing: anybody could have entered it at the provider.
      if (!identity.emailVerified && !oidc.trustEmail) throw new Refusal('oidc_email_unverified');
      // Its owner signs in with the identity linked already; another one with the same address is somebody else.
      if (ctx.auth.hasIdentity(existing.id, identity.issuer)) throw new Refusal('oidc_already_linked');
      ctx.auth.linkIdentity(existing.id, identity);
      return { user: { id: existing.id, email: existing.email, name: existing.name }, outcome: 'linked' };
    }
    // The first account always, more only with OIDC_REGISTRATION (default: ALLOW_REGISTRATION, like the form).
    if (!oidc.allowRegistration && ctx.auth.countUsers() > 0) throw new Refusal('oidc_registration_closed');
    // SETUP_TOKEN guards the first account (the server's owner); the provider cannot ask for it. Only a group
    // restriction says who may claim it, short of that the first account is registered with the code.
    if (ctx.config.setupToken && ctx.auth.countUsers() === 0 && !oidc.allowedGroups) throw new Refusal('oidc_setup_token');
    const name = (identity.name ?? email.data.split('@')[0]!).slice(0, 100);
    const user = ctx.auth.createUser(email.data, name, NO_PASSWORD);
    ctx.auth.linkIdentity(user.id, identity);
    return { user, outcome: 'created' };
  })();
}

/** Links the identity to the signed-in account that asked for it: no e-mail address has to be trusted. */
function linkTo(ctx: AppContext, oidc: OidcConfig, userId: string, identity: OidcIdentity): void {
  checkGroups(oidc, identity);
  ctx.db.transaction(() => {
    const known = ctx.auth.findByIdentity(identity.issuer, identity.subject);
    if (known) {
      if (known.id !== userId) throw new Refusal('oidc_identity_taken');
      ctx.auth.touchIdentity(identity);
      return;
    }
    if (ctx.auth.hasIdentity(userId, identity.issuer)) throw new Refusal('oidc_already_linked');
    ctx.auth.linkIdentity(userId, identity);
  })();
}

/** Whether the account could still sign in without its provider identity: with its own password, if allowed. */
export function mayUnlink(ctx: AppContext, userId: string): boolean {
  return ctx.config.passwordLogin && hasPassword(ctx.auth.passwordHashOf(userId) ?? '');
}

/** The provider for /api/config: its name, and the signed-in user's link to it. */
export function oidcStatus(ctx: AppContext, user: User | null): AppConfig['oidc'] {
  const oidc = ctx.config.oidc;
  if (!oidc) return null;
  const identity = user ? ctx.auth.linkedIdentity(user.id, oidc.issuer) : undefined;
  return {
    name: oidc.name,
    linked: user && identity ? { account: identity.email ?? identity.username, canUnlink: mayUnlink(ctx, user.id) } : null,
  };
}

/** The query string of a request URL, as the provider sent it. */
const searchOf = (url: string) => {
  const index = url.indexOf('?');
  return index < 0 ? '' : url.slice(index);
};

const linkSchema = z.object({ returnTo: z.string().max(1000).optional() });

/**
 * Browser routes: they answer with redirects, never JSON (except linking and unlinking), and refuse access tokens like
 * every other /api/auth route. The callback is a plain GET from the provider, so it needs no CSRF header; the
 * pending login of its `state`, bound to this browser's cookie, protects it instead.
 */
export async function oidcRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const client = ctx.oidc;
  const oidc = ctx.config.oidc;
  if (!client || !oidc) return;
  const cookieOptions = { path: OIDC_COOKIE_PATH, httpOnly: true, sameSite: 'lax' as const, secure: ctx.config.cookieSecure };
  const backToLogin = (reply: FastifyReply, code: OidcErrorCode) => reply.redirect(`/login?error=${code}`, 302);
  const startLimit = {
    config: { rateLimit: { max: 30, timeWindow: '1 minute', keyGenerator: (request: FastifyRequest) => networkOf(request.ip) } },
  };

  /** A pending login for this browser; kept across sign-ins started in several tabs, so each can still come back. */
  const begin = async (request: FastifyRequest, reply: FastifyReply, returnTo: string, linkUserId: string | null) => {
    const current = request.cookies[OIDC_COOKIE];
    const browser = current && BROWSER_ID.test(current) ? current : randomBytes(32).toString('base64url');
    try {
      const url = await client.start(browser, returnTo, linkUserId);
      void reply.setCookie(OIDC_COOKIE, browser, { ...cookieOptions, maxAge: OIDC_LOGIN_TTL_MS / 1000 });
      return url;
    } catch (error) {
      const original = error instanceof OidcError ? error.original : error;
      request.log.warn({ oidc: describeOidcError(original) }, 'OIDC provider unavailable');
      return null;
    }
  };

  app.get('/api/auth/oidc/start', startLimit, async (request, reply) => {
    void reply.header('Cache-Control', 'no-store');
    const url = await begin(request, reply, safeReturnTo((request.query as Record<string, unknown>).returnTo), null);
    return url ? reply.redirect(url.href, 302) : backToLogin(reply, 'oidc_unavailable');
  });

  // Linking starts from the signed-in app (session and CSRF header), never from a link someone else could send.
  app.post('/api/auth/oidc/link', startLimit, async (request, reply) => {
    const user = requireUser(request);
    const { returnTo } = parse(linkSchema, request.body ?? {});
    const url = await begin(request, reply, safeReturnTo(returnTo), user.id);
    if (!url) throw new HttpError(503, 'oidc_unavailable', `${oidc.name} ist gerade nicht erreichbar`);
    return reply.header('Cache-Control', 'no-store').send({ url: url.href });
  });

  // Unlinking may not lock the account out: it has to keep a way in, which can only be its password.
  app.delete('/api/auth/oidc/link', async (request, reply) => {
    const user = requireUser(request);
    if (!ctx.auth.hasIdentity(user.id, oidc.issuer)) {
      throw new HttpError(404, 'not_linked', `Das Konto ist nicht mit ${oidc.name} verknüpft`);
    }
    if (!mayUnlink(ctx, user.id)) {
      const reason = ctx.config.passwordLogin ? 'Das Konto hat kein Passwort.' : 'Die Anmeldung mit Passwort ist abgeschaltet.';
      throw new HttpError(409, 'last_way_in', `Ohne die Verknüpfung könntest du dich nicht mehr anmelden: ${reason}`);
    }
    ctx.auth.unlinkIdentity(user.id, oidc.issuer);
    request.log.info({ userId: user.id }, 'OIDC link removed');
    return reply.status(204).send();
  });

  // The URL carries the code and state: logUrl keeps the query out of the request log.
  app.get(OIDC_CALLBACK_PATH, { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    void reply.header('Cache-Control', 'no-store');
    const query = request.query as Record<string, unknown>;
    const login = client.take(typeof query.state === 'string' ? query.state : undefined, request.cookies[OIDC_COOKIE]);
    void reply.clearCookie(OIDC_COOKIE, cookieOptions);
    if (!login) return backToLogin(reply, 'oidc_expired');
    // A link belongs to the account that asked for it: if this browser was signed out, or signed in to another
    // account, in the meantime, it links nothing.
    if (login.linkUserId && request.user?.id !== login.linkUserId) return backToLogin(reply, 'oidc_expired');
    if (query.error !== undefined) {
      const error = typeof query.error === 'string' ? query.error.slice(0, 64) : 'invalid';
      request.log.info({ oidc: { error } }, 'OIDC provider refused the sign-in');
      return backToLogin(reply, error === 'access_denied' ? 'oidc_denied' : 'oidc_failed');
    }

    let identity: OidcIdentity;
    try {
      identity = await client.finish(login, searchOf(request.url));
    } catch (error) {
      const failure = error instanceof OidcError ? error : new OidcError('failed', error);
      request.log.warn({ oidc: describeOidcError(failure.original) }, 'OIDC sign-in failed');
      return backToLogin(reply, failure.reason === 'unavailable' ? 'oidc_unavailable' : 'oidc_failed');
    }

    if (login.linkUserId) {
      try {
        linkTo(ctx, oidc, login.linkUserId, identity);
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        request.log.info({ oidc: { refused: error.code } }, 'OIDC link refused');
        return backToLogin(reply, error.code);
      }
      request.log.info({ userId: login.linkUserId }, 'linked through OIDC');
      // The marker lets the page say which provider account was linked (whoever was signed in there).
      return reply.redirect(withLinkedMarker(login.returnTo), 302);
    }

    let account: { user: User; outcome: Outcome };
    try {
      account = accountFor(ctx, oidc, identity);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      request.log.info({ oidc: { refused: error.code } }, 'OIDC sign-in refused');
      return backToLogin(reply, error.code);
    }

    // A fresh session; one this browser still had (maybe of another account) ends here.
    const previous = request.cookies[SESSION_COOKIE];
    if (previous) ctx.auth.deleteSession(previous);
    const session = ctx.auth.createSession(account.user.id);
    setSessionCookie(ctx, reply, session.token, session.expiresAt);
    request.log.info({ userId: account.user.id, account: account.outcome }, 'signed in through OIDC');
    return reply.redirect(login.returnTo, 302);
  });
}
