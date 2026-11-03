import { describe, expect, it } from 'vitest';
import { parseSamsungSleep, parseSamsungSteps, readSamsung, samsungFileKind, sleepNights } from './samsung';

// A phone and a watch each have a row per day, plus their combination (the largest count).
const PEDOMETER_CSV = [
  'com.samsung.shealth.tracker.pedometer_day_summary,6305001,4',
  'create_sh_ver,step_count,binning_data,active_time,source_package_name,source_info,speed,distance,calorie,walk_step_count,deviceuuid,datauuid,day_time,',
  '6305001,8120,,4234000,com.sec.android.app.shealth,"{""device"":""phone"",""note"":""a, b""}",1.2,6050.5,300.1,8000,devA,u1,1714521600000,',
  '6305001,4100,,2000000,com.samsung.android.wear.shealth,,1.1,3000,150,4100,devB,u2,1714521600000,',
  '6305001,9300,,5000000,com.sec.android.app.shealth,,1.2,6900.4,330,9200,VfS0qUERdZ,u3,1714521600000,',
  '6305001,12000,,6000000,com.sec.android.app.shealth,,1.3,9000,400,11900,devA,u4,1714608000000,',
  '',
].join('\r\n');

// Namespaced headers, times in UTC with the offset of the place (Tokyo: UTC+0900).
const SLEEP_CSV = [
  'com.samsung.health.sleep,6315003,7',
  'com.samsung.health.sleep.start_time,sleep_score,com.samsung.health.sleep.end_time,com.samsung.health.sleep.time_offset,com.samsung.health.sleep.datauuid,',
  // 22:30–06:10 local, woke up and slept again 06:40–07:15: one night (1 May).
  '2024-05-01 13:30:00.000,82,2024-05-01 21:10:00.000,UTC+0900,s1,',
  '2024-05-01 21:40:00.000,,2024-05-01 22:15:00.000,UTC+0900,s2,',
  // A nap at 14:00 local: no night.
  '2024-05-02 05:00:00.000,,2024-05-02 06:00:00.000,UTC+0900,s3,',
  // After midnight (01:30 local on 3 May): still the night of 2 May.
  '2024-05-02 16:30:00.000,75,2024-05-02 22:00:00.000,UTC+0900,s4,',
  '',
].join('\n');

describe('samsungFileKind', () => {
  it('knows the pedometer day summary and the sleep files of both namespaces', () => {
    expect(samsungFileKind('com.samsung.shealth.tracker.pedometer_day_summary.20240601123456.csv')).toBe('steps');
    expect(samsungFileKind('export/com.samsung.shealth.sleep.20240601123456.csv')).toBe('sleep');
    expect(samsungFileKind('com.samsung.health.sleep.20240601123456.csv')).toBe('sleep');
    expect(samsungFileKind('com.samsung.health.sleep_stage.20240601123456.csv')).toBeNull();
    expect(samsungFileKind('com.samsung.shealth.exercise.20240601123456.csv')).toBeNull();
  });
});

describe('parseSamsungSteps', () => {
  it('takes the row with the most steps per day, with its distance', () => {
    expect(parseSamsungSteps(PEDOMETER_CSV)).toEqual([
      { date: '2024-05-01', steps: 9300, distanceMeters: 6900 },
      { date: '2024-05-02', steps: 12000, distanceMeters: 9000 },
    ]);
  });

  it('matches namespaced headers and works without the metadata line', () => {
    const csv = ['com.samsung.health.step.day_time,com.samsung.health.step.step_count', '1714521600000,500'].join('\n');
    expect(parseSamsungSteps(csv)).toEqual([{ date: '2024-05-01', steps: 500 }]);
  });

  it('rejects other tables', () => {
    expect(parseSamsungSteps('a,b\n1,2')).toBeNull();
  });
});

describe('parseSamsungSleep', () => {
  it('converts UTC times with the offset of each row', () => {
    const csv = ['start_time,end_time,time_offset', '2024-05-04 03:00:00.000,2024-05-04 11:30:00.000,UTC-0500'].join('\n');
    expect(parseSamsungSleep(csv, null)).toEqual([{ start: '2024-05-03T22:00', end: '2024-05-04T06:30' }]);
  });

  it('falls back to the trip zone where a row has no offset', () => {
    const csv = ['start_time,end_time', '2024-05-01 13:30:00.000,2024-05-01 21:00:00.000'].join('\n');
    expect(parseSamsungSleep(csv, 'Asia/Tokyo')).toEqual([{ start: '2024-05-01T22:30', end: '2024-05-02T06:00' }]);
  });
});

describe('sleepNights', () => {
  it('merges the parts of a night, skips naps and counts early starts to the night before', () => {
    expect(sleepNights(parseSamsungSleep(SLEEP_CSV, null)!)).toEqual([
      { date: '2024-05-01', sleepStart: '2024-05-01T22:30', sleepEnd: '2024-05-02T07:15' },
      { date: '2024-05-02', sleepStart: '2024-05-03T01:30', sleepEnd: '2024-05-03T07:00' },
    ]);
  });

  it('keeps a long sleep in the afternoon (after a night flight)', () => {
    expect(sleepNights([{ start: '2024-05-01T13:00', end: '2024-05-01T17:30' }])).toEqual([
      { date: '2024-05-01', sleepStart: '2024-05-01T13:00', sleepEnd: '2024-05-01T17:30' },
    ]);
  });
});

describe('readSamsung', () => {
  const file = (name: string, text: string) => ({ name, text: async () => text });

  it('puts steps and nights together per day', async () => {
    const days = await readSamsung(
      [
        file('com.samsung.shealth.tracker.pedometer_day_summary.20240601123456.csv', PEDOMETER_CSV),
        file('com.samsung.shealth.sleep.20240601123456.csv', SLEEP_CSV),
        file('com.samsung.shealth.exercise.20240601123456.csv', 'ignored'),
      ],
      null,
    );
    expect(days).toEqual([
      {
        date: '2024-05-01',
        steps: 9300,
        distanceMeters: 6900,
        sleepStart: '2024-05-01T22:30',
        sleepEnd: '2024-05-02T07:15',
      },
      { date: '2024-05-02', steps: 12000, distanceMeters: 9000, sleepStart: '2024-05-03T01:30', sleepEnd: '2024-05-03T07:00' },
    ]);
  });

  it('is null without a usable file', async () => {
    expect(await readSamsung([file('notes.csv', 'a,b')], null)).toBeNull();
  });
});
