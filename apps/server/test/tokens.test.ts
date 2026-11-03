import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_API_TOKENS, type ApiToken, type CreatedApiToken, type TripDetail, type TripMutationResult } from '@itinera/shared';
import type { HTTPMethods } from 'fastify';
import { CSRF_HEADER, CSRF_VALUE } from '../src/app';
import { TOKEN_ROUTES } from '../src/mcp/server';
import { migrate, openDatabase } from '../src/db/database';
import { migrations } from '../src/db/migrations';
import { Client, createTestApp, type TestApp } from './helpers';

/** Requests as an AI assistant sends them: the token, no cookie, no CSRF header. */
const withToken =
  (t: TestApp, token: string) => (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: object) =>
    t.app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}` } });

describe('personal access tokens', () => {
  let t: TestApp;
  let client: Client;

  beforeEach(async () => {
    t = await createTestApp({ ALLOW_REGISTRATION: 'true' });
    client = await new Client(t.app).register();
  });
  afterEach(() => {
    vi.useRealTimers();
    return t.close();
  });

  const create = async (name = 'Claude Code') => {
    const response = await client.post('/api/tokens', { name });
    expect(response.statusCode).toBe(201);
    return response.json() as CreatedApiToken;
  };

  it('shows the secret once, lists tokens without it and revokes them', async () => {
    const created = await create();
    expect(created.token).toMatch(/^itn_[A-Za-z0-9_-]{43}$/);
    expect(created).toMatchObject({ name: 'Claude Code', lastUsedAt: null });

    const list = await client.get('/api/tokens');
    expect(list.json()).toEqual([
      { id: created.id, name: 'Claude Code', createdAt: created.createdAt, lastUsedAt: null, readOnly: false },
    ]);
    expect(list.body).not.toContain(created.token);
    // Only the hash is stored.
    const row = t.db.prepare('SELECT * FROM api_tokens').get() as Record<string, unknown>;
    expect(JSON.stringify(row)).not.toContain(created.token);

    expect((await withToken(t, created.token)('GET', '/api/trips')).statusCode).toBe(200);
    expect((await client.delete(`/api/tokens/${created.id}`)).statusCode).toBe(204);
    expect((await client.delete(`/api/tokens/${created.id}`)).statusCode).toBe(404);
    expect((await client.get('/api/tokens')).json()).toEqual([]);

    const revoked = await withToken(t, created.token)('GET', '/api/trips');
    expect(revoked.statusCode).toBe(401);
    expect(revoked.headers['www-authenticate']).toBe('Bearer');
    expect(revoked.json()).toMatchObject({ error: 'invalid_token' });
  });

  it('validates names and caps the number of tokens', async () => {
    expect((await client.post('/api/tokens', { name: '  ' })).statusCode).toBe(400);
    expect((await client.post('/api/tokens', { name: 'x'.repeat(101) })).statusCode).toBe(400);
    for (let i = 0; i < MAX_API_TOKENS; i++) await create(`Gerät ${i}`);
    const full = await client.post('/api/tokens', { name: 'eins zu viel' });
    expect(full.statusCode).toBe(409);
    expect(full.json().message).toMatch(/20 Zugriffstoken/);
  });

  it('needs a browser session: a token can neither manage tokens nor use the auth routes', async () => {
    const { token, id } = await create();
    const call = withToken(t, token);
    for (const [method, url, payload] of [
      ['GET', '/api/tokens'],
      ['POST', '/api/tokens', { name: 'noch einer' }],
      ['DELETE', `/api/tokens/${id}`],
      ['GET', '/api/auth/me'],
      ['POST', '/api/auth/logout'],
      ['GET', '/%61pi/tokens'],
    ] as const) {
      const response = await call(method, url, payload);
      expect(response.statusCode, `${method} ${url}`).toBe(403);
      expect(response.json()).toMatchObject({ error: 'session_required' });
    }
    expect((await client.get('/api/tokens')).json()).toHaveLength(1);
    // Without a session nothing works either.
    expect((await new Client(t.app).get('/api/tokens')).statusCode).toBe(401);
  });

  it('authenticates API calls without cookies and without the CSRF header', async () => {
    const { token } = await create();
    const call = withToken(t, token);
    const created = await call('POST', '/api/trips', {
      destinationPlaceId: 'mock_lisbon_city',
      startDate: '2026-05-01',
      endDate: '2026-05-02',
    });
    expect(created.statusCode).toBe(201);
    const trip = (created.json() as TripMutationResult).trip;
    expect((await call('PATCH', `/api/trips/${trip.id}`, { title: 'Lissabon mit Claude' })).statusCode).toBe(200);
    expect(((await client.get(`/api/trips/${trip.id}`)).json() as TripDetail).title).toBe('Lissabon mit Claude');

    // A token request ignores cookies entirely, even a valid session next to a broken token.
    const login = await t.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { [CSRF_HEADER]: CSRF_VALUE },
      payload: { email: 'reisende@example.com', password: 'geheim-genug' },
    });
    const session = `itinera_session=${login.cookies.find((c) => c.name === 'itinera_session')!.value}`;
    expect((await t.app.inject({ method: 'GET', url: '/api/trips', headers: { cookie: session } })).statusCode).toBe(200);
    const mixed = await t.app.inject({
      method: 'GET',
      url: '/api/trips',
      headers: { authorization: 'Bearer itn_falsch', cookie: session },
    });
    expect(mixed.statusCode).toBe(401);
    expect((await t.app.inject({ method: 'GET', url: '/api/trips', headers: { authorization: 'Bearer' } })).statusCode).toBe(401);
    // Other schemes are no token request: the cookie (and the CSRF rule) apply as before.
    const basic = await t.app.inject({
      method: 'POST',
      url: '/api/trips',
      headers: { authorization: 'Basic eDp5', cookie: session },
    });
    expect(basic.statusCode).toBe(403);
  });

  it("keeps users apart: one user's token cannot read or change another user's trip", async () => {
    const trip = await client.createTrip();
    const other = await new Client(t.app).register('gast@example.com');
    const { token } = (await other.post('/api/tokens', { name: 'Gast' })).json() as CreatedApiToken;
    const call = withToken(t, token);
    expect((await call('GET', '/api/trips')).json()).toEqual([]);
    expect((await call('GET', `/api/trips/${trip.id}`)).statusCode).toBe(404);
    expect((await call('PATCH', `/api/trips/${trip.id}`, { title: 'Gekapert' })).statusCode).toBe(404);
    expect((await call('PATCH', `/api/trips/${trip.id}/sections/${trip.sections[0]!.id}`, { title: 'x' })).statusCode).toBe(404);
    // Nor revoke the owner's tokens (that needs a session anyway, and then it is only the own list).
    const own = await create();
    expect((await other.delete(`/api/tokens/${own.id}`)).statusCode).toBe(404);
    expect(((await client.get(`/api/trips/${trip.id}`)).json() as TripDetail).title).toBe(trip.title);
  });

  it('reaches only the API routes the MCP tools use', async () => {
    const trip = await client.createTrip();
    const { token } = await create();
    const call = withToken(t, token);
    const refused = [
      ['POST', `/api/trips/${trip.id}/share`, {}],
      ['DELETE', `/api/trips/${trip.id}/share`],
      ['POST', `/api/trips/${trip.id}/calendar-feed`],
      ['DELETE', `/api/trips/${trip.id}/calendar-feed`],
      ['DELETE', `/api/trips/${trip.id}`],
      ['GET', `/api/trips/${trip.id}/export/json`],
      ['GET', `/api/trips/${trip.id}/export/ics`],
      ['POST', `/api/trips/${trip.id}/attachments`],
      ['GET', `/api/trips/${trip.id}/attachments/${trip.id}`],
      ['PUT', `/api/trips/${trip.id}/photos`, { albumId: null, assignments: [] }],
      ['GET', '/api/photos/albums'],
      ['PATCH', `/api/saved-places/${trip.id}`, { notes: 'x' }],
      ['GET', '/api/places/autocomplete?q=Lissabon'],
    ] as const;
    for (const [method, url, payload] of refused) {
      const response = await call(method, url, payload);
      expect(response.statusCode, `${method} ${url}`).toBe(403);
      expect(response.json()).toMatchObject({ error: 'session_required' });
    }
    const detail = (await client.get(`/api/trips/${trip.id}`)).json() as TripDetail;
    expect(detail).toMatchObject({ publicShare: null, calendarFeedActive: false });
    // The allowed ones work without a CSRF header.
    expect((await call('GET', `/api/trips/${trip.id}`)).statusCode).toBe(200);
    expect((await call('GET', '/api/saved-places')).statusCode).toBe(200);
  });

  it('ignores a token on routes that need no user, answering as to anyone', async () => {
    const { token } = await create();
    for (const header of [`Bearer ${token}`, 'Bearer itn_unbekannt']) {
      const get = (url: string) => t.app.inject({ method: 'GET', url, headers: { authorization: header } });
      expect((await get('/api/health')).statusCode).toBe(200);
      const config = await get('/api/config');
      expect(config.statusCode).toBe(200);
      // Anonymous, as without the header: no browser key, no photo library.
      expect(config.json()).toMatchObject({ mapsApiKey: null, photos: null });
      expect((await get(`/api/public/${'x'.repeat(43)}`)).json()).toMatchObject({ error: 'not_found' });
      expect((await get(`/api/calendar/${'x'.repeat(43)}.ics`)).statusCode).toBe(404);
    }
  });

  it('lists only routes that exist in the allow-list', async () => {
    for (const entry of TOKEN_ROUTES) {
      const [method, url] = entry.split(' ') as [HTTPMethods, string];
      expect(t.app.hasRoute({ method, url }), entry).toBe(true);
    }
  });

  it('records the last use at most once a minute', async () => {
    const { token, id } = await create();
    const lastUsed = async () => ((await client.get('/api/tokens')).json() as ApiToken[]).find((x) => x.id === id)!.lastUsedAt;
    vi.useFakeTimers({ now: new Date('2026-05-01T10:00:00Z'), toFake: ['Date'] });
    await withToken(t, token)('GET', '/api/trips');
    expect(await lastUsed()).toBe('2026-05-01T10:00:00.000Z');
    vi.setSystemTime(new Date('2026-05-01T10:00:59Z'));
    await withToken(t, token)('GET', '/api/trips');
    expect(await lastUsed()).toBe('2026-05-01T10:00:00.000Z');
    vi.setSystemTime(new Date('2026-05-01T10:01:00Z'));
    await withToken(t, token)('GET', '/api/trips');
    expect(await lastUsed()).toBe('2026-05-01T10:01:00.000Z');
  });
});

describe('read-only access tokens', () => {
  let t: TestApp;
  let client: Client;

  beforeEach(async () => {
    t = await createTestApp({ ALLOW_REGISTRATION: 'true' });
    client = await new Client(t.app).register();
  });
  afterEach(() => t.close());

  const create = async (readOnly: unknown) => client.post('/api/tokens', { name: 'Website', readOnly });

  it('are made on request and listed as such', async () => {
    const created = (await create(true)).json() as CreatedApiToken;
    expect(created).toMatchObject({ name: 'Website', readOnly: true });
    expect(((await create(false)).json() as CreatedApiToken).readOnly).toBe(false);
    expect(((await client.post('/api/tokens', { name: 'Ohne Angabe' })).json() as CreatedApiToken).readOnly).toBe(false);
    expect(((await client.get('/api/tokens')).json() as ApiToken[]).map((x) => [x.name, x.readOnly])).toEqual([
      ['Ohne Angabe', false],
      ['Website', false],
      ['Website', true],
    ]);
    expect((await create('ja')).statusCode).toBe(400);
  });

  it('read through the token routes but write through none of them', async () => {
    const trip = await client.createTrip();
    const { token } = (await create(true)).json() as CreatedApiToken;
    const call = withToken(t, token);
    expect((await call('GET', '/api/trips')).json()).toHaveLength(1);
    expect((await call('GET', `/api/trips/${trip.id}`)).statusCode).toBe(200);
    expect((await call('GET', '/api/saved-places')).statusCode).toBe(200);
    expect((await call('GET', '/api/visited-places?since=2026-01-01&until=2026-12-31')).statusCode).toBe(200);

    const writing = [...TOKEN_ROUTES].filter((entry) => !entry.startsWith('GET '));
    expect(writing.length).toBeGreaterThan(10);
    for (const entry of writing) {
      const [method, route] = entry.split(' ') as ['POST' | 'PATCH' | 'PUT' | 'DELETE', string];
      // Real ids, so the call would go through for a token that may write.
      const url = route.replace(':tripId', trip.id).replace(/:\w+/g, trip.sections[0]!.id);
      const response = await call(method, url, { title: 'Geändert' });
      expect(response.statusCode, entry).toBe(403);
      expect(response.json(), entry).toMatchObject({ error: 'read_only' });
    }
    // Still only one trip, unchanged.
    expect((await client.get('/api/trips')).json()).toHaveLength(1);
    const after = (await client.get(`/api/trips/${trip.id}`)).json() as TripDetail;
    expect(after.title).toBe(trip.title);
    expect(after.sections).toEqual(trip.sections);
    // A session cookie next to the token changes nothing: a token request ignores cookies.
    const login = await t.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { [CSRF_HEADER]: CSRF_VALUE },
      payload: { email: 'reisende@example.com', password: 'geheim-genug' },
    });
    const session = `itinera_session=${login.cookies.find((c) => c.name === 'itinera_session')!.value}`;
    const mixed = await t.app.inject({
      method: 'PATCH',
      url: `/api/trips/${trip.id}`,
      payload: { title: 'Gekapert' },
      headers: { authorization: `Bearer ${token}`, cookie: session, [CSRF_HEADER]: CSRF_VALUE },
    });
    expect(mixed.statusCode).toBe(403);
    expect(mixed.json()).toMatchObject({ error: 'read_only' });
    // Routes outside the list stay refused as for any token.
    expect((await call('GET', '/api/tokens')).json()).toMatchObject({ error: 'session_required' });
  });

  it('get only the reading MCP tools', async () => {
    const trip = await client.createTrip();
    let id = 1;
    const mcp = (token: string, method: string, params: object = {}) =>
      t.app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'application/json, text/event-stream',
          'content-type': 'application/json',
        },
        payload: { jsonrpc: '2.0', id: id++, method, params },
      });
    const tools = async (token: string) =>
      (await mcp(token, 'tools/list')).json().result.tools as { name: string; annotations: { readOnlyHint: boolean } }[];
    const readOnly = ((await create(true)).json() as CreatedApiToken).token;
    const full = ((await create(false)).json() as CreatedApiToken).token;

    const all = await tools(full);
    const reading = all.filter((tool) => tool.annotations.readOnlyHint).map((tool) => tool.name);
    expect(reading).toEqual(expect.arrayContaining(['list_trips', 'get_trip', 'search_places', 'get_day_route']));
    expect(all.length).toBeGreaterThan(reading.length);
    expect((await tools(readOnly)).map((tool) => tool.name)).toEqual(reading);

    const initialize = (token: string) =>
      mcp(token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    expect((await initialize(readOnly)).json().result.instructions).toMatch(/read-only: only the reading tools/);
    expect((await initialize(full)).json().result.instructions).not.toMatch(/read-only/);

    const callTool = async (name: string, args: object) =>
      (await mcp(readOnly, 'tools/call', { name, arguments: args })).json() as {
        result?: { isError?: boolean; content: { text: string }[] };
        error?: unknown;
      };
    const read = await callTool('get_trip', { tripId: trip.id });
    expect(read.result?.isError).toBeFalsy();
    expect(JSON.parse(read.result!.content[0]!.text)).toMatchObject({ trip: { title: trip.title } });
    const write = await callTool('update_trip', { tripId: trip.id, title: 'Gekapert' });
    expect(write.error ?? write.result?.isError).toBeTruthy();
    expect(((await client.get(`/api/trips/${trip.id}`)).json() as TripDetail).title).toBe(trip.title);
  });
});

describe('migration 21 (read-only access tokens)', () => {
  it('keeps the existing tokens able to write and allows only 0 and 1', () => {
    const db = openDatabase(':memory:');
    migrate(
      db,
      migrations.filter((m) => m.id < 21),
    );
    db.exec(`INSERT INTO users (id, email, name, password_hash, created_at) VALUES ('u', 'a@b.c', 'A', 'x', 'now')`);
    db.exec(`INSERT INTO api_tokens (id, user_id, name, token_hash, created_at) VALUES ('t', 'u', 'Claude', 'h', 'now')`);
    expect(
      migrate(
        db,
        migrations.filter((m) => m.id <= 21),
      ),
    ).toEqual([21]);
    expect(db.prepare('SELECT read_only FROM api_tokens').get()).toEqual({ read_only: 0 });
    db.exec(
      `INSERT INTO api_tokens (id, user_id, name, token_hash, created_at, read_only) VALUES ('t2', 'u', 'Web', 'h2', 'now', 1)`,
    );
    expect(() =>
      db.exec(
        `INSERT INTO api_tokens (id, user_id, name, token_hash, created_at, read_only) VALUES ('t3', 'u', 'X', 'h3', 'now', 2)`,
      ),
    ).toThrow(/CHECK/);
    db.close();
  });
});

describe('migration 11 (personal access tokens)', () => {
  it('adds the token table to an existing database, removed with its user', () => {
    const db = openDatabase(':memory:');
    migrate(
      db,
      migrations.filter((m) => m.id < 11),
    );
    db.exec(`INSERT INTO users (id, email, name, password_hash, created_at) VALUES ('u', 'a@b.c', 'A', 'x', 'now')`);
    expect(
      migrate(
        db,
        migrations.filter((m) => m.id <= 11),
      ),
    ).toEqual([11]);
    db.exec(`INSERT INTO api_tokens (id, user_id, name, token_hash, created_at) VALUES ('t', 'u', 'Claude', 'h', 'now')`);
    expect(() =>
      db.exec(`INSERT INTO api_tokens (id, user_id, name, token_hash, created_at) VALUES ('t2', 'u', 'Doppelt', 'h', 'now')`),
    ).toThrow(/UNIQUE/);
    db.exec(`DELETE FROM users WHERE id = 'u'`);
    expect(db.prepare('SELECT COUNT(*) AS n FROM api_tokens').get()).toEqual({ n: 0 });
    db.close();
  });
});
