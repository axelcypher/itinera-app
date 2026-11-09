// The geometry of the start page's timeline: stops on a line that winds across the page like a snake,
// left to right, a U-turn down at the edge, right to left, and so on. The distance between two stops
// follows the time between them, within bounds: never closer than a stop's words are wide, never more
// than GAP_MAX apart.

/** Room at each side for the U-turns. */
export const TURN = 44;
/** How wide a stop's words are: the nearest two stops come. */
export const STOP_WIDTH = 168;
/** The farthest two stops lie apart (on a row wide enough), reached at YEAR_DAYS and beyond. */
export const GAP_MAX = 420;
/** From one row's line to the next one's. */
export const ROW = 200;
/** Room above the first row (for the "Heute" tag over a trip that is on). */
export const TOP = 36;
/** The height around each stop's dot; the line runs through its middle. */
export const DOT = 64;

const WEEK_DAYS = 7;
const YEAR_DAYS = 365;

/**
 * How far apart two stops lie for the days between them, from 0 (as near as they come) to 1 (as far):
 * on a log scale, so a week, a month and a quarter still look different while a year is the end of it.
 */
export function gapWeight(days: number): number {
  if (days <= 0) return 0;
  return Math.min(1, Math.log1p(days / WEEK_DAYS) / Math.log1p(YEAR_DAYS / WEEK_DAYS));
}

export interface SnakePoint {
  x: number;
  y: number;
  row: number;
}

export interface Snake {
  height: number;
  points: SnakePoint[];
  /** The line from stop `from` to stop `to` (from ≤ to), as an SVG path. */
  path: (from: number, to: number) => string;
  /** The line coming in at the start, and going on after the last stop (the time still to come). */
  lead: string;
  tail: string;
}

/**
 * Lays out stops whose distances to the stop before are `weights` (see gapWeight; the first one's is not
 * used). A stop that would run past the end of a row goes round the turn: the turn counts as the nearest
 * distance, and whatever is left of its gap carries on along the next row.
 */
export function snake(weights: number[], width: number): Snake {
  const inner = Math.max(width - 2 * TURN, STOP_WIDTH);
  // Where a stop's middle may be in a row, measured along the row's direction from its start.
  const run = inner - STOP_WIDTH;
  const longest = Math.min(GAP_MAX, Math.max(STOP_WIDTH, run));
  const gap = (weight: number) => STOP_WIDTH + (longest - STOP_WIDTH) * weight;

  let row = 0;
  let along = 0;
  const points = weights.map((weight, i): SnakePoint => {
    if (i > 0) {
      const next = along + gap(weight);
      if (next <= run) {
        along = next;
      } else {
        row += 1;
        along = Math.min(Math.max(next - run - STOP_WIDTH, 0), run);
      }
    }
    // Even rows run to the right, odd ones back to the left.
    const x = TURN + STOP_WIDTH / 2 + (row % 2 === 0 ? along : run - along);
    return { x, y: TOP + row * ROW + DOT / 2, row };
  });
  const edge = (r: number) => (r % 2 === 0 ? TURN + inner : TURN);

  const path = (from: number, to: number) => {
    const start = points[from];
    if (!start) return '';
    let d = `M ${start.x} ${start.y}`;
    for (let i = from; i < to; i++) {
      const p = points[i]!;
      const q = points[i + 1]!;
      if (q.row === p.row) {
        d += ` L ${q.x} ${q.y}`;
        continue;
      }
      // To the row's end, half an ellipse down outside the stops, and on along the next row.
      const x = edge(p.row);
      const clockwise = p.row % 2 === 0 ? 1 : 0;
      d += ` L ${x} ${p.y} A ${TURN - 8} ${ROW / 2} 0 0 ${clockwise} ${x} ${q.y} L ${q.x} ${q.y}`;
    }
    return d;
  };

  const first = points[0];
  const last = points.at(-1);
  return {
    height: TOP + (row + 1) * ROW,
    points,
    path,
    lead: first ? `M ${TURN / 2} ${first.y} L ${first.x} ${first.y}` : '',
    tail: last ? `M ${last.x} ${last.y} L ${edge(last.row) + (last.row % 2 === 0 ? TURN / 2 : -TURN / 2)} ${last.y}` : '',
  };
}
