import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CreatedApiToken, PublicTrip, ShareLinkResult, TripDetail, TripMutationResult } from '@itinera/shared';
import { migrate, openDatabase } from '../src/db/database';
import { migrations } from '../src/db/migrations';
import { Client, createTestApp, type TestApp } from './helpers';

const days = (trip: TripDetail) => trip.sections.filter((s) => s.type === 'day');
const stageTitles = (trip: Pick<TripDetail, 'sections'>) =>
  trip.sections.filter((s) => s.type === 'day').map((s) => [s.date, s.stageTitle]);

describe('stages', () => {
  let t: TestApp;
  let client: Client;
  let trip: TripDetail;
  beforeEach(async () => {
    t = await createTestApp({ ALLOW_REGISTRATION: 'true' });
    client = await new Client(t.app).register();
    // 1 to 5 May.
    trip = await client.createTrip({ endDate: '2026-05-05' });
  });
  afterEach(() => t.close());

  const patchSection = (sectionId: string, body: object) => client.patch(`/api/trips/${trip.id}/sections/${sectionId}`, body);
  const day = (date: string, from: TripDetail = trip) => days(from).find((d) => d.date === date)!;
  const startStage = async (date: string, stageTitle: string | null) => {
    const response = await patchSection(day(date).id, { stageTitle });
    expect(response.statusCode, response.body).toBe(200);
    return (response.json() as TripMutationResult).trip;
  };

  it('starts, renames and ends a stage at a day', async () => {
    expect(stageTitles(trip).every(([, title]) => title === null)).toBe(true);
    let updated = await startStage('2026-05-02', '  Lissabon ');
    expect(day('2026-05-02', updated).stageTitle).toBe('Lissabon');
    updated = await startStage('2026-05-02', 'Lissabon & Belém');
    expect(day('2026-05-02', updated).stageTitle).toBe('Lissabon & Belém');
    updated = await startStage('2026-05-02', null);
    expect(day('2026-05-02', updated).stageTitle).toBeNull();
    // Other fields stay as they were.
    expect(updated.sections.find((s) => s.type === 'list')!.stageTitle).toBeNull();
  });

  it('colours a day, schemes a stage, and moves the scheme and its colour with a stage whose first day goes', async () => {
    const first = day('2026-05-01').id;
    const colored = (await patchSection(first, { color: '#2F80ED' })).json() as TripMutationResult;
    expect(day('2026-05-01', colored.trip).color).toBe('#2f80ed');
    const list = trip.sections.find((s) => s.type === 'list')!;
    expect((await patchSection(list.id, { color: '#2f80ed' })).statusCode).toBe(400);
    expect((await patchSection(first, { color: 'blau' })).statusCode).toBe(400);
    // A scheme needs a stage, and goes when the stage ends.
    expect((await patchSection(first, { stageScheme: 'shades' })).statusCode).toBe(400);
    const schemed = (await patchSection(first, { stageTitle: 'Lissabon', stageScheme: 'shades' })).json() as TripMutationResult;
    expect(day('2026-05-01', schemed.trip)).toMatchObject({ stageTitle: 'Lissabon', stageScheme: 'shades' });
    const ended = await startStage('2026-05-01', null);
    expect(day('2026-05-01', ended).stageScheme).toBeNull();

    await patchSection(first, { stageTitle: 'Lissabon', stageScheme: 'harmony' });
    const moved = (
      (
        await client.patch(`/api/trips/${trip.id}`, { startDate: '2026-05-02', endDate: '2026-05-05' })
      ).json() as TripMutationResult
    ).trip;
    // The scheme's base, the first day's colour, comes along too.
    expect(day('2026-05-02', moved)).toMatchObject({ stageTitle: 'Lissabon', stageScheme: 'harmony', color: '#2f80ed' });
    expect((await patchSection(day('2026-05-02', moved).id, { color: null })).statusCode).toBe(200);
  });

  it('refuses stages on lists, empty names and names over 80 characters', async () => {
    const list = trip.sections.find((s) => s.type === 'list')!;
    const onList = await patchSection(list.id, { stageTitle: 'Lissabon' });
    expect(onList.statusCode).toBe(400);
    expect(onList.json().message).toMatch(/nur an Tagen/);
    // Clearing on a list is no stage either.
    expect((await patchSection(list.id, { stageTitle: null })).statusCode).toBe(400);
    expect((await patchSection(day('2026-05-01').id, { stageTitle: '  ' })).statusCode).toBe(400);
    expect((await patchSection(day('2026-05-01').id, { stageTitle: 'x'.repeat(81) })).statusCode).toBe(400);
    expect((await patchSection(day('2026-05-01').id, { stageTitle: 'x'.repeat(80) })).statusCode).toBe(200);
  });

  it('keeps stage starts on their dates, moves a removed start to its next day and drops emptied stages', async () => {
    await startStage('2026-05-01', 'Lissabon');
    await startStage('2026-05-04', 'Porto');
    const change = async (startDate: string, endDate: string) =>
      ((await client.patch(`/api/trips/${trip.id}`, { startDate, endDate })).json() as TripMutationResult).trip;

    // Longer at both ends: every start stays on its date.
    let updated = await change('2026-04-30', '2026-05-06');
    expect(stageTitles(updated).filter(([, title]) => title)).toEqual([
      ['2026-05-01', 'Lissabon'],
      ['2026-05-04', 'Porto'],
    ]);
    // The first two days go: Lissabon starts on the first remaining one of its days.
    updated = await change('2026-05-02', '2026-05-06');
    expect(stageTitles(updated).filter(([, title]) => title)).toEqual([
      ['2026-05-02', 'Lissabon'],
      ['2026-05-04', 'Porto'],
    ]);
    // Porto's days all go: Porto is gone.
    updated = await change('2026-05-02', '2026-05-03');
    expect(stageTitles(updated)).toEqual([
      ['2026-05-02', 'Lissabon'],
      ['2026-05-03', null],
    ]);
    // A moved trip takes its stages along day by day.
    updated = await change('2026-06-10', '2026-06-11');
    expect(stageTitles(updated)).toEqual([
      ['2026-06-10', 'Lissabon'],
      ['2026-06-11', null],
    ]);
  });

  it('drops a stage whose start day goes when the next remaining day starts a stage of its own', async () => {
    await startStage('2026-05-01', 'Lissabon');
    await startStage('2026-05-02', 'Sintra');
    const updated = (
      (
        await client.patch(`/api/trips/${trip.id}`, { startDate: '2026-05-02', endDate: '2026-05-05' })
      ).json() as TripMutationResult
    ).trip;
    expect(stageTitles(updated)).toEqual([
      ['2026-05-02', 'Sintra'],
      ['2026-05-03', null],
      ['2026-05-04', null],
      ['2026-05-05', null],
    ]);
  });

  it('shows stage titles behind the public link', async () => {
    await startStage('2026-05-02', 'Lissabon');
    const { path } = (await client.post(`/api/trips/${trip.id}/share`, {})).json() as ShareLinkResult;
    const shared = (await t.app.inject({ method: 'GET', url: `/api/public/${path.split('/').at(-1)}` })).json() as PublicTrip;
    expect(stageTitles(shared)).toEqual([
      ['2026-05-01', null],
      ['2026-05-02', 'Lissabon'],
      ['2026-05-03', null],
      ['2026-05-04', null],
      ['2026-05-05', null],
    ]);
  });

  describe('through MCP', () => {
    let token: string;
    beforeEach(async () => {
      token = ((await client.post('/api/tokens', { name: 'Claude Code' })).json() as CreatedApiToken).token;
    });
    let nextId = 1;
    const call = async (name: string, args: object) => {
      const response = await t.app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'application/json, text/event-stream',
          'content-type': 'application/json',
        },
        payload: { jsonrpc: '2.0', id: nextId++, method: 'tools/call', params: { name, arguments: args } },
      });
      expect(response.statusCode).toBe(200);
      const result = response.json().result as { isError?: boolean; content: { text: string }[] };
      return {
        isError: result.isError,
        text: result.content[0]!.text,
        data: result.isError ? undefined : JSON.parse(result.content[0]!.text),
      };
    };

    it('lists the stages in get_trip and sets them with update_section', async () => {
      const set = await call('update_section', { tripId: trip.id, sectionId: day('2026-05-02').id, stageTitle: 'Lissabon' });
      expect(set.isError).toBeFalsy();
      expect(set.data).toMatchObject({ date: '2026-05-02', stageTitle: 'Lissabon' });
      await call('update_section', { tripId: trip.id, sectionId: day('2026-05-04').id, stageTitle: 'Porto' });

      const { data } = await call('get_trip', { tripId: trip.id });
      expect(data.stages).toEqual([
        { title: 'Lissabon', startSectionId: day('2026-05-02').id, startDate: '2026-05-02', endDate: '2026-05-03', dayCount: 2 },
        { title: 'Porto', startSectionId: day('2026-05-04').id, startDate: '2026-05-04', endDate: '2026-05-05', dayCount: 2 },
      ]);
      expect(data.sections.find((s: { date?: string }) => s.date === '2026-05-01').stageTitle).toBeUndefined();

      const cleared = await call('update_section', { tripId: trip.id, sectionId: day('2026-05-04').id, stageTitle: null });
      expect(cleared.data.stageTitle).toBeUndefined();
      expect((await call('get_trip', { tripId: trip.id })).data.stages).toHaveLength(1);
      // Without any stage the field is left out, like others that are not set.
      await call('update_section', { tripId: trip.id, sectionId: day('2026-05-02').id, stageTitle: null });
      expect((await call('get_trip', { tripId: trip.id })).data).not.toHaveProperty('stages');
    });

    it('refuses a stage on a list or with a bad name before writing anything', async () => {
      const list = trip.sections.find((s) => s.type === 'list')!;
      const onList = await call('update_section', { tripId: trip.id, sectionId: list.id, title: 'Neu', stageTitle: 'Lissabon' });
      expect(onList.isError).toBe(true);
      expect(onList.text).toMatch(/nur an Tagen/);
      const after = (await client.get(`/api/trips/${trip.id}`)).json() as TripDetail;
      expect(after.sections.find((s) => s.id === list.id)!.title).toBe('Orte zum Besuchen');

      const tooLong = await call('update_section', {
        tripId: trip.id,
        sectionId: day('2026-05-01').id,
        stageTitle: 'x'.repeat(81),
      });
      expect(tooLong.isError).toBe(true);
    });
  });
});

