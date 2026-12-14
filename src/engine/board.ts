// Rulebook §Components: 9×9 intersections joined by orthogonal and diagonal segments.

export const SIZE = 9;
export type Pos = number;
/** Canonical segment id `"a-b"` with a < b. */
export type SegmentKey = string;

export const pos = (x: number, y: number): Pos => y * SIZE + x;
export const xy = (p: Pos): [number, number] => [p % SIZE, Math.floor(p / SIZE)];
export const inBounds = (x: number, y: number) => x >= 0 && y >= 0 && x < SIZE && y < SIZE;

export const DIRECTIONS: ReadonlyArray<readonly [number, number]> = [
  [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1],
];

export const ALL_POSITIONS: readonly Pos[] = Array.from({ length: SIZE * SIZE }, (_, i) => i);

export function neighbors(p: Pos): Pos[] {
  const [x, y] = xy(p);
  const out: Pos[] = [];
  for (const [dx, dy] of DIRECTIONS) if (inBounds(x + dx, y + dy)) out.push(pos(x + dx, y + dy));
  return out;
}

export function isAdjacent(a: Pos, b: Pos): boolean {
  const [ax, ay] = xy(a);
  const [bx, by] = xy(b);
  return a !== b && Math.abs(ax - bx) <= 1 && Math.abs(ay - by) <= 1;
}

export function segKey(a: Pos, b: Pos): SegmentKey {
  if (!isAdjacent(a, b)) throw new Error(`No segment between ${a} and ${b}`);
  return a < b ? `${a}-${b}` : `${b}-${a}`;
}

export function segEnds(seg: SegmentKey): [Pos, Pos] {
  const [a, b] = seg.split('-').map(Number);
  return [a!, b!];
}

/** Druid barrier adjacency: two segments are adjacent only when they share an intersection. */
export function segmentsShareIntersection(a: SegmentKey, b: SegmentKey): boolean {
  if (a === b) return false;
  const [a0, a1] = segEnds(a);
  const [b0, b1] = segEnds(b);
  return a0 === b0 || a0 === b1 || a1 === b0 || a1 === b1;
}

export function isValidSegment(seg: string): boolean {
  const m = /^(\d+)-(\d+)$/.exec(seg);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return a < b && b < SIZE * SIZE && isAdjacent(a, b);
}

/** All 272 segments; crossing diagonals are distinct segments. */
export const ALL_SEGMENTS: readonly SegmentKey[] = (() => {
  const out = new Set<SegmentKey>();
  for (const p of ALL_POSITIONS) for (const n of neighbors(p)) out.add(segKey(p, n));
  return [...out];
})();

/** Rulebook §Setup: an adjacent segment touches the character's intersection. */
export function incidentSegments(p: Pos): SegmentKey[] {
  return neighbors(p).map((n) => segKey(p, n));
}

export function isPerimeter(p: Pos): boolean {
  const [x, y] = xy(p);
  return x === 0 || y === 0 || x === SIZE - 1 || y === SIZE - 1;
}

export const PERIMETER: readonly Pos[] = ALL_POSITIONS.filter(isPerimeter);

/** Intersections reachable from `from` using only segments for which `open` is true. */
export function reachable(from: Pos, open: (a: Pos, b: Pos) => boolean): Set<Pos> {
  const seen = new Set<Pos>([from]);
  const queue = [from];
  while (queue.length) {
    const p = queue.shift()!;
    for (const n of neighbors(p)) {
      if (!seen.has(n) && open(p, n)) {
        seen.add(n);
        queue.push(n);
      }
    }
  }
  return seen;
}

/** Intersections strictly between a and b on a straight orthogonal/diagonal line, or null if not on one. */
export function straightLine(a: Pos, b: Pos): Pos[] | null {
  if (a === b) return null;
  const [ax, ay] = xy(a);
  const [bx, by] = xy(b);
  const dx = bx - ax;
  const dy = by - ay;
  if (dx !== 0 && dy !== 0 && Math.abs(dx) !== Math.abs(dy)) return null;
  const steps = Math.max(Math.abs(dx), Math.abs(dy));
  const sx = Math.sign(dx);
  const sy = Math.sign(dy);
  const path: Pos[] = [];
  for (let i = 1; i < steps; i++) path.push(pos(ax + sx * i, ay + sy * i));
  return path;
}

/**
 * Rulebook §Line of Sight: a single straight line not interrupted by a barrier or another
 * character. The endpoints never block (the target does not block itself).
 */
export function lineOfSight(
  a: Pos,
  b: Pos,
  isBlocked: (seg: SegmentKey) => boolean,
  isOccupied: (p: Pos) => boolean,
): boolean {
  const between = straightLine(a, b);
  if (!between) return false;
  const chain = [a, ...between, b];
  for (let i = 0; i + 1 < chain.length; i++) if (isBlocked(segKey(chain[i]!, chain[i + 1]!))) return false;
  return between.every((p) => !isOccupied(p));
}
