import { randomBytes, randomUUID } from 'node:crypto';
import {
  API_TOKEN_PREFIX,
  MAX_API_TOKENS,
  type ApiToken,
  type CreateApiTokenInput,
  type CreatedApiToken,
  type User,
} from '@itinera/shared';
import type { Db } from '../db/database';
import { StoreError } from '../trips/errors';
import { hashToken } from './store';

/** A token in use writes its last use at most this often, not on every request. */
const LAST_USED_RESOLUTION_MS = 60_000;

interface ApiTokenRow {
  id: string;
  user_id: string;
  name: string;
  created_at: string;
  last_used_at: string | null;
  read_only: number;
}

const isReadOnly = (row: Pick<ApiTokenRow, 'read_only'>) => row.read_only === 1;

const toApiToken = (row: ApiTokenRow): ApiToken => ({
  id: row.id,
  name: row.name,
  createdAt: row.created_at,
  lastUsedAt: row.last_used_at,
  readOnly: isReadOnly(row),
});

/** Who a Bearer token acts for, and whether it may only read. */
export interface ResolvedApiToken {
  user: User;
  readOnly: boolean;
}

/** Personal access tokens (Bearer) for the MCP endpoint and the API routes in TOKEN_ROUTES; read-only ones only read. */
export class ApiTokenStore {
  constructor(private readonly db: Db) {}

  /** Newest first. */
  list(userId: string): ApiToken[] {
    return (
      this.db
        .prepare('SELECT * FROM api_tokens WHERE user_id = ? ORDER BY created_at DESC, rowid DESC')
        .all(userId) as ApiTokenRow[]
    ).map(toApiToken);
  }

  /** Returns the secret once; only its hash is stored, like session cookies. */
  create(userId: string, { name, readOnly = false }: CreateApiTokenInput): CreatedApiToken {
    const token = `${API_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
    return this.db.transaction(() => {
      const count = (this.db.prepare('SELECT COUNT(*) AS n FROM api_tokens WHERE user_id = ?').get(userId) as { n: number }).n;
      if (count >= MAX_API_TOKENS) {
        throw new StoreError('conflict', `Es gibt schon ${MAX_API_TOKENS} Zugriffstoken; widerrufe zuerst einen alten`);
      }
      const row: ApiTokenRow = {
        id: randomUUID(),
        user_id: userId,
        name,
        created_at: new Date().toISOString(),
        last_used_at: null,
        read_only: readOnly ? 1 : 0,
      };
      this.db
        .prepare('INSERT INTO api_tokens (id, user_id, name, token_hash, created_at, read_only) VALUES (?, ?, ?, ?, ?, ?)')
        .run(row.id, userId, name, hashToken(token), row.created_at, row.read_only);
      return { ...toApiToken(row), token };
    })();
  }

  delete(userId: string, id: string): boolean {
    return this.db.prepare('DELETE FROM api_tokens WHERE id = ? AND user_id = ?').run(id, userId).changes > 0;
  }

  /** The user a Bearer token belongs to and its scope; undefined for unknown and revoked tokens. */
  resolve(token: string): ResolvedApiToken | undefined {
    const row = this.db
      .prepare(
        `SELECT t.id AS token_id, t.last_used_at, t.read_only, u.id, u.email, u.name
         FROM api_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ?`,
      )
      .get(hashToken(token)) as (User & { token_id: string; last_used_at: string | null; read_only: number }) | undefined;
    if (!row) return undefined;
    const now = Date.now();
    if (!row.last_used_at || now - Date.parse(row.last_used_at) >= LAST_USED_RESOLUTION_MS) {
      this.db.prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ?').run(new Date(now).toISOString(), row.token_id);
    }
    return { user: { id: row.id, email: row.email, name: row.name }, readOnly: isReadOnly(row) };
  }
}
