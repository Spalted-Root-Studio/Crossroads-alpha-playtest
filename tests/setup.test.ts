import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STACK_POSITIONS,
  PLAYTEST_RULESET,
  RULEBOOK,
  apply,
  createGame,
  isPerimeter,
  legalCommands,
  pos,
  segKey,
  setupRoutesOk,
  type GameConfig,
  type PassiveId,
} from '../src/engine';
import { fixture, roster, run } from './helpers';

const base = (o: Partial<GameConfig> = {}): GameConfig => ({
  players: ['A', 'B', 'C'],
  characters: roster(8),
  stackSize: 5,
  seed: 123,
  ...o,
});

describe('rulebook version', () => {
  it('records the rulebook revision that matches the file in the repo', () => {
    const g = createGame(base());
    expect(g.rulebook).toEqual(RULEBOOK);
    expect(g.playtestRuleset).toEqual(PLAYTEST_RULESET);
    const content = readFileSync(new URL('../rulebook/src/crossroads.html', import.meta.url));
    const blob = createHash('sha1').update(`blob ${content.length}\0`).update(content).digest('hex');
    expect(blob, 'rulebook changed: re-reconcile the engine and update RULEBOOK').toBe(RULEBOOK.blob);
  });
});

describe('config limits (ruling 21)', () => {
  it.each([
    ['1 player', { players: ['A'] }],
    ['7 players', { players: ['A', 'B', 'C', 'D', 'E', 'F', 'G'] }],
    ['5 characters', { characters: roster(5) }],
    ['13 characters', { characters: Array.from({ length: 13 }, (_, i) => ({ id: `x${i}`, name: `X${i}` })) }],
    ['stack of 2', { stackSize: 2 }],
    ['stack of 16', { stackSize: 16 }],
    ['perimeter stack', { stackPositions: [pos(0, 4), pos(5, 3), pos(4, 5)] as [number, number, number] }],
    ['unknown action', { characters: roster(6, { c0: { action: 'nope', dc: 10 } }) }],
    ['unknown passive', { characters: roster(6, { c0: { passives: ['nope' as PassiveId] } }) }],
    ['duplicate passive', { characters: roster(6, { c0: { passives: ['trade', 'trade'] } }) }],
  ])('rejects %s', (_, o) => {
    expect(() => createGame(base(o as Partial<GameConfig>))).toThrow();
  });

  it('accepts the extremes', () => {
    expect(() => createGame(base({ players: ['A', 'B'], characters: roster(12), stackSize: 15 }))).not.toThrow();
    expect(() => createGame(base({ players: ['1', '2', '3', '4', '5', '6'], characters: roster(6), stackSize: 3 }))).not.toThrow();
  });
});

