import { describe, expect, it } from 'vitest';
import { MONOCHROME_STYLE } from './monochrome';
import muted from './muted.json';

type Rule = google.maps.MapTypeStyle;
const rule = (style: Rule[], featureType: string | undefined, elementType?: string) =>
  style.find((r) => r.featureType === featureType && r.elementType === elementType);
const colours = (style: Rule[]) => style.flatMap((r) => r.stylers.flatMap((s) => ('color' in s ? [s.color as string] : [])));

describe('map styles', () => {
  it.each([
    ['monochrome', MONOCHROME_STYLE],
    ['muted', muted as Rule[]],
  ])('%s: every rule is a JSON style rule with stylers', (_name, style) => {
    expect(style.length).toBeGreaterThan(0);
    for (const r of style) expect(Array.isArray(r.stylers) && r.stylers.length > 0).toBe(true);
    for (const colour of colours(style)) expect(colour).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('monochrome: greys only, no places and no icons', () => {
    for (const colour of colours(MONOCHROME_STYLE)) {
      expect(colour.slice(1, 3)).toBe(colour.slice(3, 5));
      expect(colour.slice(3, 5)).toBe(colour.slice(5, 7));
    }
    expect(rule(MONOCHROME_STYLE, 'poi')?.stylers).toEqual([{ visibility: 'off' }]);
    expect(rule(MONOCHROME_STYLE, undefined, 'labels.icon')?.stylers).toEqual([{ visibility: 'off' }]);
  });

  it('muted: fewer places, but sights stay clickable for adding them to the trip', () => {
    const style = muted as Rule[];
    expect(rule(style, 'poi.business')?.stylers).toEqual([{ visibility: 'off' }]);
    const sights = style.filter((r) => ['poi', 'poi.attraction', 'poi.park'].includes(r.featureType ?? ''));
    expect(sights.flatMap((r) => r.stylers)).not.toContainEqual({ visibility: 'off' });
  });
});
