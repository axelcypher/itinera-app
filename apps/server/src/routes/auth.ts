import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { loginSchema, registerSchema } from '@itinera/shared';
import { hashPassword, hasPassword, verifyPassword } from '../auth/password';
import { requireUser, type AppContext } from '../context';
import { HttpError, isUniqueViolation, parse } from '../http/errors';

export const SESSION_COOKIE = 'itinera_session';

// Verifying against a throwaway hash when the e-mail is unknown (or its account has no password) keeps
// response times equal, so the login form does not reveal which addresses have accounts.
let dummyHash: Promise<string> | null = null;
const getDummyHash = () => (dummyHash ??= hashPassword('itinera-timing-equaliser'));

export function setSessionCookie(ctx: AppContext, reply: FastifyReply, token: string, expiresAt: Date): void {
  void reply.setCookie(SESSION_COOKIE, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: ctx.config.cookieSecure,
    expires: expiresAt,
  });
}

const sameSecret = (a: string, b: string) => {
  const x = createHash('sha256').update(a).digest();
  const y = createHash('sha256').update(b).digest();
  return timingSafeEqual(x, y);
};

const emailTaken = () => new HttpError(409, 'email_taken', 'Für diese E-Mail gibt es bereits ein Konto');

export function registrationOpen(ctx: AppContext): boolean {
  return ctx.config.allowRegistration || ctx.auth.countUsers() === 0;
}

export async function authRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const strictLimit = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };
  // PASSWORD_LOGIN=false: only the OIDC provider signs people in (the config refuses it without one).
  const requirePasswordLogin = () => {
    if (!ctx.config.passwordLogin) {
      throw new HttpError(403, 'password_login_disabled', 'Anmeldung mit Passwort ist deaktiviert');
    }
  };

  app.post('/api/auth/register', strictLimit, async (request, reply) => {
    requirePasswordLogin();
    // The very first account can always be created, so a fresh install is usable without extra setup.
    if (!registrationOpen(ctx)) throw new HttpError(403, 'registration_closed', 'Registrierung ist deaktiviert');
    const input = parse(registerSchema, request.body);
    if (ctx.config.setupToken && !sameSecret(input.setupToken ?? '', ctx.config.setupToken)) {
      throw new HttpError(403, 'setup_token', 'Einrichtungscode fehlt oder ist falsch');
    }
    const passwordHash = await hashPassword(input.password);
    // Hashing yields the event loop, so the checks are repeated together with the insert: two parallel
    // sign-ups on a fresh install must not both become "the first account".
    const user = ctx.db.transaction(() => {
      if (!registrationOpen(ctx)) throw new HttpError(403, 'registration_closed', 'Registrierung ist deaktiviert');
      if (ctx.auth.findByEmail(input.email)) throw emailTaken();
      try {
        return ctx.auth.createUser(input.email, input.name, passwordHash);
      } catch (error) {
        if (isUniqueViolation(error)) throw emailTaken();
        throw error;
      }
    })();
    const session = ctx.auth.createSession(user.id);
    setSessionCookie(ctx, reply, session.token, session.expiresAt);
    return reply.status(201).send({ user });
  });

  app.post('/api/auth/login', strictLimit, async (request, reply) => {
    requirePasswordLogin();
    const input = parse(loginSchema, request.body);
    const found = ctx.auth.findByEmail(input.email);
    // Accounts created through OIDC have no password: the same answer as a wrong one.
    const account = found && hasPassword(found.passwordHash) ? found : undefined;
    const valid = await verifyPassword(input.password, account?.passwordHash ?? (await getDummyHash()));
    if (!account || !valid) throw new HttpError(401, 'invalid_credentials', 'E-Mail oder Passwort ist falsch');
    const session = ctx.auth.createSession(account.id);
    setSessionCookie(ctx, reply, session.token, session.expiresAt);
    return { user: { id: account.id, email: account.email, name: account.name } };
  });

  app.post('/api/auth/logout', async (request, reply) => {
    const token = request.cookies[SESSION_COOKIE];
    if (token) ctx.auth.deleteSession(token);
    void reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return reply.status(204).send();
  });

  app.get('/api/auth/me', async (request) => ({ user: requireUser(request) }));
}
