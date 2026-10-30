import { describe, expect, it } from 'vitest';
import { effectiveLegMinutes } from './rules';
import { formatLegMinutes, googleDirectionsUrl, isFlightEstimate, parseLegMinutes } from './legs';
import { routeQuerySchema, updateItemSchema } from './schemas';

describe('googleDirectionsUrl', () => {
  const tokyo = { lat: 35.6812, lng: 139.7671, placeId: 'ChIJC3Cf2PuLGGAROO00ukl8JwA' };
  const kyoto = { lat: 34.9858, lng: 135.7588, placeId: 'ChIJjS0GU3MIAWARvK6l3YpJtWM' };

  it('names both ends by coordinates and place id, in the leg’s mode', () => {
    const url = new URL(googleDirectionsUrl(tokyo, kyoto, 'TRANSIT'));
    expect(`${url.origin}${url.pathname}`).toBe('https://www.google.com/maps/dir/');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      api: '1',
      origin: '35.6812,139.7671',
      origin_place_id: tokyo.placeId,
      destination: '34.9858,135.7588',
      destination_place_id: kyoto.placeId,
      travelmode: 'transit',
    });
  });

  it('maps every travel mode and leaves out missing place ids', () => {
    const modes = (['DRIVE', 'WALK', 'BICYCLE', 'TRANSIT'] as const).map((mode) =>
      new URL(googleDirectionsUrl(tokyo, kyoto, mode)).searchParams.get('travelmode'),
    );
    expect(modes).toEqual(['driving', 'walking', 'bicycling', 'transit']);
    const url = googleDirectionsUrl({ lat: 1, lng: 2, placeId: null }, { lat: -3.5, lng: 4 }, 'WALK');
    expect(url).toBe('https://www.google.com/maps/dir/?api=1&origin=1%2C2&destination=-3.5%2C4&travelmode=walking');
  });

  it('encodes place ids', () => {
    const url = googleDirectionsUrl({ ...tokyo, placeId: 'a&b=c' }, kyoto, 'DRIVE');
    expect(url).toContain('origin_place_id=a%26b%3Dc&');
  });
});

describe('parseLegMinutes', () => {
  it('reads minutes, hours and minutes, and spelled-out times', () => {
    expect(parseLegMinutes('135')).toBe(135);
    expect(parseLegMinutes(' 2:15 ')).toBe(135);
    expect(parseLegMinutes('0:45')).toBe(45);
    expect(parseLegMinutes('2h')).toBe(120);
    expect(parseLegMinutes('2 h 15')).toBe(135);
    expect(parseLegMinutes('2h15m')).toBe(135);
    expect(parseLegMinutes('2 Std. 15 Min.')).toBe(135);
    expect(parseLegMinutes('45 min')).toBe(45);
    expect(parseLegMinutes('99:59')).toBe(5999);
  });

  it('reads German and English units as typed or as Google Maps writes them, and decimal hours', () => {
    const cases: [string, number][] = [
      ['2 Stunden', 120],
      ['1 Stunde', 60],
      ['90 Minuten', 90],
      ['1 Minute', 1],
      ['2 Std. 15 Minuten', 135],
      ['2 Stunden 15 Minuten', 135],
      ['2 hr 15 min', 135],
      ['1 hr', 60],
      ['3 hrs', 180],
      ['2 hours 5 minutes', 125],
      ['45 mins', 45],
      ['2,5 h', 150],
      ['1.5 Stunden', 90],
      ['0,25 h', 15],
      ['2 Std. und 15 Min.', 135],
      ['2 hours and 15 minutes', 135],
      ['1 Tag 2 Std.', 1560],
      ['1 day 2 hr', 1560],
      ['2 Tage', 2880],
      ['1 Tag und 30 Min.', 1470],
      ['4 days 3 hr 59 min', 5999],
    ];
    for (const [input, minutes] of cases) expect(parseLegMinutes(input), input).toBe(minutes);
  });

  it('refuses anything else, and times outside 1 minute to 99:59', () => {
    const refused = [
      '',
      'abc',
      '0',
      '0:00',
      '2:60',
      '2:5',
      '-5',
      '1.5',
      '2,5',
      '6000',
      '100:00',
      '2h 75',
      '2,5 h 10',
      'h',
      'min',
      '2 Std. und',
      'und 15 Min.',
      '5 Tage',
      '4 days 4 hr',
      '1 Tag 2 Std. 60 Min.',
    ];
    for (const input of refused) {
      expect(parseLegMinutes(input), input).toBeNull();
    }
  });

  it('writes minutes back as h:mm for editing', () => {
    expect(formatLegMinutes(135)).toBe('2:15');
    expect(formatLegMinutes(45)).toBe('0:45');
    expect(parseLegMinutes(formatLegMinutes(5999))).toBe(5999);
  });
});

