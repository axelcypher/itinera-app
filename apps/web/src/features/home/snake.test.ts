import { describe, expect, it } from 'vitest';
import { ROW, SLOT_MIN, snake, TOP, TURN } from './snake';

describe('snake', () => {
  it('puts as many stops in a row as fit, at equal distances', () => {
    const wide = snake(10, 2 * TURN + 5 * SLOT_MIN + 20);
    expect(wide.cols).toBe(5);
    expect(wide.points.slice(0, 5).map((p) => Math.round(p.x - wide.points[0]!.x))).toEqual(
      [0, 1, 2, 3, 4].map((i) => Math.round(i * wide.slot)),
    );
    // A phone: one stop a row, winding from side to side.
    expect(snake(4, 360).cols).toBe(1);
    // Fewer stops than room: they share the whole width.
    const few = snake(2, 1200);
    expect(few.cols).toBe(2);
    expect(few.slot).toBe((1200 - 2 * TURN) / 2);
  });

  it('runs the rows by turns to the right and back to the left, one row height apart', () => {
    const layout = snake(7, 2 * TURN + 3 * SLOT_MIN);
    const [a, b, c, d, e, f, g] = layout.points;
    expect(layout.cols).toBe(3);
    expect(a!.x < b!.x && b!.x < c!.x).toBe(true);
    // The second row starts under the end of the first and runs back.
    expect(d!.x).toBe(c!.x);
    expect(d!.x > e!.x && e!.x > f!.x).toBe(true);
    expect(g!.x).toBe(f!.x);
    expect(d!.y - a!.y).toBe(ROW);
    expect(layout.height).toBe(TOP + 3 * ROW);
  });

  it('draws straight lines in a row and a half ellipse at its end, outward on each side', () => {
    const layout = snake(5, 2 * TURN + 2 * SLOT_MIN);
    expect(layout.path(0, 1)).not.toContain('A');
    // Right end: clockwise; left end: anticlockwise.
    expect(layout.path(1, 2)).toMatch(/ A \d+ 100 0 0 1 /);
    expect(layout.path(3, 4)).toMatch(/ A \d+ 100 0 0 0 /);
    expect(layout.path(2, 2)).toBe(`M ${layout.points[2]!.x} ${layout.points[2]!.y}`);
  });
});
