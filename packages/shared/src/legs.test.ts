import { describe, expect, it } from 'vitest';
import { effectiveLegMinutes } from './rules';
import { formatLegMinutes, googleDirectionsUrl, parseLegMinutes } from './legs';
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

  it('refuses anything else, and times outside 1 minute to 99:59', () => {
    for (const input of ['', 'abc', '0', '0:00', '2:60', '2:5', '-5', '1.5', '6000', '100:00', '2h 75']) {
      expect(parseLegMinutes(input), input).toBeNull();
    }
  });

  it('writes minutes back as h:mm for editing', () => {
    expect(formatLegMinutes(135)).toBe('2:15');
    expect(formatLegMinutes(45)).toBe('0:45');
    expect(parseLegMinutes(formatLegMinutes(5999))).toBe(5999);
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
  it('accepts whole minutes from 1 to 5999 and null', () => {
    expect(updateItemSchema.parse({ legMinutes: 135 })).toEqual({ legMinutes: 135 });
    expect(updateItemSchema.parse({ legMinutes: null })).toEqual({ legMinutes: null });
    for (const legMinutes of [0, 6000, 1.5, '135']) expect(updateItemSchema.safeParse({ legMinutes }).success).toBe(false);
  });

  it('takes the minutes the client shows per place of a route request', () => {
    const items = '00000000-0000-4000-8000-000000000001,00000000-0000-4000-8000-000000000002';
    expect(routeQuerySchema.parse({ items, minutes: '135,' }).minutes).toEqual([135, null]);
    expect(routeQuerySchema.safeParse({ items, minutes: '135' }).success).toBe(false);
    expect(routeQuerySchema.safeParse({ items, minutes: '0,' }).success).toBe(false);
    expect(routeQuerySchema.safeParse({ items, minutes: 'x,' }).success).toBe(false);
  });
});
