import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TripDetail } from '@itinera/shared';
import { migrate, openDatabase } from '../src/db/database';
import { migrations } from '../src/db/migrations';
import { sanitizeFilename } from '../src/routes/extras';
import { Client, createTestApp, multipart, type TestApp } from './helpers';

describe('reservations, expenses and attachments', () => {
  let t: TestApp;
  let client: Client;
  let trip: TripDetail;
  beforeEach(async () => {
    t = await createTestApp({ MAX_UPLOAD_MB: '1' });
    client = await new Client(t.app).register();
    trip = await client.createTrip();
  });
  afterEach(() => t.close());

  it('creates a lodging reservation with a looked-up place and edits it', async () => {
    const created = await client.post(`/api/trips/${trip.id}/reservations`, {
      type: 'lodging',
      title: 'Hotel Baixa',
      placeId: 'mock_hotel_baixa',
      startAt: '2026-05-01T15:00',
      endAt: '2026-05-03T11:00',
      cost: 320,
      details: { guests: '2' },
    });
    expect(created.statusCode).toBe(201);
    const { id } = created.json();
    const reservation = created.json().trip.reservations[0];
    expect(reservation).toMatchObject({ id, type: 'lodging', cost: 320, details: { guests: '2' } });
    expect(reservation.place.name).toBe('Hotel Baixa Lisboa');

    const edited = await client.patch(`/api/trips/${trip.id}/reservations/${id}`, { placeId: null, confirmationCode: 'ABC123' });
    expect(edited.json().trip.reservations[0]).toMatchObject({ place: null, confirmationCode: 'ABC123', title: 'Hotel Baixa' });
  });

  it('rejects reservations that end before they start', async () => {
    const response = await client.post(`/api/trips/${trip.id}/reservations`, {
      type: 'flight',
      startAt: '2026-05-01T15:00',
      endAt: '2026-05-01T09:00',
    });
    expect(response.statusCode).toBe(400);
  });

  it('records expenses and refuses links to items of other trips', async () => {
    const created = await client.post(`/api/trips/${trip.id}/expenses`, { title: 'Tram 28', amount: 3.1, category: 'transport' });
    expect(created.statusCode).toBe(201);
    expect(created.json().trip.expenses[0]).toMatchObject({ title: 'Tram 28', amount: 3.1 });

    const other = await client.createTrip({ startDate: '2026-07-01', endDate: '2026-07-01' });
    const day = other.sections.find((s) => s.type === 'day')!;
    const { id: foreignItem } = (
      await client.post(`/api/trips/${other.id}/sections/${day.id}/items`, { type: 'place', placeId: 'mock_castelo' })
    ).json();
    const linked = await client.post(`/api/trips/${trip.id}/expenses`, {
      title: 'Eintritt',
      amount: 15,
      category: 'sightseeing',
      itemId: foreignItem,
    });
    expect(linked.statusCode).toBe(400);
    expect((await client.post(`/api/trips/${trip.id}/expenses`, { title: 'X', amount: -1, category: 'food' })).statusCode).toBe(
      400,
    );
  });

  it('keeps how an expense is shared and refuses a share above the amount', async () => {
    const url = `/api/trips/${trip.id}/expenses`;
    const created = await client.post(url, { title: 'Dinner', amount: 90, category: 'food', split: { people: 3 } });
    expect(created.statusCode).toBe(201);
    const { id } = created.json();
    expect(created.json().trip.expenses[0]).toMatchObject({ amount: 90, split: { people: 3 } });

    const share = await client.patch(`${url}/${id}`, { split: { share: 40 } });
    expect(share.json().trip.expenses[0].split).toEqual({ share: 40 });
    // Lowering the amount below the own part, or a part above the amount, is refused …
    expect((await client.patch(`${url}/${id}`, { amount: 30 })).statusCode).toBe(400);
    expect((await client.patch(`${url}/${id}`, { split: { share: 91 } })).statusCode).toBe(400);
    // … as are a single person and both kinds at once.
    expect((await client.patch(`${url}/${id}`, { split: { people: 1 } })).statusCode).toBe(400);
    expect((await client.patch(`${url}/${id}`, { split: { people: 2, share: 10 } })).statusCode).toBe(400);

    const alone = await client.patch(`${url}/${id}`, { split: null });
    expect(alone.json().trip.expenses[0]).toMatchObject({ amount: 90, split: null });
  });

  it('shares a reservation cost and drops the split with the cost', async () => {
    const url = `/api/trips/${trip.id}/reservations`;
    expect((await client.post(url, { type: 'activity', costSplit: { people: 2 } })).statusCode).toBe(400);
    const created = await client.post(url, { type: 'lodging', cost: 320, costSplit: { people: 2 } });
    const { id } = created.json();
    expect(created.json().trip.reservations[0]).toMatchObject({ cost: 320, costSplit: { people: 2 } });
    expect((await client.patch(`${url}/${id}`, { costSplit: { share: 400 } })).statusCode).toBe(400);
    await client.patch(`${url}/${id}`, { costSplit: { share: 100 } });
    // A lower cost must still cover the own part.
    expect((await client.patch(`${url}/${id}`, { cost: 90 })).statusCode).toBe(400);
    expect((await client.patch(`${url}/${id}`, { cost: 100 })).json().trip.reservations[0]).toMatchObject({
      cost: 100,
      costSplit: { share: 100 },
    });

    const cleared = await client.patch(`${url}/${id}`, { cost: null });
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json().trip.reservations[0]).toMatchObject({ cost: null, costSplit: null });
  });

  it('stores uploads under random names and forces risky types to download', async () => {
    const upload = multipart('file', '../../boarding<pass>.html', 'text/html', '<script>alert(1)</script>');
    const created = await client.request({ method: 'POST', url: `/api/trips/${trip.id}/attachments`, ...upload });
    expect(created.statusCode).toBe(201);
    const attachment = created.json().trip.attachments[0];
    expect(attachment.filename).toBe('boarding<pass>.html');
    expect(attachment.size).toBe(25);
    expect(fs.readdirSync(path.join(t.dataDir, 'uploads'))).toHaveLength(1);

    const download = await client.get(`/api/trips/${trip.id}/attachments/${attachment.id}`);
    expect(download.statusCode).toBe(200);
    expect(download.headers['content-type']).toBe('application/octet-stream');
    expect(download.headers['content-disposition']).toMatch(/^attachment;/);
    expect(download.headers['x-content-type-options']).toBe('nosniff');
    expect(download.body).toBe('<script>alert(1)</script>');

    expect((await client.delete(`/api/trips/${trip.id}/attachments/${attachment.id}`)).statusCode).toBe(200);
    expect(fs.readdirSync(path.join(t.dataDir, 'uploads'))).toHaveLength(0);
  });

  it('shows PDFs inline', async () => {
    const upload = multipart('file', 'ticket.pdf', 'application/pdf', '%PDF-1.4 test');
    const { id } = (await client.request({ method: 'POST', url: `/api/trips/${trip.id}/attachments`, ...upload })).json();
    const download = await client.get(`/api/trips/${trip.id}/attachments/${id}`);
    expect(download.headers['content-type']).toBe('application/pdf');
    expect(download.headers['content-disposition']).toMatch(/^inline;/);
  });

  it('refuses files above the size limit and leaves nothing behind', async () => {
    const upload = multipart('file', 'big.bin', 'application/octet-stream', Buffer.alloc(1024 * 1024 + 10));
    const response = await client.request({ method: 'POST', url: `/api/trips/${trip.id}/attachments`, ...upload });
    expect(response.statusCode).toBe(413);
    expect(fs.readdirSync(path.join(t.dataDir, 'uploads'))).toHaveLength(0);
  });

  it('removes attachment files with the trip', async () => {
    const upload = multipart('file', 'a.txt', 'text/plain', 'hallo');
    await client.request({ method: 'POST', url: `/api/trips/${trip.id}/attachments`, ...upload });
    await client.delete(`/api/trips/${trip.id}`);
    expect(fs.readdirSync(path.join(t.dataDir, 'uploads'))).toHaveLength(0);
  });

  it('sanitises filenames', () => {
    expect(sanitizeFilename('C:\\Users\\x\\pass.pdf')).toBe('pass.pdf');
    expect(sanitizeFilename('a\u0000b"c.txt')).toBe('abc.txt');
    expect(sanitizeFilename('')).toBe('datei');
  });
});

