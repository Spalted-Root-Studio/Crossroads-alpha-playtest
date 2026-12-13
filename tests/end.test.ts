import { describe, expect, it } from 'vitest';
import { apply, computeResult, legalCommands } from '../src/engine';
import { P, STACK, card, fixture, roster, run } from './helpers';

const activate = (characterId: string) => ({ type: 'activate', characterId }) as const;
const attacker = roster(6, { c0: { action: 'test-attack', dc: 10 } });
const lastCard = { stacks: [[card(9)], [], []] };

describe('game end: no cards (Rulebook §Game End)', () => {
  it('ends immediately when the last card is claimed and no Action is pending', () => {
    const g = run(fixture({ positions: { c0: P(2, 2) }, ...lastCard }), activate('c0'), { type: 'move', to: STACK.crown });
    expect(g.phase).toBe('gameOver');
    expect(g.result).toEqual({ reason: 'noCards', winners: [0] });
    expect(legalCommands(g)).toEqual([]);
    expect(() => apply(g, { type: 'shortRest' })).toThrow(/over/);
  });

  it('ends immediately when the Action was already taken before the emptying Move', () => {
    const g = fixture({ characters: attacker, positions: { c0: P(2, 2), c1: P(1, 1) }, ...lastCard });
    const over = run(g, activate('c0'), { type: 'action', target: { characterId: 'c1' }, roll: 5 }, { type: 'move', to: STACK.crown });
    expect(over.result?.reason).toBe('noCards');
  });

  describe('provisional end while an Action is pending (ruling 6)', () => {
    const pending = () =>
      run(fixture({ characters: attacker, positions: { c0: P(2, 2), c1: P(3, 4) }, ...lastCard }), activate('c0'), {
        type: 'move',
        to: STACK.crown,
      });

    it('waits for the Action', () => {
      const g = pending();
      expect(g.result).toBeNull();
      expect(g.provisionalEnd).toBe(true);
      expect(legalCommands(g)).toContainEqual({ type: 'action', target: { characterId: 'c1' } });
    });

    it('a failed or successful Action confirms the end', () => {
      expect(run(pending(), { type: 'action', target: { characterId: 'c1' }, roll: 4 }).result?.reason).toBe('noCards');
      const success = run(pending(), { type: 'action', target: { characterId: 'c1' }, roll: 15 });
      expect(success.result?.reason).toBe('noCards');
      expect(success.characters.c1!.status).toBe('eliminated');
    });

    it('choosing Dash or Short Rest instead confirms the end', () => {
      expect(run(pending(), { type: 'shortRest' }).result?.reason).toBe('noCards');
    });

    it('a natural 1 reverses the provisional end and play continues', () => {
      const g = run(pending(), { type: 'action', target: { characterId: 'c1' }, roll: 1 });
      expect(g.result).toBeNull();
      expect(g.provisionalEnd).toBe(false);
      expect(g.stacks[0]!.cards).toEqual([card(9)]);
      expect(g.players[0]!.score).toBe(0);
      expect(g.characters.c0).toMatchObject({ pos: P(2, 2), status: 'exhausted' });
      expect(g.currentPlayer).toBe(1);
    });
  });
});

describe('game end: characters (Rulebook §Game End, ruling 20)', () => {
  it('ends immediately when no characters remain', () => {
    const c = roster(6, { c0: { action: 'test-cataclysm', dc: 5 } });
    const g = run(fixture({ characters: c }), activate('c0'), { type: 'action', target: {}, roll: 10 });
    expect(g.result?.reason).toBe('noCharacters');
  });

  const duel = () =>
    fixture({
      characters: attacker,
      positions: { c0: P(2, 2), c1: P(3, 2) },
      status: { c2: 'eliminated', c3: 'eliminated', c4: 'eliminated', c5: 'eliminated' },
      players: 2,
    });

  it('a full round after the elimination that leaves one character, then scores normally', () => {
    let g = duel();
    g.players[1]!.score = 5;
    g = run(g, activate('c0'), { type: 'action', target: { characterId: 'c1' }, roll: 12 }, { type: 'endActivation' });
    expect(g.endWindow).toEqual({ turnsRemaining: 2, started: true });
    expect(g.currentPlayer).toBe(1);
    // Player 1: nothing ready → skip to Restore.
    g = run(g, { type: 'restore', characterId: 'c0' });
    expect(g.result).toBeNull();
    expect(g.currentPlayer).toBe(0);
    g = run(g, activate('c0'), { type: 'shortRest' }, { type: 'endActivation' });
    expect(g.result).toEqual({ reason: 'lastCharacter', winners: [1] });
  });

  it('a natural 1 reverses the elimination and the window', () => {
    const g = run(duel(), activate('c0'), { type: 'action', target: { characterId: 'c1' }, roll: 1 });
    expect(g.endWindow).toBeNull();
    expect(g.characters.c1!.status).toBe('ready');
  });

  it('returning a character cancels the window; a later elimination to one starts a new one', () => {
    const c = roster(6, { c0: { action: 'test-revive', dc: 5 }, c1: { action: 'test-attack', dc: 5 } });
    let g = fixture({ characters: c, status: { c1: 'eliminated', c2: 'eliminated', c3: 'eliminated', c4: 'eliminated', c5: 'eliminated' } });
    g.endWindow = { turnsRemaining: 2, started: true };
    g = run(g, activate('c0'), { type: 'action', target: { characterId: 'c1', to: P(1, 0) }, roll: 10 });
    expect(g.endWindow).toBeNull();
    expect(g.characters.c1).toMatchObject({ status: 'ready', pos: P(1, 0) });
    g = run(g, { type: 'endActivation' }, activate('c1'), { type: 'action', target: { characterId: 'c0' }, roll: 10 });
    expect(g.endWindow).toEqual({ turnsRemaining: 2, started: false });
  });
});

describe('winning (Rulebook §Winning)', () => {
  const scored = (rows: [number, number][]) => {
    const g = fixture({ players: rows.length });
    rows.forEach(([score, n], i) => {
      g.players[i]!.score = score;
      g.players[i]!.claimed = Array.from({ length: n }, () => card(2));
    });
    return g;
  };

  it('highest score wins', () => expect(computeResult(scored([[10, 1], [12, 5], [3, 1]]), 'noCards').winners).toEqual([1]));
  it('ties break on most cards claimed', () => expect(computeResult(scored([[10, 2], [10, 3]]), 'noCards').winners).toEqual([1]));
  it('otherwise victory is shared', () => expect(computeResult(scored([[10, 2], [4, 1], [10, 2]]), 'noCards').winners).toEqual([0, 2]));
});
