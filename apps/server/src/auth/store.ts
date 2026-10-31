import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { User } from '@itinera/shared';
import type { Db } from '../db/database';

const DAY_MS = 86_400_000;

interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
}

const toUser = (row: UserRow): User => ({ id: row.id, email: row.email, name: row.name });

/** A person at an OIDC provider: issuer and subject identify them, e-mail and username are only shown. */
export interface IdentityRef {
  issuer: string;
  subject: string;
  email: string | null;
  username: string | null;
}
/** Secrets (session cookies, access tokens) are only stored as this hash. */
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export class AuthStore {
  constructor(
    private readonly db: Db,
    private readonly sessionDays: number,
  ) {}

  /** The account created first: the owner of the server and its photo library. */
  firstUserId(): string | undefined {
    const row = this.db.prepare('SELECT id FROM users ORDER BY created_at, rowid LIMIT 1').get() as { id: string } | undefined;
    return row?.id;
  }

  findUser(id: string): User | undefined {
    const row = this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
    return row ? toUser(row) : undefined;
  }

  countUsers(): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
  }

  createUser(email: string, name: string, passwordHash: string): User {
    const id = randomUUID();
    this.db
      .prepare('INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, email, name, passwordHash, new Date().toISOString());
    return { id, email, name };
  }

  findByEmail(email: string): (User & { passwordHash: string }) | undefined {
    const row = this.db.prepare('SELECT * FROM users WHERE email = ?').get(email) as UserRow | undefined;
    return row ? { ...toUser(row), passwordHash: row.password_hash } : undefined;
  }

  /** The account an OIDC identity is linked to. */
  findByIdentity(issuer: string, subject: string): User | undefined {
    const row = this.db
      .prepare('SELECT u.* FROM oidc_identities i JOIN users u ON u.id = i.user_id WHERE i.issuer = ? AND i.subject = ?')
      .get(issuer, subject) as UserRow | undefined;
    return row ? toUser(row) : undefined;
  }

  /** Whether the account is linked to an identity of this provider already (one per provider). */
  hasIdentity(userId: string, issuer: string): boolean {
    return !!this.linkedIdentity(userId, issuer);
  }

  /** What the provider called the person linked to this account, as of their last sign-in there. */
  linkedIdentity(userId: string, issuer: string): { email: string | null; username: string | null } | undefined {
    return this.db.prepare('SELECT email, username FROM oidc_identities WHERE user_id = ? AND issuer = ?').get(userId, issuer) as
      { email: string | null; username: string | null } | undefined;
  }

  linkIdentity(userId: string, identity: IdentityRef): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO oidc_identities (issuer, subject, user_id, email, username, created_at, last_login_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(identity.issuer, identity.subject, userId, identity.email, identity.username, now, now);
  }

  /** Notes a sign-in, with the names the provider uses now. */
  touchIdentity(identity: IdentityRef): void {
    this.db
      .prepare('UPDATE oidc_identities SET last_login_at = ?, email = ?, username = ? WHERE issuer = ? AND subject = ?')
      .run(new Date().toISOString(), identity.email, identity.username, identity.issuer, identity.subject);
  }

  unlinkIdentity(userId: string, issuer: string): boolean {
    return this.db.prepare('DELETE FROM oidc_identities WHERE user_id = ? AND issuer = ?').run(userId, issuer).changes > 0;
  }

  passwordHashOf(userId: string): string | undefined {
    const row = this.db.prepare('SELECT password_hash FROM users WHERE id = ?').get(userId) as
      { password_hash: string } | undefined;
    return row?.password_hash;
  }

  /** Returns the raw token for the cookie; only its hash is stored, so a leaked database holds no usable sessions. */
  createSession(userId: string): { token: string; expiresAt: Date } {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + this.sessionDays * DAY_MS);
    this.db
      .prepare('INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
      .run(hashToken(token), userId, expiresAt.toISOString(), new Date().toISOString());
    return { token, expiresAt };
  }

  /** Resolves a cookie token; renews sessions past half their lifetime (sliding expiry). */
  resolveSession(token: string): { user: User; renewedUntil: Date | null } | null {
    const id = hashToken(token);
    const row = this.db
      .prepare(
        `SELECT s.expires_at, u.id, u.email, u.name, u.password_hash
         FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`,
      )
      .get(id) as (UserRow & { expires_at: string }) | undefined;
    if (!row) return null;
    const expires = Date.parse(row.expires_at);
    if (expires <= Date.now()) {
      this.db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
      return null;
    }
    let renewedUntil: Date | null = null;
    if (expires - Date.now() < (this.sessionDays * DAY_MS) / 2) {
      renewedUntil = new Date(Date.now() + this.sessionDays * DAY_MS);
      this.db.prepare('UPDATE sessions SET expires_at = ? WHERE id = ?').run(renewedUntil.toISOString(), id);
    }
    return { user: toUser(row), renewedUntil };
  }

  deleteSession(token: string): void {
    this.db.prepare('DELETE FROM sessions WHERE id = ?').run(hashToken(token));
  }

  pruneExpiredSessions(): number {
    return this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString()).changes;
  }
}
