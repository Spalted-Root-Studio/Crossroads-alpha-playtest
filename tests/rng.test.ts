import { describe, expect, it } from 'vitest';
import { rollD20, shuffle } from '../src/engine';

describe('seeded RNG', () => {
  it('is deterministic and covers 1–20 for d20', () => {
    const seen = new Set<number>();
    let s = 42;
    const first: number[] = [];
    for (let i = 0; i < 2000; i++) {
      let v: number;
      [v, s] = rollD20(s);
      seen.add(v);
      if (i < 5) first.push(v);
    }
    expect([...seen].sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    let t = 42;
    const again = Array.from({ length: 5 }, () => {
      let v: number;
      [v, t] = rollD20(t);
      return v;
    });
    expect(again).toEqual(first);
  });

  it('shuffles to a permutation without mutating input', () => {
    const items = Array.from({ length: 52 }, (_, i) => i);
    const [out] = shuffle(items, 7);
    expect(out).not.toEqual(items);
    expect([...out].sort((a, b) => a - b)).toEqual(items);
    expect(shuffle(items, 7)[0]).toEqual(out);
  });
});
