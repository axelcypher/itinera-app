import { MAX_IMPORT_DAYS, MAX_IMPORT_TRACKS } from '@itinera/shared';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { detectSource, readImport } from './index';
import { readExportFiles } from './zip';

// strToU8 encodes with Node's TextEncoder, whose arrays zipSync (in jsdom's realm) takes for folders.
const bytes = (text: string) => new Uint8Array(strToU8(text));
/** A zip's bytes, typed as a File takes them. */
const zipOf = (entries: Record<string, Uint8Array>) => zipSync(entries) as Uint8Array<ArrayBuffer>;

const TRIP = { startDate: '2024-05-01', endDate: '2024-05-03', timeZone: 'Asia/Tokyo' };

const DAY_MS = 86_400_000;
const dayTime = (date: string) => Date.parse(`${date}T00:00:00Z`);

/** A pedometer day summary with one row per date. */
function pedometer(dates: string[]): string {
  return [
    'com.samsung.shealth.tracker.pedometer_day_summary,6305001,4',
    'step_count,distance,day_time,',
    ...dates.map((date, i) => `${1000 + i},${700 + i},${dayTime(date)},`),
  ].join('\n');
}

const SLEEP = [
  'com.samsung.health.sleep,6315003,7',
  'com.samsung.health.sleep.start_time,com.samsung.health.sleep.end_time,com.samsung.health.sleep.time_offset,',
  // The night before the trip, and one after it.
  '2024-04-30 13:00:00.000,2024-04-30 21:00:00.000,UTC+0900,',
  '2024-05-04 13:00:00.000,2024-05-04 21:00:00.000,UTC+0900,',
].join('\n');

const STEPS_NAME = 'com.samsung.shealth.tracker.pedometer_day_summary.20240601123456.csv';
const SLEEP_NAME = 'com.samsung.shealth.sleep.20240601123456.csv';

const segment = (i: number) => ({
  startTime: new Date(Date.parse('2024-05-01T00:00:00Z') + i * 60_000).toISOString(),
  endTime: new Date(Date.parse('2024-05-01T00:00:30Z') + i * 60_000).toISOString(),
  startTimeTimezoneUtcOffsetMinutes: 540,
  activity: {
    start: { latLng: '35.0°, 139.0°' },
    end: { latLng: '35.01°, 139.0°' },
    distanceMeters: 1100,
    topCandidate: { type: 'WALKING' },
  },
});

describe('detectSource', () => {
  it('tells the exports apart by their file names', () => {
    expect(detectSource([STEPS_NAME])).toBe('samsung');
    expect(detectSource(['samsunghealth_tobias_20240601.zip'])).toBe('samsung');
    expect(detectSource(['Takeout/Fit/Tägliche Aktivitätsmesswerte/Tägliche Aktivitätsmesswerte.csv'])).toBe('fit');
    expect(detectSource(['Daily activity metrics.csv'])).toBe('fit');
    expect(detectSource(['Timeline.json'])).toBe('timeline');
    expect(detectSource(['location-history.json'])).toBe('timeline');
    expect(detectSource(['2024_MAY.json', '2024_JUNE.json'])).toBe('timeline');
    expect(detectSource(['takeout-20240601T120000Z-001.zip'])).toBeNull();
    expect(detectSource([])).toBeNull();
  });
});

describe('readExportFiles', () => {
  it('expands zips to their readable entries, strips a BOM and passes other files through', async () => {
    const zip = zipOf({
      'Takeout/Fit/Daily activity metrics/Daily activity metrics.csv': bytes('﻿Date,Step count\n2024-05-01,5'),
      'Takeout/Fit/photo.jpg': new Uint8Array([1, 2, 3]),
      'Takeout/Location History (Timeline)/Records.json': bytes('{"locations": []}'),
    });
    const files = await readExportFiles(
      [new File([zip], 'takeout.zip'), new File(['<gpx/>'], 'Hike.gpx')],
      (name) => !name.endsWith('Records.json'),
    );
    expect(files.map((f) => f.name)).toEqual(['Takeout/Fit/Daily activity metrics/Daily activity metrics.csv', 'Hike.gpx']);
    expect(await files[0]!.text()).toBe('Date,Step count\n2024-05-01,5');
    expect(await files[1]!.text()).toBe('<gpx/>');
  });

  it('names a broken zip', async () => {
    await expect(readExportFiles([new File(['nope'], 'broken.zip')])).rejects.toThrow(
      '„broken.zip“ konnte nicht entpackt werden',
    );
  });
});

