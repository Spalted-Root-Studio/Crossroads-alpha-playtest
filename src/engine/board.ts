// Rulebook §Components: 9×9 intersections joined by orthogonal and diagonal segments.

export const SIZE = 9;
export const STARTER_SIZE = 7;
export type Pos = number;
/** Canonical segment id `"a-b"` with a < b. */
export type SegmentKey = string;
export type BoardMap = 'standard' | 'starter';

export function boardSizeForMap(map?: BoardMap): number {
  return map === 'starter' ? STARTER_SIZE : SIZE;
}

export const pos = (x: number, y: number, size = SIZE): Pos => y * size + x;
export const xy = (p: Pos, size = SIZE): [number, number] => [p % size, Math.floor(p / size)];
export const inBounds = (x: number, y: number, size = SIZE) => x >= 0 && y >= 0 && x < size && y < size;

export const DIRECTIONS: ReadonlyArray<readonly [number, number]> = [
  [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1],
];

const positionsBySize = new Map<number, readonly Pos[]>();

export function positionsForSize(size = SIZE): readonly Pos[] {
  let positions = positionsBySize.get(size);
  if (!positions) {
    positions = Array.from({ length: size * size }, (_, i) => i);
    positionsBySize.set(size, positions);
  }
  return positions;
}

export const ALL_POSITIONS = positionsForSize(SIZE);

export function neighbors(p: Pos, size = SIZE): Pos[] {
  const [x, y] = xy(p, size);
  const out: Pos[] = [];
  for (const [dx, dy] of DIRECTIONS) if (inBounds(x + dx, y + dy, size)) out.push(pos(x + dx, y + dy, size));
  return out;
}

export function isAdjacent(a: Pos, b: Pos, size = SIZE): boolean {
  const [ax, ay] = xy(a, size);
  const [bx, by] = xy(b, size);
  return a !== b && Math.abs(ax - bx) <= 1 && Math.abs(ay - by) <= 1;
}

export function segKey(a: Pos, b: Pos, size = SIZE): SegmentKey {
  if (!isAdjacent(a, b, size)) throw new Error(`No segment between ${a} and ${b}`);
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

export function isValidSegment(seg: string, size = SIZE): boolean {
  const m = /^(\d+)-(\d+)$/.exec(seg);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return a < b && b < size * size && isAdjacent(a, b, size);
}

const segmentsBySize = new Map<number, readonly SegmentKey[]>();

/** Every orthogonal and diagonal segment for a board size; crossing diagonals are distinct. */
export function segmentsForSize(size = SIZE): readonly SegmentKey[] {
  let segments = segmentsBySize.get(size);
  if (segments) return segments;
  const out = new Set<SegmentKey>();
  for (const p of positionsForSize(size)) {
    for (const n of neighbors(p, size)) out.add(segKey(p, n, size));
  }
  segments = [...out];
  segmentsBySize.set(size, segments);
  return segments;
}

/** All 272 segments on the standard board. */
export const ALL_SEGMENTS = segmentsForSize(SIZE);

/** Rulebook §Setup: an adjacent segment touches the character's intersection. */
export function incidentSegments(p: Pos, size = SIZE): SegmentKey[] {
  return neighbors(p, size).map((n) => segKey(p, n, size));
}

export function isPerimeterForSize(p: Pos, size: number): boolean {
  const [x, y] = xy(p, size);
  return x === 0 || y === 0 || x === size - 1 || y === size - 1;
}

export function isPerimeter(p: Pos): boolean {
  return isPerimeterForSize(p, SIZE);
}

const perimetersBySize = new Map<number, readonly Pos[]>();

export function perimeterForSize(size = SIZE): readonly Pos[] {
  let perimeter = perimetersBySize.get(size);
  if (!perimeter) {
    perimeter = positionsForSize(size).filter((p) => isPerimeterForSize(p, size));
    perimetersBySize.set(size, perimeter);
  }
  return perimeter;
}

export const PERIMETER = perimeterForSize(SIZE);

/** Intersections reachable from `from` using only segments for which `open` is true. */
export function reachable(from: Pos, open: (a: Pos, b: Pos) => boolean, size = SIZE): Set<Pos> {
  const seen = new Set<Pos>([from]);
  const queue = [from];
  while (queue.length) {
    const p = queue.shift()!;
    for (const n of neighbors(p, size)) {
      if (!seen.has(n) && open(p, n)) {
        seen.add(n);
        queue.push(n);
      }
    }
  }
  return seen;
}

/** Intersections strictly between a and b on a straight orthogonal/diagonal line, or null if not on one. */
export function straightLine(a: Pos, b: Pos, size = SIZE): Pos[] | null {
  if (a === b) return null;
  const [ax, ay] = xy(a, size);
  const [bx, by] = xy(b, size);
  const dx = bx - ax;
  const dy = by - ay;
  if (dx !== 0 && dy !== 0 && Math.abs(dx) !== Math.abs(dy)) return null;
  const steps = Math.max(Math.abs(dx), Math.abs(dy));
  const sx = Math.sign(dx);
  const sy = Math.sign(dy);
  const path: Pos[] = [];
  for (let i = 1; i < steps; i++) path.push(pos(ax + sx * i, ay + sy * i, size));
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
  size = SIZE,
): boolean {
  const between = straightLine(a, b, size);
  if (!between) return false;
  const chain = [a, ...between, b];
  for (let i = 0; i + 1 < chain.length; i++) if (isBlocked(segKey(chain[i]!, chain[i + 1]!, size))) return false;
  return between.every((p) => !isOccupied(p));
}
