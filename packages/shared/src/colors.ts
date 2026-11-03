import { dayGroups } from './stages';
import type { Section } from './types';

// The colours of the days: one each, in the spirit of Wanderlog's map. A day can have its own colour;
// a stage can colour its days in a scheme (shades of one colour, or colours that go together); the
// rest take the palette in order. All are dark enough for white numbers on the map's markers (own
// colours are darkened where they are not).

/** The palette days take in order, and the swatches offered for a day's own colour. */
export const DAY_COLORS = [
  '#f75940',
  '#2f80ed',
  '#27ae60',
  '#9b51e0',
  '#f2994a',
  '#e0457b',
  '#00a3a3',
  '#5b6ee1',
  '#b5832a',
  '#d64545',
  '#2e7d32',
  '#6d4c41',
] as const;

/** How a stage colours its days: shades of its colour, or colours that go together with it. */
export const STAGE_SCHEMES = ['shades', 'harmony'] as const;
export type StageScheme = (typeof STAGE_SCHEMES)[number];

/** A colour as the API takes it: #rrggbb. */
export const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/** Markers carry white numbers: no colour lighter than this (HSL lightness). */
const MAX_LIGHTNESS = 0.55;
const MIN_LIGHTNESS = 0.26;
/** An own colour may be as light as the palette's lightest (its orange), no lighter. */
const MAX_OWN_LIGHTNESS = 0.62;

interface Hsl {
  h: number;
  s: number;
  l: number;
}

function toHsl(hex: string): Hsl {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s, l };
}

function toHex({ h, s, l }: Hsl): string {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return `#${[0, 8, 4]
    .map((n) =>
      Math.round(f(n) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

const clampLightness = (l: number) => Math.min(MAX_LIGHTNESS, Math.max(MIN_LIGHTNESS, l));

/**
 * The colours of a stage's days in a scheme, from its colour. The first day keeps the colour itself
 * (no lighter than an own colour may be). Shades spread over the whole readable lightness range, the
 * colour taking the step nearest to it, so even a long stage's days stay apart. Harmony steps the hue
 * to either side (neighbours on the colour wheel, within ±60°), alternating a little lighter and darker.
 */
export function schemeColors(base: string, scheme: StageScheme, count: number): string[] {
  const hsl = toHsl(base);
  const own = { ...hsl, l: Math.min(MAX_OWN_LIGHTNESS, Math.max(MIN_LIGHTNESS, hsl.l)) };
  if (count <= 1) return [toHex(own)];
  if (scheme === 'shades') {
    const steps = Array.from({ length: count }, (_, i) => MIN_LIGHTNESS + ((MAX_LIGHTNESS - MIN_LIGHTNESS) * i) / (count - 1));
    const nearest = steps.reduce((best, l, i) => (Math.abs(l - own.l) < Math.abs(steps[best]! - own.l) ? i : best), 0);
    return [toHex(own), ...steps.filter((_, i) => i !== nearest).map((l) => toHex({ ...hsl, l }))];
  }
  // 0, +step, −step, +2·step …: alternating around the colour, every other one a little lighter.
  const step = Math.min(28, 120 / (count - 1));
  return Array.from({ length: count }, (_, i) => {
    const turn = Math.ceil(i / 2) * step * (i % 2 === 1 ? 1 : -1);
    const l = i === 0 ? own.l : clampLightness(own.l + (i % 2 === 1 ? 0.06 : -0.06));
    return toHex({ h: (hsl.h + turn + 360) % 360, s: hsl.s, l });
  });
}

/** A colour as shown on the map: an own colour too light for white numbers is darkened. */
export function readableColor(hex: string): string {
  const hsl = toHsl(hex);
  return hsl.l > MAX_OWN_LIGHTNESS ? toHex({ ...hsl, l: MAX_OWN_LIGHTNESS }) : hex.toLowerCase();
}

/**
 * Each day's colour by its section id: its own colour, else its stage's scheme (from the stage's
 * first day's colour, which is the scheme's base), else the palette by its place among the days.
 * Own colours too light for white numbers are darkened (see readableColor).
 */
export function dayColors(sections: readonly Section[]): Map<string, string> {
  const days = sections.filter((s) => s.type === 'day');
  const palette = (day: Section) => DAY_COLORS[days.indexOf(day) % DAY_COLORS.length]!;
  const colors = new Map<string, string>();
  for (const { stage, days: groupDays } of dayGroups(days)) {
    const first = groupDays[0]!;
    const scheme = stage ? first.stageScheme : null;
    const derived = scheme ? schemeColors(first.color ?? palette(first), scheme, groupDays.length) : null;
    // In a scheme, the first day's colour is the scheme's base, which its first step keeps.
    groupDays.forEach((day, i) => {
      const own = derived && i === 0 ? null : day.color;
      colors.set(day.id, own ? readableColor(own) : (derived?.[i] ?? palette(day)));
    });
  }
  return colors;
}
