import { describe, expect, it } from 'vitest';
import { ALL_POSITIONS, ALL_SEGMENTS, PERIMETER, lineOfSight, neighbors, pos, segKey, straightLine } from '../src/engine';

describe('board graph (Rulebook §Components)', () => {
  it('has 81 intersections, 32 on the perimeter and 272 segments', () => {
    expect(ALL_POSITIONS).toHaveLength(81);
    expect(PERIMETER).toHaveLength(32);
    expect(ALL_SEGMENTS).toHaveLength(2 * 9 * 8 + 2 * 8 * 8);
  });

  it('connects orthogonally and diagonally', () => {
    expect(neighbors(pos(0, 0)).sort((a, b) => a - b)).toEqual([pos(1, 0), pos(0, 1), pos(1, 1)].sort((a, b) => a - b));
    expect(neighbors(pos(4, 4))).toHaveLength(8);
  });

  it('treats crossing diagonals as separate segments (ruling 8)', () => {
    expect(segKey(pos(0, 0), pos(1, 1))).not.toBe(segKey(pos(1, 0), pos(0, 1)));
    expect(segKey(pos(1, 1), pos(0, 0))).toBe(segKey(pos(0, 0), pos(1, 1)));
    expect(() => segKey(pos(0, 0), pos(2, 0))).toThrow();
  });
});

describe('line of sight (Rulebook §Line of Sight)', () => {
  const none = () => false;
  it('requires a straight orthogonal or diagonal line', () => {
    expect(straightLine(pos(0, 0), pos(2, 1))).toBeNull();
    expect(lineOfSight(pos(0, 0), pos(4, 4), none, none)).toBe(true);
    expect(lineOfSight(pos(0, 0), pos(2, 1), none, none)).toBe(false);
  });

  it('is blocked by a barrier on any segment of the line', () => {
    const blocked = new Set([segKey(pos(2, 0), pos(3, 0))]);
    expect(lineOfSight(pos(0, 0), pos(5, 0), (s) => blocked.has(s), none)).toBe(false);
  });

  it('is blocked by another character but not by the endpoints themselves (ruling 11)', () => {
    const occupied = new Set([pos(0, 0), pos(2, 2), pos(4, 4)]);
    const occ = (p: number) => occupied.has(p);
    expect(lineOfSight(pos(0, 0), pos(2, 2), none, occ)).toBe(true);
    expect(lineOfSight(pos(0, 0), pos(4, 4), none, occ)).toBe(false);
  });
});
