import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CORE_CHARACTERS,
  apply,
  cardPoints,
  createGame,
  inPlay,
  legalCommands,
  randInt,
  replay,
  type Command,
  type GameConfig,
} from '../src/engine';
import { roster } from './helpers';

function playout(config: GameConfig, botSeed: number, maxCommands = 3000) {
  let state = createGame(config);
  const commands: Command[] = [];
  let s = botSeed;
  while (!state.result && commands.length < maxCommands) {
    const legal = legalCommands(state);
    expect(legal.length, `stuck in phase ${state.phase}`).toBeGreaterThan(0);
    let i: number;
    [i, s] = randInt(s, legal.length);
    const cmd = legal[i]!;
    state = apply(state, cmd).state;
    commands.push(cmd);
    // Invariants.
    const spots = inPlay(state).map((c) => c.pos);
    expect(new Set(spots).size).toBe(spots.length);
    expect(spots.every((p) => p !== null)).toBe(true);
    for (const p of state.players) expect(p.score).toBe(p.claimed.reduce((t, c) => t + cardPoints(c), 0));
    const cards = state.stacks.reduce((t, st) => t + st.cards.length, 0) + state.players.reduce((t, p) => t + p.claimed.length, 0);
    if (state.turn > 0) expect(cards).toBe(3 * config.stackSize);
    expect(new Set(state.barriers.map((b) => b.seg)).size).toBe(state.barriers.length);
    expect(state.barriers.filter((barrier) => !barrier.temporary).length).toBeLessThanOrEqual(20);
    expect(state.barriers.filter((barrier) => barrier.temporary).length).toBeLessThanOrEqual(1);
    expect(state.barriers.length).toBeLessThanOrEqual(21);
  }
  return { state, commands };
}

describe('random playouts', () => {
  it('stay legal, keep invariants, finish and replay exactly', { timeout: 30_000 }, () => {
    let finished = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const config: GameConfig = {
        players: Array.from({ length: 2 + (seed % 5) }, (_, i) => `P${i}`),
        characters: roster(6 + (seed % 7)),
        stackSize: 3 + (seed % 13),
        seed,
        barrierCount: seed % 21,
      };
      const { state, commands } = playout(config, seed * 7919);
      if (state.result) finished++;
      expect(replay(config, commands)).toEqual(state);
    }
    // Uniform legal-command playouts may stall (endless Short Rests are legal, ruling 4).
    expect(finished).toBeGreaterThanOrEqual(8);
  });

  it('keeps ten-character games legal and replays them exactly', { timeout: 30_000 }, () => {
    let finished = 0;
    for (let seed = 41; seed <= 52; seed++) {
      const config: GameConfig = {
        players: Array.from({ length: 2 + (seed % 5) }, (_, index) => `P${index}`),
        characters: [...CORE_CHARACTERS],
        stackSize: 3 + (seed % 5),
        seed,
        barrierCount: seed % 6,
      };
      const { state, commands } = playout(config, seed * 7919, 3000);
      if (state.result) finished++;
      expect(replay(config, commands)).toEqual(state);
    }
    expect(finished).toBeGreaterThan(0);
  });
});

describe('engine purity', () => {
  it('uses no ambient randomness, clocks, DOM or Node APIs', () => {
    const dir = new URL('../src/engine/', import.meta.url);
    for (const f of readdirSync(dir)) {
      const src = readFileSync(new URL(f, dir), 'utf8');
      expect(src, f).not.toMatch(/Math\.random|Date\b|performance\.|document\.|window\.|from 'node:|require\(/);
    }
  });
});
