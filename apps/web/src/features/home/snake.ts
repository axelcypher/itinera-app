// The geometry of the start page's timeline: stops at equal distances on a line that winds across the
// page like a snake, left to right, a U-turn down at the edge, right to left, and so on.

/** Room at each side for the U-turns. */
export const TURN = 44;
/** The narrowest a stop gets before the row takes one stop fewer. */
export const SLOT_MIN = 176;
/** From one row's line to the next one's. */
export const ROW = 200;
/** Room above the first row (for the "Heute" tag over a trip that is on). */
export const TOP = 36;
/** The height around each stop's dot; the line runs through its middle. */
export const DOT = 64;

export interface SnakePoint {
  x: number;
  y: number;
  row: number;
}

export interface Snake {
  /** Stops per row and the width each takes. */
  cols: number;
  slot: number;
  height: number;
  points: SnakePoint[];
  /** The line from stop `from` to stop `to` (from ≤ to), as an SVG path. */
  path: (from: number, to: number) => string;
  /** The line coming in at the start, and going on after the last stop (the time still to come). */
  lead: string;
  tail: string;
}

export function snake(count: number, width: number): Snake {
  const inner = Math.max(width - 2 * TURN, 120);
  const cols = Math.max(1, Math.min(count, Math.floor(inner / SLOT_MIN)));
  const slot = inner / cols;
  const rows = Math.max(1, Math.ceil(count / cols));
  const points = Array.from({ length: count }, (_, i): SnakePoint => {
    const row = Math.floor(i / cols);
    const col = i % cols;
    // Even rows run to the right, odd ones back to the left.
    const x = TURN + slot * ((row % 2 === 0 ? col : cols - 1 - col) + 0.5);
    return { x, y: TOP + row * ROW + DOT / 2, row };
  });
  const edge = (row: number) => (row % 2 === 0 ? TURN + inner : TURN);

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
  const last = points[count - 1];
  return {
    cols,
    slot,
    height: TOP + rows * ROW,
    points,
    path,
    lead: first ? `M ${TURN / 2} ${first.y} L ${first.x} ${first.y}` : '',
    tail: last ? `M ${last.x} ${last.y} L ${edge(last.row) + (last.row % 2 === 0 ? TURN / 2 : -TURN / 2)} ${last.y}` : '',
  };
}
