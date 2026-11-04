import { describe, expect, it } from 'vitest';
import { isTransit, stayEnd, stayLabel } from './rules';

describe('place kinds', () => {
  const times = { startTime: '10:00', endTime: '11:30' };

  it('gives a transit station no stay, keeping its stored end out of sight', () => {
    expect(isTransit({ placeKind: 'transit' })).toBe(true);
    expect(isTransit({ placeKind: 'highlight' })).toBe(false);
    expect(stayEnd({ placeKind: 'transit', ...times })).toBeNull();
    expect(stayEnd({ placeKind: 'highlight', ...times })).toBe('11:30');
  });

  it('labels the planned time: a span, an open end, or the bare time of a transit station', () => {
    expect(stayLabel({ placeKind: 'normal', ...times })).toBe('10:00–11:30');
    expect(stayLabel({ placeKind: 'normal', startTime: '10:00', endTime: null })).toBe('ab 10:00');
    expect(stayLabel({ placeKind: 'transit', ...times })).toBe('10:00');
    expect(stayLabel({ placeKind: 'normal', startTime: null, endTime: '11:30' })).toBeNull();
  });
});
