import { describe, expect, it } from 'vitest';
import { GAP_MAX, gapWeight, ROW, snake, STOP_WIDTH, TOP, TURN } from './snake';

/** A page wide enough for GAP_MAX between two stops, and some room. */
const WIDE = 2 * TURN + STOP_WIDTH + 1000;
const gaps = (layout: ReturnType<typeof snake>) => layout.points.slice(1).map((p, i) => Math.round(p.x - layout.points[i]!.x));

describe('gap weight', () => {
  it('grows with the days between two stops on a log scale, up to a year', () => {
    expect(gapWeight(0)).toBe(0);
    expect(gapWeight(-3)).toBe(0);
    const [week, month, quarter, half] = [7, 30, 91, 182].map(gapWeight);
    expect(week! < month! && month! < quarter! && quarter! < half! && half! < 1).toBe(true);
    // A month is not lost next to a year, as it would be on a straight scale.
    expect(month).toBeGreaterThan(0.35);
    expect(gapWeight(365)).toBe(1);
    expect(gapWeight(3000)).toBe(1);
  });
});

describe('snake', () => {
  it('puts stops as far apart as their weights say, between a stop’s width and GAP_MAX', () => {
    const layout = snake([0, 0, 1, 0.5], WIDE);
    expect(gaps(layout)).toEqual([STOP_WIDTH, GAP_MAX, Math.round((STOP_WIDTH + GAP_MAX) / 2)]);
    expect(layout.points.every((p) => p.row === 0)).toBe(true);
    expect(layout.height).toBe(TOP + ROW);
  });

  it('goes round the turn when a row is full and runs the next row back to the left', () => {
    // Room for the first stop and three more at the nearest distance.
    const width = 2 * TURN + 4 * STOP_WIDTH;
    const layout = snake([0, 0, 0, 0, 0, 0], width);
    expect(layout.points.map((p) => p.row)).toEqual([0, 0, 0, 0, 1, 1]);
    const [, , , d, e, f] = layout.points;
    // The second row starts under the end of the first and runs back.
    expect(e!.x).toBe(d!.x);
    expect(f!.x).toBe(e!.x - STOP_WIDTH);
    expect(e!.y - d!.y).toBe(ROW);
    expect(layout.height).toBe(TOP + 2 * ROW);
  });

  it('carries what is left of a long gap past the turn along the next row', () => {
    const run = 500;
    const layout = snake([0, 0, 0, 1], 2 * TURN + STOP_WIDTH + run);
    // Two near gaps, then a far one that runs past the row's end; the turn counts as the nearest distance.
    const left = 2 * STOP_WIDTH + GAP_MAX - run - STOP_WIDTH;
    expect(layout.points.map((p) => p.row)).toEqual([0, 0, 0, 1]);
    expect(layout.points[3]!.x).toBe(TURN + STOP_WIDTH / 2 + run - left);
  });

  it('gives a phone one stop a row, winding from side to side', () => {
    const layout = snake([0, 1, 0, 0.5], 360);
    expect(layout.points.map((p) => p.row)).toEqual([0, 1, 2, 3]);
    const [a, b, c] = layout.points;
    expect(b!.x).toBeGreaterThan(a!.x);
    expect(c!.x).toBe(a!.x);
  });

  it('draws straight lines in a row and a half ellipse at its end, outward on each side', () => {
    const layout = snake([0, 0, 0, 0, 0], 2 * TURN + 2 * STOP_WIDTH);
    expect(layout.points.map((p) => p.row)).toEqual([0, 0, 1, 1, 2]);
    expect(layout.path(0, 1)).not.toContain('A');
    // Right end: clockwise; left end: anticlockwise.
    expect(layout.path(1, 2)).toMatch(/ A \d+ 100 0 0 1 /);
    expect(layout.path(3, 4)).toMatch(/ A \d+ 100 0 0 0 /);
    expect(layout.path(2, 2)).toBe(`M ${layout.points[2]!.x} ${layout.points[2]!.y}`);
  });
});
