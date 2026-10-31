import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { registerSchema, type OidcErrorCode, type User } from '@itinera/shared';
import { describeOidcError, OIDC_LOGIN_TTL_MS, OidcError, type OidcIdentity } from '../auth/oidc';
import { NO_PASSWORD } from '../auth/password';
import { OIDC_CALLBACK_PATH, type OidcConfig } from '../config';
import type { AppContext } from '../context';
import { registrationOpen, SESSION_COOKIE, setSessionCookie } from './auth';

/** Ties a sign-in at the provider to the browser that started it; only sent to the OIDC routes. */
export const OIDC_COOKIE = 'itinera_oidc';
const OIDC_COOKIE_PATH = '/api/auth/oidc';
const BROWSER_ID = /^[A-Za-z0-9_-]{43}$/;

/**
 * Where to go after signing in: a path of this app only. One leading slash ("//host" is another site), no
 * backslashes (browsers read "/\host" as "//host") or control characters (they drop tabs and newlines, turning
 * "/\t/host" into "//host"), not the API.
 */
export function safeReturnTo(value: unknown): string {
  if (typeof value !== 'string' || value.length > 1000) return '/';
  if (!/^\/(?![/\\])/.test(value) || /[\\\p{Cc}]/u.test(value) || /^\/api(\/|$)/i.test(value)) return '/';
  const base = 'https://itinera.invalid';
  return new URL(value, base).origin === base ? value : '/';
}

class Refusal extends Error {
  constructor(readonly code: OidcErrorCode) {
    super(code);
  }
}

type Outcome = 'known' | 'linked' | 'created';

/**
 * The account for a verified identity. Known identities sign in to their account. A new one is linked to the
 * account with its e-mail address when the provider vouches for the address (or OIDC_TRUST_EMAIL says it may be
 * trusted anyway); otherwise it gets an account of its own, where registration is open. Synchronous, so the
 * checks and inserts cannot interleave with another sign-in.
 */
function accountFor(ctx: AppContext, oidc: OidcConfig, identity: OidcIdentity): { user: User; outcome: Outcome } {
  const allowed = oidc.allowedGroups;
  // On every sign-in, not only the first: leaving the group at the provider ends access here too.
  if (allowed && !identity.groups?.some((group) => allowed.includes(group))) throw new Refusal('oidc_group');
  return ctx.db.transaction((): { user: User; outcome: Outcome } => {
    const known = ctx.auth.findByIdentity(identity.issuer, identity.subject);
    if (known) {
      ctx.auth.touchIdentity(identity.issuer, identity.subject);
      return { user: known, outcome: 'known' };
    }
    const email = registerSchema.shape.email.safeParse(identity.email);
    if (!email.success) throw new Refusal('oidc_no_email');
    const existing = ctx.auth.findByEmail(email.data);
    if (existing) {
      // Unverified, the address proves nothing: anybody could have entered it at the provider.
      if (!identity.emailVerified && !oidc.trustEmail) throw new Refusal('oidc_email_unverified');
      ctx.auth.linkIdentity(existing.id, identity.issuer, identity.subject);
      return { user: { id: existing.id, email: existing.email, name: existing.name }, outcome: 'linked' };
    }
    // The same rules as the registration form: the first account always, more only with ALLOW_REGISTRATION.
    if (!registrationOpen(ctx)) throw new Refusal('oidc_registration_closed');
    const name = (identity.name ?? email.data.split('@')[0]!).slice(0, 100);
    const user = ctx.auth.createUser(email.data, name, NO_PASSWORD);
    ctx.auth.linkIdentity(user.id, identity.issuer, identity.subject);
    return { user, outcome: 'created' };
  })();
}

/** The query string of a request URL, as the provider sent it. */
const searchOf = (url: string) => {
  const index = url.indexOf('?');
  return index < 0 ? '' : url.slice(index);
};

/**
 * Browser routes: they answer with redirects, never JSON, and refuse access tokens like every other
 * /api/auth route. The callback is a plain GET from the provider, so it needs no CSRF header; the pending
 * login of its `state`, bound to this browser's cookie, protects it instead.
 */
export async function oidcRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const client = ctx.oidc;
  const oidc = ctx.config.oidc;
  if (!client || !oidc) return;
  const cookieOptions = { path: OIDC_COOKIE_PATH, httpOnly: true, sameSite: 'lax' as const, secure: ctx.config.cookieSecure };
  const backToLogin = (reply: FastifyReply, code: OidcErrorCode) => reply.redirect(`/login?error=${code}`, 302);

  app.get('/api/auth/oidc/start', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request, reply) => {
    void reply.header('Cache-Control', 'no-store');
    const returnTo = safeReturnTo((request.query as Record<string, unknown>).returnTo);
    // Kept across sign-ins started in several tabs, so each of them can still come back.
    const current = request.cookies[OIDC_COOKIE];
    const browser = current && BROWSER_ID.test(current) ? current : randomBytes(32).toString('base64url');
    let url: URL;
    try {
      url = await client.start(browser, returnTo);
    } catch (error) {
      const original = error instanceof OidcError ? error.original : error;
      request.log.warn({ oidc: describeOidcError(original) }, 'OIDC provider unavailable');
      return backToLogin(reply, 'oidc_unavailable');
    }
    void reply.setCookie(OIDC_COOKIE, browser, { ...cookieOptions, maxAge: OIDC_LOGIN_TTL_MS / 1000 });
    return reply.redirect(url.href, 302);
  });

  // The URL carries the code and state: logUrl keeps the query out of the request log.
  app.get(OIDC_CALLBACK_PATH, { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    void reply.header('Cache-Control', 'no-store');
    const query = request.query as Record<string, unknown>;
    const login = client.take(typeof query.state === 'string' ? query.state : undefined, request.cookies[OIDC_COOKIE]);
    void reply.clearCookie(OIDC_COOKIE, cookieOptions);
    if (!login) return backToLogin(reply, 'oidc_expired');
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