describe('isFlightEstimate', () => {
  it('takes estimated legs over 1000 km for flights', () => {
    const doha = { lat: 25.27, lng: 51.61 };
    const narita = { lat: 35.77, lng: 140.39 };
    const kyoto = { lat: 34.99, lng: 135.76 };
    expect(isFlightEstimate(true, doha, narita)).toBe(true);
    expect(isFlightEstimate(false, doha, narita)).toBe(false);
    expect(isFlightEstimate(true, narita, kyoto)).toBe(false);
  });
});

describe('effectiveLegMinutes', () => {
  const item = { legMinutes: 135, legMinutesTo: 'b', legMinutesMode: 'TRANSIT' as const };

  it('applies only to the leg it was entered for: the same next place and the same mode', () => {
    expect(effectiveLegMinutes(item, 'b', 'TRANSIT')).toBe(135);
    expect(effectiveLegMinutes(item, 'c', 'TRANSIT')).toBeNull();
    expect(effectiveLegMinutes(item, null, 'TRANSIT')).toBeNull();
    expect(effectiveLegMinutes(item, 'b', 'DRIVE')).toBeNull();
    expect(effectiveLegMinutes({ legMinutes: null, legMinutesTo: null, legMinutesMode: null }, 'b', 'TRANSIT')).toBeNull();
  });
});

describe('leg minutes in requests', () => {
  const b = '00000000-0000-4000-8000-000000000002';

  it('accepts whole minutes from 1 to 5999 for a named leg, and null', () => {
    const leg = { legMinutesTo: b, legMinutesMode: 'TRANSIT' };
    expect(updateItemSchema.parse({ legMinutes: 135, ...leg })).toEqual({ legMinutes: 135, ...leg });
    expect(updateItemSchema.parse({ legMinutes: null })).toEqual({ legMinutes: null });
    for (const legMinutes of [0, 6000, 1.5, '135']) {
      expect(updateItemSchema.safeParse({ legMinutes, ...leg }).success).toBe(false);
    }
  });

  it('needs the leg with a time, and a leg only with a time', () => {
    for (const body of [
      { legMinutes: 135 },
      { legMinutes: 135, legMinutesTo: b },
      { legMinutes: 135, legMinutesMode: 'WALK' },
      { legMinutesTo: b, legMinutesMode: 'WALK' },
      { legMinutes: null, legMinutesTo: b, legMinutesMode: 'WALK' },
    ]) {
      expect(updateItemSchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
  });

  it('takes the minutes the client shows per place of a route request', () => {
    const items = '00000000-0000-4000-8000-000000000001,00000000-0000-4000-8000-000000000002';
    expect(routeQuerySchema.parse({ items, minutes: '135,' }).minutes).toEqual([135, null]);
    expect(routeQuerySchema.safeParse({ items, minutes: '135' }).success).toBe(false);
    expect(routeQuerySchema.safeParse({ items, minutes: '0,' }).success).toBe(false);
    for (const minutes of ['x,', '1e3,', ' 5,', '5.0,', '0x10,', '-5,', '12345,']) {
      expect(routeQuerySchema.safeParse({ items, minutes }).success, minutes).toBe(false);
    }
  });
});