describe('readImport', () => {
  it('keeps the trip and the day before it, with the night leading into the trip', async () => {
    const dates = ['2024-04-28', '2024-04-29', '2024-04-30', '2024-05-01', '2024-05-02', '2024-05-03', '2024-05-04'];
    const { payload, summary } = await readImport(
      'samsung',
      [new File([pedometer(dates)], STEPS_NAME), new File([SLEEP], SLEEP_NAME)],
      TRIP,
    );
    expect(payload.source).toBe('samsung');
    expect(payload.days.map((d) => d.date)).toEqual(['2024-04-30', '2024-05-01', '2024-05-02', '2024-05-03']);
    expect(payload.days[0]).toEqual({
      date: '2024-04-30',
      steps: 1002,
      distanceMeters: 702,
      sleepStart: '2024-04-30T22:00',
      sleepEnd: '2024-05-01T06:00',
    });
    expect(summary).toEqual({
      days: 4,
      steps: 1002 + 1003 + 1004 + 1005,
      tracks: 0,
      distanceMeters: 702 + 703 + 704 + 705,
      visits: 0,
      nights: 1,
    });
  });

  it('reads a Samsung export inside a zip', async () => {
    const zip = zipOf({
      [`samsunghealth_x/${STEPS_NAME}`]: bytes(pedometer(['2024-05-02'])),
      'samsunghealth_x/jsons/com.samsung.shealth.tracker.pedometer_day_summary/x.json': bytes('{}'),
    });
    const { payload } = await readImport('samsung', [new File([zip], 'samsunghealth_x.zip')], TRIP);
    expect(payload.days).toEqual([{ date: '2024-05-02', steps: 1000, distanceMeters: 700 }]);
  });

  it('reads Google Fit and a Timeline', async () => {
    const fit = await readImport(
      'fit',
      [new File(['Datum,Schrittzahl,Distanz (m)\n2024-05-02,8000,6000.4'], 'Tägliche Aktivitätsmesswerte.csv')],
      TRIP,
    );
    expect(fit.payload.days).toEqual([{ date: '2024-05-02', steps: 8000, distanceMeters: 6000 }]);

    const timeline = JSON.stringify({ semanticSegments: [segment(0), segment(1)] });
    const result = await readImport('timeline', [new File([timeline], 'Timeline.json')], TRIP);
    expect(result.payload.tracks).toHaveLength(2);
    expect(result.payload.tracks[0]).toMatchObject({ date: '2024-05-01', startAt: '2024-05-01T09:00', kind: 'walk' });
    expect(result.summary).toMatchObject({ tracks: 2, distanceMeters: 2200, days: 0, visits: 0 });
  });

  it('drops the same way picked twice', async () => {
    const timeline = JSON.stringify({ semanticSegments: [segment(0)] });
    const { payload } = await readImport(
      'timeline',
      [new File([timeline], 'Timeline.json'), new File([timeline], 'Timeline (1).json')],
      TRIP,
    );
    expect(payload.tracks).toHaveLength(1);
  });

  it('names what it expected when no file fits', async () => {
    await expect(readImport('samsung', [new File(['a,b'], 'export.csv')], TRIP)).rejects.toThrow(
      'Keine Samsung-Health-Dateien gefunden (erwartet: …pedometer_day_summary….csv oder …sleep….csv)',
    );
    await expect(readImport('fit', [new File(['a,b'], 'export.csv')], TRIP)).rejects.toThrow('Daily activity metrics.csv');
    await expect(readImport('timeline', [new File(['{}'], 'Records.json')], TRIP)).rejects.toThrow('Timeline.json');
    const zip = zipOf({ 'Takeout/Location History (Timeline)/Records.json': bytes('{"locations": []}') });
    await expect(readImport('timeline', [new File([zip], 'takeout.zip')], TRIP)).rejects.toThrow(
      'Keine Google-Maps-Zeitachse gefunden',
    );
  });

  it('refuses more than an import may hold', async () => {
    const dates = Array.from({ length: MAX_IMPORT_DAYS + 1 }, (_, i) =>
      new Date(Date.parse('2024-01-01') + i * DAY_MS).toISOString().slice(0, 10),
    );
    const longRange = { startDate: '2024-01-02', endDate: '2026-01-01', timeZone: null };
    await expect(readImport('samsung', [new File([pedometer(dates)], STEPS_NAME)], longRange)).rejects.toThrow(
      `Zu viele Tage für einen Import (${MAX_IMPORT_DAYS + 1}, höchstens ${MAX_IMPORT_DAYS})`,
    );

    const many = JSON.stringify({ semanticSegments: Array.from({ length: MAX_IMPORT_TRACKS + 1 }, (_, i) => segment(i)) });
    await expect(readImport('timeline', [new File([many], 'Timeline.json')], { ...TRIP, endDate: '2024-05-10' })).rejects.toThrow(
      'Zu viele Wege',
    );
  });
});
