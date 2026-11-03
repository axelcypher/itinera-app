import { describe, expect, it } from 'vitest';
import { DAY_COLORS, dayColors, readableColor, schemeColors } from './colors';
import { NO_LODGING_LEG_CHOICE } from './lodging';
import type { Section } from './types';

const day = (id: string, date: string, overrides: Partial<Section> = {}): Section => ({
  id,
  type: 'day',
  title: '',
  subtitle: '',
  date,
  stageTitle: null,
  color: null,
  stageScheme: null,
  position: 0,
  travelMode: 'WALK',
  items: [],
  startLeg: NO_LODGING_LEG_CHOICE,
  endLeg: NO_LODGING_LEG_CHOICE,
  ...overrides,
});

const lightness = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  return (Math.max(r, g, b) + Math.min(r, g, b)) / 2;
};

describe('dayColors', () => {
  it('takes the palette in order, a day’s own colour first', () => {
    const days = [day('a', '2026-05-01'), day('b', '2026-05-02', { color: '#123456' }), day('c', '2026-05-03')];
    const list: Section = { ...day('l', ''), type: 'list', date: null };
    expect([...dayColors([list, ...days])]).toEqual([
      ['a', DAY_COLORS[0]],
      ['b', '#123456'],
      ['c', DAY_COLORS[2]],
    ]);
  });

  it('colours a stage’s days in its scheme from its first day’s colour, own colours still first', () => {
    const days = [
      day('a', '2026-05-01'),
      day('b', '2026-05-02', { stageTitle: 'Tokio', stageScheme: 'shades', color: '#2f80ed' }),
      day('c', '2026-05-03'),
      day('d', '2026-05-04', { color: '#ff0000' }),
      day('e', '2026-05-05', { stageTitle: 'Kyoto' }),
    ];
    const colors = dayColors(days);
    expect(colors.get('a')).toBe(DAY_COLORS[0]);
    expect(colors.get('d')).toBe('#ff0000');
    // The first day keeps the stage's colour; the next is a shade of it.
    expect(colors.get('b')).toBe('#2f80ed');
    expect(colors.get('c')).not.toBe('#2f80ed');
    // A stage without a scheme takes the palette.
    expect(colors.get('e')).toBe(DAY_COLORS[4]);
  });
});

describe('schemeColors', () => {
  it('steps shades and harmonies, never too light for white numbers', () => {
    const shades = schemeColors('#f2994a', 'shades', 5);
    expect(shades).toHaveLength(5);
    expect(new Set(shades).size).toBe(5);
    // The palette's orange itself first, then shades no lighter than it.
    expect(shades[0]).toBe('#f2994a');
    for (const color of shades) expect(lightness(color)).toBeLessThanOrEqual(0.63);
    const harmony = schemeColors('#27ae60', 'harmony', 4);
    expect(harmony).toHaveLength(4);
    expect(new Set(harmony).size).toBe(4);
    for (const color of [...shades, ...harmony]) expect(color).toMatch(/^#[0-9a-f]{6}$/);
    expect(lightness(schemeColors('#ffffff', 'shades', 1)[0]!)).toBeCloseTo(0.62, 2);
  });

  it('keeps the shades of a long stage apart, from a light colour or one of the palette', () => {
    for (const base of ['#ffcc66', '#90caf9', '#f75940', '#f2994a', '#2e7d32']) {
      const levels = schemeColors(base, 'shades', 6)
        .map(lightness)
        .sort((a, b) => a - b);
      for (let i = 1; i < levels.length; i++) expect(levels[i]! - levels[i - 1]!, base).toBeGreaterThanOrEqual(0.025);
    }
  });

  it('keeps harmonies of a long stage near the colour', () => {
    const hue = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
      return (Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b) * 180) / Math.PI;
    };
    const colors = schemeColors('#2f80ed', 'harmony', 10);
    expect(new Set(colors).size).toBe(10);
    for (const color of colors) {
      const turn = Math.abs(((hue(color) - hue('#2f80ed') + 540) % 360) - 180);
      expect(turn).toBeLessThanOrEqual(70);
    }
  });

  it('darkens an own colour too light for white numbers', () => {
    expect(lightness(readableColor('#ffcc66'))).toBeLessThanOrEqual(0.63);
    for (const color of DAY_COLORS) expect(readableColor(color)).toBe(color);
    expect(readableColor('#2F80ED')).toBe('#2f80ed');
    expect(dayColors([day('a', '2026-05-01', { color: '#ffcc66' })]).get('a')).toBe(readableColor('#ffcc66'));
  });
});
