import { describe, expect, it } from 'vitest';
import { cardPoints, legalCommands } from '../src/engine';
import { P, STACK, card, fixture, run } from './helpers';

const activate = (characterId: string) => ({ type: 'activate', characterId }) as const;

describe('claiming (Rulebook §Claiming Cards)', () => {
  it('scores Ace 1, 2–10 face value, J/Q/K 10', () => {
    expect([1, 2, 7, 10, 11, 12, 13].map((rank) => cardPoints({ rank, suit: 'H' }))).toEqual([1, 2, 7, 10, 10, 10, 10]);
  });

  it('moving onto a stack claims its top card for the current player', () => {
    const g = fixture({ positions: { c0: P(2, 2) }, stacks: [[card(4), card(12)], [card(2)], [card(3)]] });
    const after = run(g, activate('c0'), { type: 'move', to: STACK.crown });
    expect(after.players[0]).toMatchObject({ score: 10, claimed: [card(12)] });
    expect(after.stacks[0]!.cards).toEqual([card(4)]);
  });

  it('leaving a stack scores nothing; returning in the same activation claims again (confirmed ruling)', () => {
    const g = fixture({ positions: { c0: STACK.crown }, stacks: [[card(5), card(6), card(7)], [card(2)], [card(3)]] });
    const off = run(g, activate('c0'), { type: 'move', to: P(2, 2) });
    expect(off.players[0]!.score).toBe(0);
    const back = run(off, { type: 'dash', to: STACK.crown });
    expect(back.players[0]).toMatchObject({ score: 7, claimed: [card(7)] });
  });

  it('every claim in a turn belongs to the activating player, including on Dash', () => {
    const g = fixture({ positions: { c0: P(4, 3) }, stacks: [[card(9)], [card(8)], [card(3), card(2)]] });
    const after = run(g, activate('c0'), { type: 'move', to: STACK.dragon }, { type: 'dash', to: P(4, 4) });
    expect(after.players[0]!.score).toBe(8);
    expect(after.players[1]!.score).toBe(0);
  });

  it('an empty stack yields nothing', () => {
    const g = fixture({ positions: { c0: P(2, 2) }, stacks: [[], [card(2)], [card(3)]] });
    const after = run(g, activate('c0'), { type: 'move', to: STACK.crown });
    expect(after.players[0]!.score).toBe(0);
    expect(legalCommands(after).length).toBeGreaterThan(0);
  });
});