describe('migration 19 (day colours)', () => {
  it('keeps colours on days and schemes on stage starts', () => {
    const db = openDatabase(':memory:');
    migrate(
      db,
      migrations.filter((m) => m.id <= 18),
    );
    db.exec(`INSERT INTO users (id, email, name, password_hash, created_at) VALUES ('u', 'a@b.c', 'A', 'x', 'now')`);
    db.exec(`INSERT INTO trips (id, owner_id, title, destination_name, destination_lat, destination_lng, start_date, end_date, created_at, updated_at)
             VALUES ('t', 'u', 'T', 'X', 0, 0, '2026-01-01', '2026-01-01', 'now', 'now')`);
    db.exec(`INSERT INTO sections (id, trip_id, type, date, position) VALUES ('d', 't', 'day', '2026-01-01', 0)`);
    db.exec(`INSERT INTO sections (id, trip_id, type, title, position) VALUES ('l', 't', 'list', 'Liste', 0)`);
    expect(
      migrate(
        db,
        migrations.filter((m) => m.id <= 19),
      ),
    ).toEqual([19]);
    db.exec(`UPDATE sections SET color = '#2f80ed' WHERE id = 'd'`);
    expect(() => db.exec(`UPDATE sections SET color = '#2F80ED' WHERE id = 'd'`)).toThrow(/CHECK/);
    expect(() => db.exec(`UPDATE sections SET color = '#2f80ed' WHERE id = 'l'`)).toThrow(/CHECK/);
    expect(() => db.exec(`UPDATE sections SET stage_scheme = 'shades' WHERE id = 'd'`)).toThrow(/CHECK/);
    db.exec(`UPDATE sections SET stage_title = 'Tokio', stage_scheme = 'shades' WHERE id = 'd'`);
    expect(() => db.exec(`UPDATE sections SET stage_scheme = 'rainbow' WHERE id = 'd'`)).toThrow(/CHECK/);
    db.close();
  });
});

