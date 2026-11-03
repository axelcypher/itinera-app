import { describe, expect, it } from 'vitest';
import { parseFitDaily, readFit } from './fit';

const FIT_EN_CSV = [
  'Date,Move Minutes count,Calories (kcal),Distance (m),Heart Points,Heart Minutes,Average heart rate (bpm),Average speed (m/s),Step count,Inactive duration (ms)',
  '2024-05-01,95,2100.5,7012.345,40,30,,1.2,10234,',
  '2024-05-02,,,,,,,,,',
  '2024-05-03,10,,812.5,,,,,,',
  '',
].join('\n');

const FIT_DE_CSV = [
  'Datum,Anzahl der Bewegungsminuten,Kalorien (kcal),Distanz (m),Kardiopunkte,Kardiominuten,Durchschnittl. Geschwindigkeit (m/s),Schrittzahl',
  '2024-05-01,95,2100.5,7012.6,40,30,1.2,10234',
].join('\r\n');

describe('parseFitDaily', () => {
  it('reads an English Takeout and skips empty days', () => {
    expect(parseFitDaily(FIT_EN_CSV)).toEqual([
      { date: '2024-05-01', steps: 10234, distanceMeters: 7012 },
      { date: '2024-05-03', distanceMeters: 813 },
    ]);
  });

  it('reads a German Takeout', () => {
    expect(parseFitDaily(FIT_DE_CSV)).toEqual([{ date: '2024-05-01', steps: 10234, distanceMeters: 7013 }]);
  });

  it('accepts "Anzahl der Schritte" and a missing distance column', () => {
    expect(parseFitDaily('Datum,Anzahl der Schritte\n2024-05-01,321.0')).toEqual([{ date: '2024-05-01', steps: 321 }]);
  });

  it('rejects the per-day interval files and other tables', () => {
    expect(parseFitDaily('Start time,End time,Step count\n00:00:00.000+02:00,00:15:00.000+02:00,12')).toBeNull();
    expect(parseFitDaily('')).toBeNull();
  });
});

describe('readFit', () => {
  it('skips per-day files by name and reads the daily metrics', async () => {
    const days = await readFit([
      { name: 'Takeout/Fit/Daily activity metrics/2024-05-01.csv', text: async () => 'Date,Step count\n2024-05-01,1' },
      { name: 'Takeout/Fit/Daily activity metrics/Daily activity metrics.csv', text: async () => FIT_EN_CSV },
    ]);
    expect(days).toHaveLength(2);
    expect(days![0]).toEqual({ date: '2024-05-01', steps: 10234, distanceMeters: 7012 });
  });
});
