import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client, createTestApp, type TestApp } from './helpers';

describe('authentication', () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await createTestApp();
  });
  afterEach(() => t.close());

  it('reports health without a session', async () => {
    const response = await t.app.inject({ method: 'GET', url: '/api/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
  });

  it('lets the first user register and then closes registration', async () => {
    const first = new Client(t.app);
    const config = await first.get('/api/config');
    expect(config.json()).toMatchObject({ registrationOpen: true, mapsApiKey: null });

    await first.register();
    const me = await first.get('/api/auth/me');
    expect(me.statusCode).toBe(200);
    expect(me.json().user.email).toBe('reisende@example.com');

    const second = new Client(t.app);
    const blocked = await second.post('/api/auth/register', { email: 'b@example.com', name: 'B', password: 'passwort123' });
    expect(blocked.statusCode).toBe(403);
    expect((await second.get('/api/config')).json().registrationOpen).toBe(false);
  });

  it('sets an httpOnly, SameSite=Lax session cookie', async () => {
    const response = await t.app.inject({
      method: 'POST',
      url: '/api/auth/register',
      headers: { 'x-requested-with': 'itinera' },
      payload: { email: 'a@example.com', name: 'A', password: 'passwort123' },
    });
    const cookie = response.cookies.find((c) => c.name === 'itinera_session');
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe('Lax');
  });

  it('rejects wrong passwords and unknown accounts alike', async () => {
    await new Client(t.app).register('a@example.com', 'richtiges-passwort');
    const client = new Client(t.app);
    const wrong = await client.post('/api/auth/login', { email: 'a@example.com', password: 'falsch-falsch' });
    const unknown = await client.post('/api/auth/login', { email: 'x@example.com', password: 'falsch-falsch' });
    expect(wrong.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(wrong.json().message).toBe(unknown.json().message);

    const ok = await client.post('/api/auth/login', { email: 'A@Example.com', password: 'richtiges-passwort' });
    expect(ok.statusCode).toBe(200);
    expect((await client.get('/api/auth/me')).statusCode).toBe(200);
  });

  it('ends the session on logout', async () => {
    const client = await new Client(t.app).register();
    expect((await client.post('/api/auth/logout')).statusCode).toBe(204);
    expect((await client.get('/api/auth/me')).statusCode).toBe(401);
  });

  it('refuses state-changing requests without the CSRF header', async () => {
    const client = await new Client(t.app).register();
    const response = await client.request({
      method: 'POST',
      url: '/api/trips',
      csrf: false,
      payload: { destinationPlaceId: 'mock_lisbon_city', startDate: '2026-05-01', endDate: '2026-05-02' },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json().error).toBe('csrf');
  });

  it('validates registration input', async () => {
    const response = await new Client(t.app).post('/api/auth/register', { email: 'kein-mail', name: '', password: 'kurz' });
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toBe('validation');
  });

  it('rate-limits login attempts', async () => {
    const client = new Client(t.app);
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      statuses.push((await client.post('/api/auth/login', { email: 'x@example.com', password: 'x' })).statusCode);
    }
    expect(statuses).toContain(429);
  });

  it('treats an empty JSON body as no body, but still rejects prototype poisoning', async () => {
    const client = await new Client(t.app).register();
    const empty = await client.request({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { 'content-type': 'application/json' },
    });
    expect(empty.statusCode).toBe(204);
    const poisoned = await client.request({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: '{"__proto__":{"x":1},"email":"a@b.cd","password":"x"}',
    });
    expect(poisoned.statusCode).toBe(400);
  });

  it('answers unknown API paths with JSON 404', async () => {
    const response = await t.app.inject({ method: 'GET', url: '/api/does-not-exist' });
    expect(response.statusCode).toBe(404);
    expect(response.json().error).toBe('not_found');
  });
});
