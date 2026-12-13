import { describe, expect, it } from 'vitest';
import { apply, legalCommands } from '../src/engine';
import { P, STACK, card, fixture, roster, run } from './helpers';

const activate = (characterId: string) => ({ type: 'activate', characterId }) as const;
const chars = roster(6, { c0: { action: 'test-attack', dc: 10 } });
const attack = (characterId: string, roll: number) => ({ type: 'action', target: { characterId }, roll }) as const;

describe('ability checks (Rulebook §Ability Checks)', () => {
  const base = () => fixture({ characters: chars, positions: { c0: P(2, 2), c1: P(4, 2) }, status: { c5: 'exhausted' } });

  it('requires legal targets chosen before rolling (ruling 5)', () => {
    const g = run(base(), activate('c0'));
    expect(legalCommands(g).some((c) => c.type === 'action')).toBe(false);
    expect(() => apply(g, attack('c1', 15))).toThrow(/target/);
    expect(legalCommands(g)).toContainEqual({ type: 'noAction' });
  });

  it('succeeds at or above the DC', () => {
    const g = run(base(), activate('c0'), { type: 'move', to: P(3, 2) }, attack('c1', 10));
    expect(g.characters.c1!.status).toBe('eliminated');
    expect(g.characters.c0!.status).toBe('exhausted');
  });

  it('fails below the DC, keeping earlier movement, and exhausts', () => {
    const g = run(base(), activate('c0'), { type: 'move', to: P(3, 2) }, attack('c1', 9));
    expect(g.characters.c1!.status).toBe('ready');
    expect(g.characters.c0).toMatchObject({ pos: P(3, 2), status: 'exhausted' });
  });

  it('the ordinary Move remains available after the Action', () => {
    const g = run(fixture({ characters: chars, positions: { c0: P(3, 2), c1: P(4, 2) } }), activate('c0'), attack('c1', 12));
    expect(g.phase).toBe('activation');
    const moved = run(g, { type: 'move', to: P(4, 2) });
    expect(moved.characters.c0!.pos).toBe(P(4, 2));
  });

  it('natural 20 succeeds regardless of DC, stays ready, grants a bonus move and Restore still happens', () => {
    const hard = roster(6, { c0: { action: 'test-attack', dc: 20 } });
    const s = run(fixture({ characters: hard, positions: { c0: P(3, 2), c1: P(4, 2) }, status: { c5: 'exhausted' } }), activate('c0'), attack('c1', 20));
    expect(s.characters.c1!.status).toBe('eliminated');
    expect(s.activation!.bonusMovePending).toBe(true);
    expect(legalCommands(s).every((c) => c.type === 'bonusMove')).toBe(true);
    // Confirmed ruling 26: the bonus move may be declined even though moves are available.
    expect(legalCommands(s)).toContainEqual({ type: 'bonusMove', to: null });
    const declined = run(s, { type: 'bonusMove', to: null });
    expect(declined.characters.c0!.pos).toBe(P(3, 2));
    expect(declined.activation!.bonusMovePending).toBe(false);
    const after = run(s, { type: 'bonusMove', to: P(2, 2) }, { type: 'move', to: P(2, 3) });
    expect(after.characters.c0).toMatchObject({ status: 'ready', pos: P(2, 3) });
    expect(after.phase).toBe('restore');
  });

  it('natural 20 bonus movement claims cards and is forfeited when blocked (ruling 6)', () => {
    const g = fixture({ characters: chars, positions: { c0: P(2, 3), c1: P(1, 3) }, stacks: [[card(9)], [card(2)], [card(3)]] });
    const after = run(g, activate('c0'), attack('c1', 20), { type: 'bonusMove', to: STACK.crown });
    expect(after.players[0]!.score).toBe(9);
    const boxed = fixture({ characters: chars, positions: { c1: P(1, 0) }, barriers: ['0-1', '0-9', '0-10'] });
    const b = run(boxed, activate('c0'), attack('c1', 20));
    expect(b.activation!.bonusMovePending).toBe(false);
    expect(b.log.some((e) => e.type === 'bonusForfeit')).toBe(true);
  });

  it('natural 1 reverses everything since activation, returns to start and exhausts', () => {
    const g = fixture({
      characters: chars,
      positions: { c0: P(2, 2), c1: P(4, 3) },
      stacks: [[card(5), card(13)], [card(2)], [card(3)]],
    });
    const mid = run(g, activate('c0'), { type: 'move', to: STACK.crown });
    expect(mid.players[0]!.score).toBe(10);
    const after = run(mid, attack('c1', 1));
    expect(after.players[0]).toMatchObject({ score: 0, claimed: [] });
    expect(after.stacks[0]!.cards).toEqual([card(5), card(13)]);
    expect(after.characters.c0).toMatchObject({ pos: P(2, 2), status: 'exhausted' });
    expect(after.characters.c1!.status).toBe('ready');
    expect(after.activation).toBeNull();
  });

  it('natural 1 also reverses a temporary barrier placed earlier in the activation', () => {
    const c = roster(6, { c0: { action: 'test-protect', dc: 8 } });
    const g = fixture({ characters: c });
    const placed = run(g, activate('c0'), { type: 'action', target: { seg: '0-1' }, roll: 15 });
    expect(placed.barriers).toHaveLength(1);
    const reversed = run(g, activate('c0'), { type: 'action', target: { seg: '0-1' }, roll: 1 });
    expect(reversed.barriers).toHaveLength(0);
  });

  it('uses the seeded d20 unless manual dice are enabled', () => {
    const g = run(base(), activate('c0'), { type: 'move', to: P(3, 2) });
    const auto = apply(g, { type: 'action', target: { characterId: 'c1' } });
    expect(auto.events.find((e) => e.type === 'check')!.data!.roll).toEqual(expect.any(Number));
    const noManual = { ...g, config: { ...g.config, manualDice: false } };
    expect(() => apply(noManual, attack('c1', 15))).toThrow(/Manual dice/);
    expect(() => apply(g, attack('c1', 21))).toThrow();
  });
});

describe('temporary barriers', () => {
  it('only one exists and it expires at the start of its activating player\'s next turn', () => {
    const c = roster(6, { c0: { action: 'test-protect', dc: 8 } });
    let g = run(fixture({ characters: c }), activate('c0'), { type: 'action', target: { seg: '0-1' }, roll: 10 }, { type: 'endActivation' });
    expect(g.barriers).toEqual([{ seg: '0-1', temporary: { creatorId: 'c0', player: 0 } }]);
    expect(g.currentPlayer).toBe(1);
    g = run(g, activate('c1'), { type: 'shortRest' }, { type: 'endActivation' }, { type: 'restore', characterId: 'c0' });
    expect(g.currentPlayer).toBe(0);
    expect(g.barriers).toEqual([]);
  });
});
