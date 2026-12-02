import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance, InjectOptions } from 'fastify';
import type { TripDetail, TripMutationResult } from '@itinera/shared';
import { buildApp, CSRF_HEADER, CSRF_VALUE, type BuildOptions } from '../src/app';
import { loadConfig } from '../src/config';
import { openDatabase, type Db } from '../src/db/database';
import type { PlacesProvider } from '../src/places/provider';
import type { PhotoLibrary } from '../src/photos/immich';

export interface TestApp {
  app: FastifyInstance;
  db: Db;
  dataDir: string;
  close: () => Promise<void>;
}

/** Stands in for Google's image host: the "image" is the URL it was downloaded from. */
export const fakeImageFetch = async (url: string) => ({ bytes: Buffer.from(url), contentType: 'image/jpeg' });

/** Defaults to the offline fixtures; pass PLACES_PROVIDER or a provider to test something else. */
export async function createTestApp(
  env: Record<string, string> = {},
  provider?: PlacesProvider,
  photos?: PhotoLibrary,
  options: Pick<BuildOptions, 'oidcFetch' | 'logStream' | 'weather' | 'imageFetch'> = {},
): Promise<TestApp> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'itinera-test-'));
  const config = loadConfig({ NODE_ENV: 'test', DATA_DIR: dataDir, PLACES_PROVIDER: 'mock', ...env });
  const db = openDatabase(':memory:');
  const app = await buildApp(config, { db, provider, photos, imageFetch: fakeImageFetch, ...options });
  return {
    app,
    db,
    dataDir,
    close: async () => {
      await app.close();
      db.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

/** A logged-in browser: keeps the session cookie and sends the CSRF header like the web client. */
export class Client {
  private cookie: string | null = null;

  constructor(private readonly app: FastifyInstance) {}

  async request(options: InjectOptions & { csrf?: boolean }) {
    const { csrf = true, ...rest } = options;
    const response = await this.app.inject({
      ...rest,
      headers: {
        ...(csrf ? { [CSRF_HEADER]: CSRF_VALUE } : {}),
        ...(this.cookie ? { cookie: this.cookie } : {}),
        ...rest.headers,
      },
    });
    const setCookie = response.cookies.find((c) => c.name === 'itinera_session');
    if (setCookie) this.cookie = setCookie.value ? `itinera_session=${setCookie.value}` : null;
    return response;
  }

  get = (url: string) => this.request({ method: 'GET', url });
  post = (url: string, payload?: unknown) => this.request({ method: 'POST', url, payload: payload as object });
  patch = (url: string, payload: unknown) => this.request({ method: 'PATCH', url, payload: payload as object });
  put = (url: string, payload: unknown) => this.request({ method: 'PUT', url, payload: payload as object });
  delete = (url: string) => this.request({ method: 'DELETE', url });

  async register(email = 'reisende@example.com', password = 'geheim-genug') {
    const response = await this.post('/api/auth/register', { email, name: 'Reisende', password });
    if (response.statusCode !== 201) throw new Error(`register failed: ${response.body}`);
    return this;
  }

  async createTrip(overrides: Record<string, unknown> = {}): Promise<TripDetail> {
    const response = await this.post('/api/trips', {
      destinationPlaceId: 'mock_lisbon_city',
      startDate: '2026-05-01',
      endDate: '2026-05-03',
      ...overrides,
    });
    if (response.statusCode !== 201) throw new Error(`createTrip failed: ${response.body}`);
    return (response.json() as TripMutationResult).trip;
  }
}

export const multipart = (field: string, filename: string, contentType: string, content: Buffer | string) => {
  const boundary = '----itinera-test-boundary';
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`,
    ),
    Buffer.isBuffer(content) ? content : Buffer.from(content),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { payload: body, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
};
