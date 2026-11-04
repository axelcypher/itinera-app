import ICAL from 'ical.js';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  canonicalTimeZone,
  zonedToUtc,
  type CalendarFeedResult,
  type TripDetail,
  type TripMutationResult,
} from '@itinera/shared';
import { buildApp, logUrl } from '../src/app';
import { loadConfig } from '../src/config';
import { migrations } from '../src/db/migrations';
import { escapeText, foldLine, plusMinutes, tripToIcs } from '../src/export/ics';
import { escapeXml, tripToKml } from '../src/export/kml';
import { attachment, fileSlug } from '../src/routes/export';
import { timeZoneAt } from '../src/trips/timezone';
import { Client, createTestApp, type TestApp } from './helpers';

/** Unfolds an iCalendar body into logical lines. */
const unfold = (ics: string) => ics.replace(/\r\n /g, '').split('\r\n');

/** The events of an iCalendar body as parsed by ical.js, keyed by summary. */
function parseEvents(ics: string): Map<string, ICAL.Event> {
  const calendar = new ICAL.Component(ICAL.parse(ics));
  return new Map(calendar.getAllSubcomponents('vevent').map((c) => [new ICAL.Event(c).summary, new ICAL.Event(c)]));
}
const utc = (time: ICAL.Time) => time.toJSDate().toISOString();

const xml = new XMLParser({ ignoreAttributes: false, isArray: (name) => ['Folder', 'Placemark', 'Style'].includes(name) });