describe('migration 17 (shared costs)', () => {
  it('leaves existing costs unshared and refuses splits that do not fit', () => {
    const db = openDatabase(':memory:');
    migrate(
      db,
      migrations.filter((m) => m.id <= 16),
    );
    db.exec(`INSERT INTO users (id, email, name, password_hash, created_at) VALUES ('u', 'a@b.c', 'A', 'x', 'now')`);
    db.exec(`INSERT INTO trips (id, owner_id, title, destination_name, destination_lat, destination_lng, start_date, end_date, created_at, updated_at)
             VALUES ('t', 'u', 'T', 'X', 0, 0, '2026-01-01', '2026-01-01', 'now', 'now')`);
    db.exec(
      `INSERT INTO expenses (id, trip_id, title, amount, category, created_at) VALUES ('e', 't', 'Essen', 90, 'food', 'now')`,
    );
    db.exec(`INSERT INTO reservations (id, trip_id, type, cost, created_at) VALUES ('r', 't', 'lodging', NULL, 'now')`);
    expect(
      migrate(
        db,
        migrations.filter((m) => m.id <= 17),
      ),
    ).toEqual([17]);
    expect(db.prepare('SELECT split_people, split_share FROM expenses').get()).toEqual({ split_people: null, split_share: null });

    db.exec(`UPDATE expenses SET split_people = 3 WHERE id = 'e'`);
    db.exec(`UPDATE expenses SET split_people = NULL, split_share = 90 WHERE id = 'e'`);
    expect(() => db.exec(`UPDATE expenses SET split_share = 91 WHERE id = 'e'`)).toThrow(/CHECK/);
    expect(() => db.exec(`UPDATE expenses SET split_people = 2 WHERE id = 'e'`)).toThrow(/CHECK/);
    expect(() => db.exec(`UPDATE expenses SET split_share = NULL, split_people = 1 WHERE id = 'e'`)).toThrow(/CHECK/);
    // A reservation without a cost has nothing to share.
    expect(() => db.exec(`UPDATE reservations SET cost_split_people = 2 WHERE id = 'r'`)).toThrow(/CHECK/);
    expect(() => db.exec(`UPDATE reservations SET cost_split_share = 0 WHERE id = 'r'`)).toThrow(/CHECK/);
    db.exec(`UPDATE reservations SET cost = 100, cost_split_share = 40 WHERE id = 'r'`);
    expect(() => db.exec(`UPDATE reservations SET cost = 30 WHERE id = 'r'`)).toThrow(/CHECK/);
    db.close();
  });
});