describe('migration 16 (stages)', () => {
  it('adds no stage to existing days and keeps stages off lists', () => {
    const db = openDatabase(':memory:');
    migrate(
      db,
      migrations.filter((m) => m.id <= 15),
    );
    db.exec(`INSERT INTO users (id, email, name, password_hash, created_at) VALUES ('u', 'a@b.c', 'A', 'x', 'now')`);
    db.exec(`INSERT INTO trips (id, owner_id, title, destination_name, destination_lat, destination_lng, start_date, end_date, created_at, updated_at)
             VALUES ('t', 'u', 'T', 'X', 0, 0, '2026-01-01', '2026-01-01', 'now', 'now')`);
    db.exec(`INSERT INTO sections (id, trip_id, type, date, position) VALUES ('d', 't', 'day', '2026-01-01', 0)`);
    db.exec(`INSERT INTO sections (id, trip_id, type, title, position) VALUES ('l', 't', 'list', 'Liste', 0)`);
    expect(
      migrate(
        db,
        migrations.filter((m) => m.id <= 16),
      ),
    ).toEqual([16]);
    expect(db.prepare('SELECT stage_title FROM sections ORDER BY id').all()).toEqual([
      { stage_title: null },
      { stage_title: null },
    ]);
    db.exec(`UPDATE sections SET stage_title = 'Tokio' WHERE id = 'd'`);
    expect(() => db.exec(`UPDATE sections SET stage_title = 'Tokio' WHERE id = 'l'`)).toThrow(/CHECK/);
    expect(() => db.exec(`UPDATE sections SET stage_title = '' WHERE id = 'd'`)).toThrow(/CHECK/);
    expect(() => db.exec(`UPDATE sections SET stage_title = '${'x'.repeat(81)}' WHERE id = 'd'`)).toThrow(/CHECK/);
    db.close();
  });
});
