import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TripDetail } from '@itinera/shared';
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