describe('iCalendar helpers', () => {
  it('escapes TEXT values and drops control characters', () => {
    expect(escapeText('a,b;c\\d\nzweite Zeile')).toBe('a\\,b\\;c\\\\d\\nzweite Zeile');
    expect(escapeText('Windows\r\nalt\rMac\u0007')).toBe('Windows\\nalt\\nMac');
  });

  it('folds long lines at 75 octets without splitting characters', () => {
    const line = `SUMMARY:${'ä'.repeat(60)}`;
    const folded = foldLine(line);
    const parts = folded.split('\r\n');
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(Buffer.byteLength(part)).toBeLessThanOrEqual(75);
    expect(folded.replace(/\r\n /g, '')).toBe(line);
  });

  it('adds minutes across midnight', () => {
    expect(plusMinutes('2026-05-01', '09:30', 60)).toEqual({ date: '2026-05-01', time: '10:30' });
    expect(plusMinutes('2026-05-01', '23:30', 60)).toEqual({ date: '2026-05-02', time: '00:30' });
  });

  it('turns local times into instants, across daylight saving changes', () => {
    expect(zonedToUtc('2026-05-01', '09:30', 'Europe/Lisbon').toISOString()).toBe('2026-05-01T08:30:00.000Z');
    expect(zonedToUtc('2026-01-15', '09:30', 'Europe/Lisbon').toISOString()).toBe('2026-01-15T09:30:00.000Z');
    expect(zonedToUtc('2026-07-01', '18:00', 'America/New_York').toISOString()).toBe('2026-07-01T22:00:00.000Z');
    expect(zonedToUtc('2026-07-01', '08:00', 'Asia/Kolkata').toISOString()).toBe('2026-07-01T02:30:00.000Z');
    // 02:30 does not exist on 29 March in Berlin: clocks jump to 03:00, the time moves on by an hour.
    expect(zonedToUtc('2026-03-29', '02:30', 'Europe/Berlin').toISOString()).toBe('2026-03-29T01:30:00.000Z');
    // 02:30 happens twice on 25 October: the first (summer time) is meant.
    expect(zonedToUtc('2026-10-25', '02:30', 'Europe/Berlin').toISOString()).toBe('2026-10-25T00:30:00.000Z');
  });

  it('finds the zone at a destination', () => {
    expect(timeZoneAt(38.72, -9.14)).toBe('Europe/Lisbon');
    expect(timeZoneAt(35.68, 139.69)).toBe('Asia/Tokyo');
    expect(timeZoneAt(Number.NaN, 0)).toBeNull();
  });

  it('knows zones only by their names, and stores the canonical spelling', () => {
    expect(canonicalTimeZone('europe/lisbon')).toBe('Europe/Lisbon');
    expect(canonicalTimeZone(' Asia/Tokyo ')).toBe('Asia/Tokyo');
    expect(canonicalTimeZone('UTC')).toBe('UTC');
    for (const bad of ['+01:00', '-0500', 'Mars/Olympus', '', null, 'Europe/Lisbon; DROP'])
      expect(canonicalTimeZone(bad)).toBeNull();
  });

  it('keeps calendar secrets out of the log', () => {
    expect(logUrl(`/api/calendar/${'t'.repeat(43)}.ics`)).toBe('/api/calendar/[redacted]');
    expect(logUrl(`/%61pi/%63alendar/${'t'.repeat(43)}.ics?x=1`)).toBe('/api/calendar/[redacted]');
    expect(logUrl('/api/places/autocomplete?q=Lissabon')).toBe('/api/places/autocomplete');
    expect(logUrl(`/api/public/${'t'.repeat(43)}/photos/abc?size=preview`)).toBe('/api/public/[redacted]');
    expect(logUrl(`/share/${'t'.repeat(43)}`)).toBe('/share/[redacted]');
    expect(logUrl('/api/trips/abc/share')).toBe('/api/trips/abc/share');
    expect(logUrl('/api/trips/abc/export/ics')).toBe('/api/trips/abc/export/ics');
  });

  it('names downloads after the trip, readable and as a plain slug', () => {
    expect(attachment('Süd-Tour: Lissabon/Porto (2026)', 'ics')).toBe(
      `attachment; filename="sued-tour-lissabon-porto-2026.ics"; filename*=UTF-8''S%C3%BCd-Tour-Lissabon-Porto%20%282026%29.ics`,
    );
    expect(attachment('"\u0007"', 'kml')).toBe(`attachment; filename="reise.kml"; filename*=UTF-8''reise.kml`);
  });

  it('makes file names from titles', () => {
    expect(fileSlug('Reise nach Lissabon')).toBe('reise-nach-lissabon');
    expect(fileSlug('Süd-Tirol: Größe & Spaß!')).toBe('sued-tirol-groesse-spass');
    expect(fileSlug('!!!')).toBe('reise');
  });

  it('escapes XML', () => {
    expect(escapeXml(`<a href="x">Tom & Jerry's</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;Tom &amp; Jerry&apos;s&lt;/a&gt;');
  });
});

describe('trip export', () => {
  let t: TestApp;
  let client: Client;
  let trip: TripDetail;
  const reload = async () => (trip = (await client.get(`/api/trips/${trip.id}`)).json() as TripDetail);

  beforeEach(async () => {
    t = await createTestApp();
    client = await new Client(t.app).register();
    trip = await client.createTrip({ startDate: '2026-05-01', endDate: '2026-05-02' });
    const [day1, day2] = trip.sections.filter((s) => s.type === 'day');
    const add = async (sectionId: string, body: Record<string, unknown>) =>
      (await client.post(`/api/trips/${trip.id}/sections/${sectionId}/items`, body)).json() as TripMutationResult;
    const { id: castelo } = await add(day1!.id, { type: 'place', placeId: 'mock_castelo' });
    await add(day1!.id, { type: 'place', placeId: 'mock_alfama' });
    await add(day2!.id, { type: 'place', placeId: 'mock_belem_tower' });
    await client.patch(`/api/trips/${trip.id}/items/${castelo}`, {
      startTime: '09:30',
      notes: 'Früh da sein, Tickets: online; günstiger\nZweite Zeile',
    });
    await add(day2!.id, { type: 'note', text: 'Ohne Uhrzeit' });
    const { id: dinner } = await add(day2!.id, { type: 'note', text: 'Abendessen in Alfama\nTisch für zwei, draußen' });
    await client.patch(`/api/trips/${trip.id}/items/${dinner}`, { startTime: '20:00', endTime: '22:00' });
    await client.post(`/api/trips/${trip.id}/reservations`, {
      type: 'flight',
      title: 'TAP',
      startAt: '2026-05-01T07:10',
      endAt: '2026-05-01T09:40',
      confirmationCode: 'ABC123',
      details: { flightNumber: 'TP 571', from: 'FRA', to: 'LIS', seat: '12A', startZone: 'Europe/Berlin' },
    });
    await client.post(`/api/trips/${trip.id}/reservations`, {
      type: 'lodging',
      title: 'Hotel <Baixa> & Co',
      placeId: 'mock_hotel_baixa',
      startAt: '2026-05-01T15:00',
      endAt: '2026-05-02T11:00',
      notes: 'Zimmercode 4711',
      details: { guests: '2' },
    });
    await reload();
  });
  afterEach(() => t.close());

  it('gives new trips the time zone of their destination', () => {
    expect(trip.timeZone).toBe('Europe/Lisbon');
    expect(trip.calendarFeedActive).toBe(false);
  });

  it('builds a calendar that a parser reads with the right instants', () => {
    const ics = tripToIcs(trip, { now: new Date('2026-04-01T12:00:00Z') });
    const events = parseEvents(ics);
    expect([...events.keys()].sort()).toEqual(
      [
        'Reise nach Lissabon',
        'Castelo de São Jorge',
        'Abendessen in Alfama',
        'Flug: TAP · TP 571 · FRA → LIS',
        'Unterkunft: Hotel <Baixa> & Co',
      ].sort(),
    );

    // The trip as an all-day span; DTEND is exclusive.
    const whole = events.get('Reise nach Lissabon')!;
    expect(whole.startDate.isDate).toBe(true);
    expect(whole.startDate.toString()).toBe('2026-05-01');
    expect(whole.endDate.toString()).toBe('2026-05-03');

    // 09:30 in Lisbon (summer time, UTC+1), one hour by default.
    const castelo = events.get('Castelo de São Jorge')!;
    expect(utc(castelo.startDate)).toBe('2026-05-01T08:30:00.000Z');
    expect(utc(castelo.endDate)).toBe('2026-05-01T09:30:00.000Z');
    expect(castelo.description).toBe('Früh da sein, Tickets: online; günstiger\nZweite Zeile\n\nReise: Reise nach Lissabon');
    expect(castelo.location).toBe('R. de Santa Cruz do Castelo, 1100-129 Lissabon');

    // A note's first line is its title; the description holds only the rest.
    const dinner = events.get('Abendessen in Alfama')!;
    expect(utc(dinner.startDate)).toBe('2026-05-02T19:00:00.000Z');
    expect(utc(dinner.endDate)).toBe('2026-05-02T21:00:00.000Z');
    expect(dinner.description).toBe('Tisch für zwei, draußen\n\nReise: Reise nach Lissabon');

    // Departure in Frankfurt's zone, arrival in Lisbon's: 07:10 CEST → 09:40 WEST is a 3 h 30 min flight.
    const flight = events.get('Flug: TAP · TP 571 · FRA → LIS')!;
    expect(utc(flight.startDate)).toBe('2026-05-01T05:10:00.000Z');
    expect(utc(flight.endDate)).toBe('2026-05-01T08:40:00.000Z');
    expect(flight.description).toBe('Buchungsnummer: ABC123\nSitzplatz: 12A\nReise: Reise nach Lissabon');

    // A stay as all-day days from check-in to check-out, not blocking the calendar.
    const hotel = events.get('Unterkunft: Hotel <Baixa> & Co')!;
    expect(hotel.startDate.toString()).toBe('2026-05-01');
    expect(hotel.endDate.toString()).toBe('2026-05-02');
    expect(hotel.description).toBe('Check-in 15:00 · Check-out 11:00\nGäste: 2\nZimmercode 4711\nReise: Reise nach Lissabon');
    expect(hotel.component.getFirstPropertyValue('transp')).toBe('TRANSPARENT');

    // Untimed items are not calendar events; lines end with CRLF and stay within 75 octets.
    expect(ics).not.toContain('Ohne Uhrzeit');
    expect(ics.endsWith('\r\n')).toBe(true);
    for (const raw of ics.split('\r\n')) expect(Buffer.byteLength(raw)).toBeLessThanOrEqual(75);
    expect(unfold(ics)).toContain('X-WR-TIMEZONE:Europe/Lisbon');
    expect(unfold(ics)).toContain('REFRESH-INTERVAL;VALUE=DURATION:PT1H');
  });

  it('uses the zone at each place, so a trip can cross zones', () => {
    // Move the first day's places to Madrid (one hour ahead of Lisbon); the note after them follows.
    const day = trip.sections.find((s) => s.type === 'day')!;
    const madrid = { lat: 40.4168, lng: -3.7038 };
    day.items = day.items.map((item) => (item.place ? { ...item, place: { ...item.place, ...madrid } } : item));
    day.items.push({
      ...day.items[0]!,
      id: crypto.randomUUID(),
      type: 'note',
      place: null,
      text: 'Tapas',
      startTime: '21:00',
      endTime: null,
    });
    const events = parseEvents(tripToIcs(trip));
    expect(utc(events.get('Castelo de São Jorge')!.startDate)).toBe('2026-05-01T07:30:00.000Z');
    expect(utc(events.get('Tapas')!.startDate)).toBe('2026-05-01T19:00:00.000Z');
    // The other day stays in Lisbon.
    expect(utc(events.get('Abendessen in Alfama')!.startDate)).toBe('2026-05-02T19:00:00.000Z');
  });

  it('weighs places by kind on the map: smaller transit pins, bigger highlights with a star', async () => {
    const [castelo, alfama] = trip.sections.find((s) => s.type === 'day')!.items;
    await client.patch(`/api/trips/${trip.id}/items/${castelo!.id}`, { placeKind: 'highlight' });
    await client.patch(`/api/trips/${trip.id}/items/${alfama!.id}`, { startTime: '12:00', endTime: '13:00' });
    await client.patch(`/api/trips/${trip.id}/items/${alfama!.id}`, { placeKind: 'transit' });
    const kml = tripToKml(await reload());
    expect(XMLValidator.validate(kml)).toBe(true);
    const doc = xml.parse(kml).kml.Document;
    const day1 = (doc.Folder as { Placemark: { name: string; description?: string; styleUrl: string }[] }[])[0]!;
    expect(day1.Placemark.map((p) => [p.name, p.styleUrl])).toEqual([
      ['1. ★ Castelo de São Jorge', '#day-0-highlight'],
      ['2. Alfama', '#day-0-transit'],
      // The day's line keeps the ordinary style, with its colour and width.
      ['Weg Tag 1 – Freitag, 1. Mai', '#day-0'],
    ]);
    expect(day1.Placemark[0]!.description).toMatch(/^Highlight<br\/>ab 09:30<br\/>/);
    // No stay at a transit station: its time alone, the kept end stays out.
    expect(day1.Placemark[1]!.description).toMatch(/^Transit-Station<br\/>12:00<br\/>/);
    const styles = doc.Style as { '@_id': string; IconStyle: { scale?: number; color: string; Icon: { href: string } } }[];
    const icon = (id: string) => styles.find((s) => s['@_id'] === id)!.IconStyle;
    expect([icon('day-0-transit').scale, icon('day-0').scale, icon('day-0-highlight').scale]).toEqual([0.7, undefined, 1.4]);
    // A transit pin in the day's colour; a highlight is Google Earth's golden star, untinted.
    expect(icon('day-0-transit')).toMatchObject({ color: icon('day-0').color, Icon: icon('day-0').Icon });
    expect(icon('list-highlight')).toMatchObject({
      color: 'ffffffff',
      Icon: { href: 'https://maps.google.com/mapfiles/kml/shapes/star.png' },
    });
  });

  it('gives a transit station a moment in the calendar instead of its kept stay', async () => {
    const alfama = trip.sections.find((s) => s.type === 'day')!.items[1]!;
    await client.patch(`/api/trips/${trip.id}/items/${alfama.id}`, { startTime: '12:00', endTime: '14:00' });
    await client.patch(`/api/trips/${trip.id}/items/${alfama.id}`, { placeKind: 'transit' });
    const ics = tripToIcs(await reload());
    const event = parseEvents(ics).get('Alfama')!;
    expect(utc(event.startDate)).toBe('2026-05-01T11:00:00.000Z');
    // RFC 5545: an end must lie after the start, so a moment has none.
    const vevent = ics.split('BEGIN:VEVENT').find((e) => e.includes('SUMMARY:Alfama'))!;
    expect(vevent).toContain('DTSTART:20260501T110000Z');
    expect(vevent).not.toContain('DTEND');
  });

  it('ends an item after midnight when its end is before its start', () => {
    // The API keeps an item's end after its start; the export still handles older or imported data.
    const dinner = trip.sections.flatMap((s) => s.items).find((i) => i.text.startsWith('Abendessen'))!;
    Object.assign(dinner, { startTime: '22:00', endTime: '01:00' });
    const event = parseEvents(tripToIcs(trip)).get('Abendessen in Alfama')!;
    expect(utc(event.startDate)).toBe('2026-05-02T21:00:00.000Z');
    expect(utc(event.endDate)).toBe('2026-05-03T00:00:00.000Z');
  });

  it('takes a westbound flight across the date line as it is', async () => {
    const response = await client.post(`/api/trips/${trip.id}/reservations`, {
      type: 'flight',
      title: 'JAL',
      startAt: '2026-05-02T19:00',
      endAt: '2026-05-02T07:30',
      details: { flightNumber: 'JL 786', startZone: 'asia/tokyo', endZone: 'Pacific/Honolulu' },
    });
    expect(response.statusCode).toBe(201);
    const flight = (response.json() as TripMutationResult).trip.reservations.find((r) => r.title === 'JAL')!;
    expect(flight.details.startZone).toBe('Asia/Tokyo');
    const event = parseEvents(tripToIcs((response.json() as TripMutationResult).trip)).get('Flug: JAL · JL 786')!;
    // 19:00 in Tokyo (UTC+9) to 07:30 in Honolulu (UTC−10): 7 h 30 min in the air.
    expect(utc(event.startDate)).toBe('2026-05-02T10:00:00.000Z');
    expect(utc(event.endDate)).toBe('2026-05-02T17:30:00.000Z');
  });

  it('refuses reservations that end before they start, and unknown zones', async () => {
    const post = (body: Record<string, unknown>) =>
      client.post(`/api/trips/${trip.id}/reservations`, { type: 'flight', ...body });
    // Eastbound, the same local times are impossible: 19:00 in Honolulu is 05:00 the next day in Tokyo.
    const reversed = await post({
      startAt: '2026-05-02T19:00',
      endAt: '2026-05-02T07:30',
      details: { startZone: 'Pacific/Honolulu', endZone: 'Asia/Tokyo' },
    });
    expect(reversed.statusCode).toBe(400);
    expect((await post({ startAt: '2026-05-02T19:00', endAt: '2026-05-02T07:30' })).statusCode).toBe(400);
    expect((await post({ startAt: '2026-05-02T19:00', details: { startZone: 'Mars/Olympus' } })).statusCode).toBe(400);
    expect((await post({ startAt: '2026-05-02T19:00', details: { endZone: '+09:00' } })).statusCode).toBe(400);
    const [flight] = trip.reservations.filter((r) => r.type === 'flight');
    const patched = await client.patch(`/api/trips/${trip.id}/reservations/${flight!.id}`, { endAt: '2026-05-01T06:00' });
    // 06:00 in Lisbon is 07:00 in Berlin, before the 07:10 departure.
    expect(patched.statusCode).toBe(400);
  });

  it('escapes titles that try to start events of their own', async () => {
    await client.patch(`/api/trips/${trip.id}`, { title: 'X\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nSUMMARY:Fake' });
    await reload();
    const events = parseEvents(tripToIcs(trip));
    expect(events.size).toBe(5);
    expect([...events.keys()].some((summary) => summary === 'Fake')).toBe(false);
  });

  it('marks every change to the plan as a new revision', async () => {
    const revision = (ics: string) => {
      const lines = unfold(ics);
      return {
        sequence: Number(lines.find((l) => l.startsWith('SEQUENCE:'))!.slice(9)),
        modified: lines.find((l) => l.startsWith('LAST-MODIFIED:')),
      };
    };
    // SEQUENCE counts seconds: date the last change back, so the next one is surely later.
    t.db.prepare('UPDATE trips SET updated_at = ? WHERE id = ?').run('2026-04-01T10:00:00.000Z', trip.id);
    await reload();
    const before = revision(tripToIcs(trip));
    expect(before.modified).toBe('LAST-MODIFIED:20260401T100000Z');
    expect(before.sequence).toBe((Date.UTC(2026, 3, 1, 10) - Date.UTC(2020, 0, 1)) / 1000);
    await client.patch(`/api/trips/${trip.id}`, { notes: 'Neu' });
    await reload();
    expect(revision(tripToIcs(trip)).sequence).toBeGreaterThan(before.sequence);
  });

  it('keeps floating local times for a trip without a zone', async () => {
    await client.patch(`/api/trips/${trip.id}`, { timeZone: null });
    await reload();
    expect(trip.timeZone).toBeNull();
    const lines = unfold(tripToIcs(trip));
    expect(lines).toContain('DTSTART:20260501T093000');
    expect(lines).toContain('DTEND:20260501T103000');
    expect(lines).not.toContain('X-WR-TIMEZONE:Europe/Lisbon');
    // The flight names only its departure zone: it serves both ends, never a floating end next to a UTC start.
    expect(lines).toContain('DTSTART:20260501T051000Z');
    expect(lines).toContain('DTEND:20260501T074000Z');
  });

  it('accepts only known zones, under their canonical names', async () => {
    for (const bad of ['Mars/Olympus', '+01:00']) {
      expect((await client.patch(`/api/trips/${trip.id}`, { timeZone: bad })).statusCode).toBe(400);
    }
    expect((await client.patch(`/api/trips/${trip.id}`, { timeZone: 'asia/tokyo' })).json().trip.timeZone).toBe('Asia/Tokyo');
  });

  it('fills in zones once for trips from before zones, and keeps a cleared zone cleared', async () => {
    t.db.prepare('UPDATE trips SET time_zone = NULL').run();
    migrations.find((m) => m.id === 5)!.run!(t.db);
    await reload();
    expect(trip.timeZone).toBe('Europe/Lisbon');

    // The user clears it (times as written); a restart of the server must not bring it back.
    await client.patch(`/api/trips/${trip.id}`, { timeZone: null });
    const restarted = await buildApp(loadConfig({ NODE_ENV: 'test', DATA_DIR: t.dataDir, PLACES_PROVIDER: 'mock' }), {
      db: t.db,
    });
    await restarted.close();
    await reload();
    expect(trip.timeZone).toBeNull();
  });

  it('builds a KML document with a folder per day, numbered places, day lines and booked places', () => {
    const kml = tripToKml(trip);
    expect(XMLValidator.validate(kml)).toBe(true);
    const doc = xml.parse(kml).kml.Document;
    expect(doc.name).toBe('Reise nach Lissabon');

    const folders = doc.Folder as { name: string; Placemark: { name: string; description?: string; styleUrl: string }[] }[];
    expect(folders.map((f) => f.name)).toEqual(['Tag 1 – Freitag, 1. Mai', 'Tag 2 – Samstag, 2. Mai', 'Reservierungen']);
    const [day1, day2, booked] = folders;
    expect(day1!.Placemark.map((p) => p.name)).toEqual(['1. Castelo de São Jorge', '2. Alfama', 'Weg Tag 1 – Freitag, 1. Mai']);
    expect(day1!.Placemark[0]!.description).toContain('Früh da sein, Tickets: online; günstiger<br/>Zweite Zeile');
    expect(day1!.Placemark[0]!.styleUrl).toBe('#day-0');
    // A single place makes no line.
    expect(day2!.Placemark.map((p) => p.name)).toEqual(['1. Torre de Belém']);
    expect(day2!.Placemark[0]!.styleUrl).toBe('#day-1');

    // Booked places, without the booking's notes (maps get shared).
    expect(booked!.Placemark.map((p) => p.name)).toEqual(['Unterkunft: Hotel <Baixa> & Co']);
    expect(booked!.Placemark[0]!.description).toContain('Fr., 1. Mai, 15:00<br/>bis Sa., 2. Mai, 11:00');
    expect(kml).not.toContain('Zimmercode');

    // Styles carry an icon My Maps and Earth can tint, with KML's aabbggrr colours.
    const styles = doc.Style as { '@_id': string; IconStyle: { color: string; Icon: { href: string } } }[];
    expect(styles.find((s) => s['@_id'] === 'day-0')!.IconStyle).toEqual({
      color: 'ff4059f7',
      Icon: { href: 'https://www.gstatic.com/mapspro/images/stock/503-wht-blank_maps.png' },
    });
    expect(kml).toContain('<coordinates>-9.133500,38.713900,0</coordinates>');
  });

  it('serves the exports as downloads, only to the owner', async () => {
    for (const [format, type] of [
      ['ics', 'text/calendar'],
      ['kml', 'application/vnd.google-earth.kml+xml'],
      ['json', 'application/json'],
    ] as const) {
      const response = await client.get(`/api/trips/${trip.id}/export/${format}`);
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toBe(`${type}; charset=utf-8`);
      expect(response.headers['content-disposition']).toBe(
        `attachment; filename="reise-nach-lissabon.${format}"; filename*=UTF-8''Reise%20nach%20Lissabon.${format}`,
      );
      expect(response.headers['cache-control']).toBe('private, no-store');
    }
    const data = (await client.get(`/api/trips/${trip.id}/export/json`)).json();
    expect(data).toMatchObject({ format: 'itinera-trip', version: 1, trip: { id: trip.id, title: trip.title } });
    expect(data.trip.reservations).toHaveLength(2);
    // The download is for the owner: with booking codes and notes.
    const ics = (await client.get(`/api/trips/${trip.id}/export/ics`)).body;
    expect(ics).toContain('ABC123');
    expect(ics).toContain('Zimmercode 4711');

    // Without a session (and with or without the CSRF header) there is nothing to download.
    expect((await new Client(t.app).get(`/api/trips/${trip.id}/export/ics`)).statusCode).toBe(401);
    expect(
      (await new Client(t.app).request({ method: 'GET', url: `/api/trips/${trip.id}/export/kml`, csrf: false })).statusCode,
    ).toBe(401);
  });

  it('offers a calendar subscription behind a secret link', async () => {
    const created = await client.post(`/api/trips/${trip.id}/calendar-feed`);
    expect(created.statusCode).toBe(201);
    const { path, trip: updated } = created.json() as CalendarFeedResult;
    expect(path).toMatch(/^\/api\/calendar\/[A-Za-z0-9_-]{43}\.ics$/);
    expect(updated.calendarFeedActive).toBe(true);
    // The token is stored only as a hash.
    const stored = t.db.prepare('SELECT calendar_token_hash AS hash FROM trips WHERE id = ?').get(trip.id) as { hash: string };
    expect(stored.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(path).not.toContain(stored.hash);

    // Calendar apps send no cookies and no custom headers.
    const anonymous = await t.app.inject({ method: 'GET', url: path });
    expect(anonymous.statusCode).toBe(200);
    expect(anonymous.headers['content-type']).toBe('text/calendar; charset=utf-8');
    expect(anonymous.headers['cache-control']).toBe('private, no-cache');
    expect(anonymous.headers['referrer-policy']).toBe('no-referrer');
    expect(parseEvents(anonymous.body).has('Castelo de São Jorge')).toBe(true);
    // The feed leaves booking codes and booking notes out (it ends up at the calendar provider).
    expect(anonymous.body).not.toContain('ABC123');
    expect(anonymous.body).not.toContain('Zimmercode');
    expect(parseEvents(anonymous.body).get('Flug: TAP · TP 571 · FRA → LIS')!.description).toBe(
      'Sitzplatz: 12A\nReise: Reise nach Lissabon',
    );

    // A new link replaces the old one; ending the subscription disables it.
    const second = ((await client.post(`/api/trips/${trip.id}/calendar-feed`)).json() as CalendarFeedResult).path;
    expect(second).not.toBe(path);
    expect((await t.app.inject({ method: 'GET', url: path })).statusCode).toBe(404);
    expect((await t.app.inject({ method: 'GET', url: second })).statusCode).toBe(200);
    const ended = await client.delete(`/api/trips/${trip.id}/calendar-feed`);
    expect((ended.json() as TripMutationResult).trip.calendarFeedActive).toBe(false);
    expect((await t.app.inject({ method: 'GET', url: second })).statusCode).toBe(404);

    for (const url of ['/api/calendar/nope.ics', `/api/calendar/${'a'.repeat(43)}.ics`, `/api/calendar/${'a'.repeat(43)}`]) {
      expect((await t.app.inject({ method: 'GET', url })).statusCode).toBe(404);
    }
    expect((await new Client(t.app).post(`/api/trips/${trip.id}/calendar-feed`)).statusCode).toBe(401);
  });

  it('limits how often the feed can be fetched', async () => {
    const { path } = (await client.post(`/api/trips/${trip.id}/calendar-feed`)).json() as CalendarFeedResult;
    const codes: number[] = [];
    for (let i = 0; i < 61; i++) codes.push((await t.app.inject({ method: 'GET', url: path })).statusCode);
    expect(codes.slice(0, 60).every((code) => code === 200)).toBe(true);
    expect(codes[60]).toBe(429);
  });
});

describe('export of another user’s trip', () => {
  it('answers 404', async () => {
    const t = await createTestApp({ ALLOW_REGISTRATION: 'true' });
    try {
      const owner = await new Client(t.app).register();
      const trip = await owner.createTrip();
      const other = await new Client(t.app).register('andere@example.com');
      for (const format of ['ics', 'kml', 'json']) {
        expect((await other.get(`/api/trips/${trip.id}/export/${format}`)).statusCode).toBe(404);
      }
      expect((await other.post(`/api/trips/${trip.id}/calendar-feed`)).statusCode).toBe(404);
      expect((await other.delete(`/api/trips/${trip.id}/calendar-feed`)).statusCode).toBe(404);
    } finally {
      await t.close();
    }
  });
});