describe('setup (Rulebook §Setup)', () => {
  it('auto-places characters on distinct perimeter intersections away from the default stacks', () => {
    const g = createGame(base());
    expect(g.stacks.map((s) => s.pos)).toEqual(DEFAULT_STACK_POSITIONS);
    const spots = Object.values(g.characters).map((c) => c.pos!);
    expect(new Set(spots).size).toBe(8);
    expect(spots.every(isPerimeter)).toBe(true);
  });

  it('rolls a d20 for barriers, recorded as the non-temporary cap', () => {
    for (let seed = 0; seed < 30; seed++) {
      const g = createGame(base({ seed }));
      expect(g.phase).toBe('placeBarriers');
      expect(g.barrierCap).toBeGreaterThanOrEqual(1);
      expect(g.barrierCap).toBeLessThanOrEqual(20);
      expect(g.barriersToPlace).toBe(g.barrierCap);
    }
  });

  it('players place barriers clockwise, then stacks are dealt and turns begin', () => {
    let g = createGame(base({ barrierCount: 2 }));
    const first = g.setupPlayer;
    g = run(g, { type: 'placeBarrier', seg: segKey(pos(0, 4), pos(1, 4)) });
    expect(g.setupPlayer).toBe((first + 1) % 3);
    g = run(g, { type: 'placeBarrier', seg: segKey(pos(1, 4), pos(2, 4)) });
    expect(g.phase).toBe('turn');
    // Confirmed ruling 24: the player who started barrier placement takes the first turn.
    expect(g.firstPlayer).toBe(first);
    expect(g.currentPlayer).toBe(first);
    expect(g.turn).toBe(1);
    expect(g.stacks.map((s) => s.cards.length)).toEqual([5, 5, 5]);
    expect(g.deck).toHaveLength(52 - 15);
  });

  it('rejects stacking a barrier on an occupied segment but allows both crossing diagonals (ruling 8, 13)', () => {
    let g = createGame(base({ barrierCount: 3 }));
    const a = segKey(pos(1, 1), pos(2, 2));
    g = run(g, { type: 'placeBarrier', seg: a });
    expect(() => apply(g, { type: 'placeBarrier', seg: a })).toThrow(/only one barrier/);
    g = run(g, { type: 'placeBarrier', seg: segKey(pos(2, 1), pos(1, 2)) });
    expect(g.barriers).toHaveLength(2);
  });

  it('allows walling in a character while another still reaches every stack (ruling 28)', () => {
    const g0 = createGame({
      ...base({ characters: roster(6), barrierCount: 20 }),
      characterPlacement: { c0: pos(0, 0), c1: pos(2, 0), c2: pos(8, 0), c3: pos(0, 8), c4: pos(8, 8), c5: pos(0, 2) },
    });
    const corner = [pos(1, 0), pos(0, 1), pos(1, 1)].map((p) => segKey(pos(0, 0), p));
    const g = run(g0, ...corner.map((seg) => ({ type: 'placeBarrier', seg }) as const));
    expect(g.barriers.map((b) => b.seg)).toEqual(corner);
  });

  it('rejects a barrier that cuts every character off from a stack', () => {
    const crown = pos(3, 3);
    const ring = [pos(2, 2), pos(3, 2), pos(4, 2), pos(2, 3), pos(4, 3), pos(2, 4), pos(3, 4), pos(4, 4)].map((p) => segKey(crown, p));
    let g = createGame(base({ barrierCount: 20 }));
    g = run(g, ...ring.slice(0, 7).map((seg) => ({ type: 'placeBarrier', seg }) as const));
    expect(() => apply(g, { type: 'placeBarrier', seg: ring[7]! })).toThrow(/route/);
    expect(legalCommands(g).some((c) => c.type === 'placeBarrier' && c.seg === ring[7])).toBe(false);
  });

  it('counts only barriers when checking routes; characters do not block (ruling 28)', () => {
    const crown = pos(3, 3);
    const ring = [pos(3, 2), pos(4, 2), pos(2, 3), pos(4, 3), pos(2, 4), pos(3, 4), pos(4, 4)].map((p) => segKey(crown, p));
    // The crown's only open neighbour, (2,2), is occupied, yet the route still counts.
    const g = fixture({ positions: { c1: pos(2, 2) }, barriers: ring });
    expect(setupRoutesOk(g)).toBe(true);
    expect(setupRoutesOk(g, segKey(crown, pos(2, 2)))).toBe(false);
  });

  it('supports manual clockwise character placement', () => {
    let g = createGame(base({ characterPlacement: 'manual', barrierCount: 0 }));
    expect(g.phase).toBe('placeCharacters');
    const first = g.setupPlayer;
    expect(() => apply(g, { type: 'placeCharacter', characterId: 'c0', pos: pos(4, 4) })).toThrow(/perimeter/);
    g = run(g, { type: 'placeCharacter', characterId: 'c0', pos: pos(0, 0) });
    expect(g.setupPlayer).toBe((first + 1) % 3);
    expect(() => apply(g, { type: 'placeCharacter', characterId: 'c1', pos: pos(0, 0) })).toThrow(/occupied/);
    for (let i = 1; i < 8; i++) g = run(g, { type: 'placeCharacter', characterId: `c${i}`, pos: pos(i, 0) });
    expect(g.phase).toBe('turn');
  });

  it('is deterministic for a seed', () => {
    expect(createGame(base())).toEqual(createGame(base()));
    expect(createGame(base({ seed: 1 })).characters).not.toEqual(createGame(base({ seed: 2 })).characters);
  });
});
