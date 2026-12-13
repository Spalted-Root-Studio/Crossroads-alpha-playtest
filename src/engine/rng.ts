// Seeded mulberry32. The state is a uint32 stored in GameState so games replay exactly.

export function nextUint32(state: number): [value: number, state: number] {
  const s = (state + 0x6d2b79f5) >>> 0;
  let t = s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return [(t ^ (t >>> 14)) >>> 0, s];
}

/** Integer in [0, n). */
export function randInt(state: number, n: number): [value: number, state: number] {
  if (!Number.isInteger(n) || n <= 0) throw new Error(`randInt: bad bound ${n}`);
  const [v, s] = nextUint32(state);
  return [Math.floor((v / 0x1_0000_0000) * n), s];
}

export function rollD20(state: number): [value: number, state: number] {
  const [v, s] = randInt(state, 20);
  return [v + 1, s];
}

/** Fisher–Yates shuffle returning a new array. */
export function shuffle<T>(items: readonly T[], state: number): [T[], number] {
  const out = items.slice();
  let s = state;
  for (let i = out.length - 1; i > 0; i--) {
    let j: number;
    [j, s] = randInt(s, i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return [out, s];
}
