import { describe, expect, it } from 'vitest';
import {
  CORE_CHARACTERS,
  apply,
  createGame,
  getAction,
  legalCommands,
  neighbors,
  replay,
  segKey,
  setupRoutesOk,
  type ActionTarget,
  type Command,
} from '../src/engine';
import { P, STACK, card, fixture, run, type FixtureOptions } from './helpers';

// Rulebook §Character Roster, §Ability Checks, §Movement & Claiming and §Ending the Game.
const STARTS = {
  warrior: P(0, 0),
  druid: P(8, 0),
  bard: P(0, 8),
  cleric: P(8, 8),
  rogue: P(0, 4),
  ranger: P(8, 4),
  sorcerer: P(4, 0),
  merchant: P(4, 8),
};

function coreFixture(options: Omit<FixtureOptions, 'characters'> = {}) {
  return fixture({
    ...options,
    characters: [...CORE_CHARACTERS],
    positions: { ...STARTS, ...options.positions },
  });
}

const activate = (characterId: string) => ({ type: 'activate', characterId }) as const;
const action = (target: ActionTarget, roll = 10) => ({ type: 'action', target, roll }) as const;

describe('Warrior — Attack and Cleric — Sanctuary', () => {
  it.each([false, true])('rejects Attack across a %s temporary barrier in both targeting and resolution', (temporary) => {
    const segment = segKey(P(2, 2), P(3, 3));
    const state = coreFixture({ positions: { warrior: P(2, 2), ranger: P(3, 3) } });
    state.barriers = [{ seg: segment, ...(temporary ? { temporary: { creatorId: 'ranger', player: 0 } } : {}) }];
    const active = run(state, activate('warrior'));
    const target = { characterId: 'ranger' };

    expect(legalCommands(active)).not.toContainEqual({ type: 'action', target });
    expect(() => apply(active, action(target, 8))).toThrow(/target/);
    expect(() => getAction('attack').resolve(active, 'warrior', target)).toThrow(/barrier/);
    expect(active.characters.ranger!.status).toBe('ready');
  });

  it('allows Attack when only the other crossing diagonal has a barrier', () => {
    const state = coreFixture({
      positions: { warrior: P(2, 2), ranger: P(3, 3) },
      barriers: [segKey(P(3, 2), P(2, 3))],
    });
    const active = run(state, activate('warrior'));
    const target = { characterId: 'ranger' };
    expect(legalCommands(active)).toContainEqual({ type: 'action', target });
    expect(run(active, action(target, 8)).characters.ranger!.status).toBe('eliminated');
  });

  it('lists adjacent legal Attack targets and eliminates one on success', () => {
    const active = run(
      coreFixture({
        positions: { warrior: P(2, 2), ranger: P(3, 2) },
        status: { ranger: 'exhausted' },
      }),
      activate('warrior'),
    );
    const target = { characterId: 'ranger' };
    expect(legalCommands(active)).toContainEqual({ type: 'action', target });
    const result = run(active, action(target, 8), { type: 'endActivation' });
    expect(result.characters.ranger).toMatchObject({ pos: null, status: 'eliminated' });
  });

  it('Sanctuary protects against an adjacent attacker when a third, even exhausted, character is adjacent', () => {
    const active = run(
      coreFixture({
        positions: { warrior: P(2, 2), cleric: P(3, 2), ranger: P(3, 3) },
        status: { ranger: 'exhausted' },
      }),
      activate('warrior'),
    );
    expect(legalCommands(active)).not.toContainEqual({ type: 'action', target: { characterId: 'cleric' } });
    expect(() => apply(active, action({ characterId: 'cleric' }, 12))).toThrow(/target/);
  });

  it('does not count the attacker itself as Sanctuary protection', () => {
    const active = run(
      coreFixture({
        positions: { warrior: P(2, 2), cleric: P(3, 2), ranger: P(8, 4) },
      }),
      activate('warrior'),
    );
    expect(legalCommands(active)).toContainEqual({ type: 'action', target: { characterId: 'cleric' } });
  });

  it('rolls back a last-card claim and provisional end on a natural 1', () => {
    const pending = run(
      coreFixture({
        positions: { warrior: P(2, 2), ranger: P(3, 4) },
        stacks: [[card(9)], [], []],
      }),
      activate('warrior'),
      { type: 'move', to: STACK.crown },
    );
    expect(pending.provisionalEnd).toBe(true);
    const result = run(pending, action({ characterId: 'ranger' }, 1));
    expect(result.result).toBeNull();
    expect(result.provisionalEnd).toBe(false);
    expect(result.stacks[0]!.cards).toEqual([card(9)]);
    expect(result.players[0]!.score).toBe(0);
    expect(result.characters.warrior).toMatchObject({ pos: P(2, 2), status: 'exhausted' });
    expect(result.characters.ranger!.status).toBe('ready');
  });

  it('a natural 20 preserves readiness, grants a bonus move and still restores another character', () => {
    let result = run(
      coreFixture({
        positions: { warrior: P(2, 3), ranger: P(1, 3) },
        status: { druid: 'exhausted' },
        stacks: [[card(6)], [card(2)], [card(3)]],
      }),
      activate('warrior'),
      action({ characterId: 'ranger' }, 20),
      { type: 'bonusMove', to: STACK.crown },
      { type: 'endActivation' },
    );
    expect(result.characters.warrior).toMatchObject({ pos: STACK.crown, status: 'ready' });
    expect(result.players[0]!.claimed).toEqual([card(6)]);
    expect(result.phase).toBe('restore');
    result = run(result, { type: 'restore', characterId: 'druid' });
    expect(result.characters.druid!.status).toBe('ready');
  });

  it('removes a temporary barrier when its creator is eliminated', () => {
    const state = coreFixture({ positions: { warrior: P(2, 2), ranger: P(3, 2) } });
    state.barriers = [{ seg: segKey(P(6, 6), P(7, 6)), temporary: { creatorId: 'ranger', player: 1 } }];
    const result = run(state, activate('warrior'), action({ characterId: 'ranger' }, 8));
    expect(result.characters.ranger!.status).toBe('eliminated');
    expect(result.barriers).toEqual([]);
  });
});

describe('Druid — Reshape', () => {
  it('places an adjacent permanent barrier beyond the setup roll count', () => {
    const state = coreFixture({ positions: { druid: P(2, 2) } });
    state.barrierCap = 0;
    const active = run(state, activate('druid'));
    const seg = segKey(P(2, 2), P(3, 2));
    const target = { operation: 'place', seg };
    expect(legalCommands(active)).toContainEqual({ type: 'action', target });
    const result = run(active, action(target, 10));
    expect(result.barriers).toEqual([{ seg }]);
  });

  it('can remove a temporary barrier and place a permanent barrier beyond the setup roll', () => {
    const state = coreFixture({ positions: { druid: P(2, 2) } });
    state.barrierCap = 1;
    const temporary = segKey(P(2, 2), P(3, 2));
    state.barriers = [{ seg: temporary, temporary: { creatorId: 'sentinel', player: 0 } }];
    const active = run(state, activate('druid'));
    expect(legalCommands(active)).toContainEqual({
      type: 'action',
      target: { operation: 'remove', seg: temporary },
    });
    expect(legalCommands(active)).toContainEqual({
      type: 'action',
      target: { operation: 'place', seg: segKey(P(2, 2), P(2, 3)) },
    });
    const result = run(active, action({ operation: 'remove', seg: temporary }, 10));
    expect(result.barriers).toEqual([]);

    state.barriers = [{ seg: segKey(P(7, 7), P(8, 8)) }];
    const full = run(state, activate('druid'));
    expect(legalCommands(full)).toContainEqual({
      type: 'action',
      target: { operation: 'place', seg: segKey(P(2, 2), P(3, 2)) },
    });
  });

  it('critical failure restores movement claims and all Reshape effects', () => {
    const state = coreFixture({
      positions: { druid: P(2, 2) },
      stacks: [[card(4)], [card(2)], [card(3)]],
    });
    state.barrierCap = 1;
    const before = run(state, activate('druid'), { type: 'move', to: STACK.crown });
    const seg = segKey(STACK.crown, P(3, 2));
    expect(legalCommands(before)).toContainEqual({
      type: 'action',
      target: { operation: 'place', seg },
    });
    const failed = run(before, action({ operation: 'place', seg }, 1));
    expect(failed.characters.druid).toMatchObject({ pos: P(2, 2), status: 'exhausted' });
    expect(failed.stacks[0]!.cards).toEqual([card(4)]);
    expect(failed.players[0]!.score).toBe(0);
    expect(failed.barriers).toEqual([]);
  });

  it('may completely block a stack after setup', () => {
    const open = P(3, 2);
    const barriers = neighbors(STACK.crown)
      .filter((neighbor) => neighbor !== open)
      .map((neighbor) => segKey(STACK.crown, neighbor));
    const state = coreFixture({ positions: { druid: open }, barriers });
    state.barrierCap = 8;
    expect(setupRoutesOk(state)).toBe(true);
    const active = run(state, activate('druid'));
    const target = { operation: 'place', seg: segKey(open, STACK.crown) };
    expect(legalCommands(active)).toContainEqual({ type: 'action', target });
    const result = run(active, action(target));
    expect(setupRoutesOk(result)).toBe(false);
  });

  it('keeps a temporary barrier until its owner’s next turn while adding a permanent one', () => {
    const state = coreFixture({ positions: { druid: P(2, 2) } });
    const temporary = segKey(P(7, 6), P(8, 6));
    const permanent = segKey(P(2, 2), P(3, 2));
    state.barrierCap = 1;
    state.barriers = [{ seg: temporary, temporary: { creatorId: 'warrior', player: 0 } }];
    let result = run(
      state,
      activate('druid'),
      action({ operation: 'place', seg: permanent }),
      { type: 'endActivation' },
    );
    expect(result.barriers).toHaveLength(2);
    result = run(
      result,
      activate('warrior'),
      { type: 'shortRest' },
      { type: 'endActivation' },
      { type: 'restore', characterId: 'druid' },
    );
    expect(result.currentPlayer).toBe(0);
    expect(result.barriers).toEqual([{ seg: permanent }]);
  });

  it('keeps a blocked Druid selectable when removing an adjacent barrier is a legal Action', () => {
    const state = coreFixture({
      positions: { warrior: P(8, 8), druid: P(0, 0) },
      status: {
        bard: 'eliminated',
        cleric: 'eliminated',
        rogue: 'eliminated',
        ranger: 'eliminated',
        sorcerer: 'eliminated',
        merchant: 'eliminated',
      },
      barriers: ['0-1', '0-9', '0-10'],
    });
    state.barrierCap = 3;
    const result = run(state, activate('warrior'), { type: 'noAction' }, { type: 'endActivation' });
    expect(result.phase).toBe('turn');
    expect(legalCommands(result)).toContainEqual(activate('druid'));
    const active = run(result, activate('druid'));
    expect(legalCommands(active)).toContainEqual({
      type: 'action',
      target: { operation: 'remove', seg: '0-1' },
    });
  });
});

describe('Bard — Inspire', () => {
  it('moves a selected ready character and lets that character claim for the activator', () => {
    const active = run(
      coreFixture({
        positions: { bard: P(2, 2), ranger: P(2, 3) },
        stacks: [[card(4)], [card(2)], [card(3)]],
      }),
      activate('bard'),
    );
    const target = { characterId: 'ranger', to: STACK.crown };
    expect(legalCommands(active)).toContainEqual({ type: 'action', target });
    const result = run(active, action(target, 10));
    expect(result.characters.ranger).toMatchObject({ pos: STACK.crown, status: 'ready' });
    expect(result.players[0]).toMatchObject({ score: 4, claimed: [card(4)] });
  });

  it('applies Ranger Stride to Inspire and excludes exhausted characters and the Bard itself', () => {
    const state = coreFixture({
      positions: { bard: P(1, 1), ranger: P(0, 3), merchant: P(2, 3) },
      status: { merchant: 'exhausted' },
      stacks: [[card(4)], [card(2)], [card(3)]],
    });
    const active = run(state, activate('bard'));
    const commands = legalCommands(active).filter((command) => command.type === 'action');
    expect(commands.some((command) => command.type === 'action' && command.target.characterId === 'merchant')).toBe(false);
    expect(commands.some((command) => command.type === 'action' && command.target.characterId === 'bard')).toBe(false);
    // The occupied intersection blocks the first straight route; moving it opens the three-segment Stride.
    state.characters.merchant!.pos = P(4, 8);
    const clear = run(state, activate('bard'));
    const target = { characterId: 'ranger', to: STACK.crown };
    expect(legalCommands(clear)).toContainEqual({ type: 'action', target });
    const result = run(clear, action(target));
    expect(result.characters.ranger!.pos).toBe(STACK.crown);
    expect(result.characters.ranger!.enhancedMovementUsed).toBe(false);
    expect(result.players[0]!.claimed).toEqual([card(4)]);
    const rangerTurn = run(
      result,
      { type: 'endActivation' },
      { type: 'restore', characterId: 'merchant' },
      activate('ranger'),
    );
    expect(legalCommands(rangerTurn)).toContainEqual({ type: 'move', to: P(6, 3) });
  });

  it('lets both the Bard and the inspired character claim for the activating player', () => {
    const result = run(
      coreFixture({
        positions: { bard: P(2, 2), ranger: P(4, 4) },
        stacks: [[card(8)], [card(2)], [card(4)]],
      }),
      activate('bard'),
      { type: 'move', to: STACK.crown },
      action({ characterId: 'ranger', to: STACK.tree }),
    );
    expect(result.players[0]).toMatchObject({ score: 12, claimed: [card(8), card(4)] });
  });

  it('resolves Merchant Trade before a natural-20 bonus move and retains the chosen return order', () => {
    let state = run(
      coreFixture({
        positions: { bard: P(1, 3), merchant: P(2, 3) },
        stacks: [[card(2), card(4), card(8)], [card(3)], [card(5)]],
      }),
      activate('bard'),
      action({ characterId: 'merchant', to: STACK.crown }, 20),
    );
    expect(state.phase).toBe('trade');
    expect(legalCommands(state)).toEqual([
      { type: 'merchantReveal', count: 1 },
      { type: 'merchantReveal', count: 2 },
      { type: 'merchantReveal', count: 3 },
    ]);
    state = run(state, { type: 'merchantReveal', count: 3 });
    expect(state.pendingTrade?.step).toBe('select');
    if (state.pendingTrade?.step !== 'select') throw new Error('Trade selection was not reached');
    expect(state.pendingTrade?.cards).toEqual([card(8), card(4), card(2)]);
    expect(state.stacks[0]!.cards).toEqual([card(2), card(4), card(8)]);
    expect(state.activation).toMatchObject({ critical: true, bonusMovePending: false, bonusMoveEvaluated: false });
    expect(legalCommands(state)).toContainEqual({
      type: 'merchantTrade',
      keepIndex: 0,
      returnOrder: [1, 2],
    });

    state = run(state, { type: 'merchantTrade', keepIndex: 0, returnOrder: [1, 2] });
    expect(state.phase).toBe('activation');
    expect(state.players[0]).toMatchObject({ score: 8, claimed: [card(8)] });
    expect(state.stacks[0]!.cards).toEqual([card(2), card(4)]);
    expect(state.activation).toMatchObject({ bonusMovePending: true, bonusMoveEvaluated: true });
    expect(legalCommands(state).every((command) => command.type === 'bonusMove')).toBe(true);

    state = run(state, { type: 'bonusMove', to: null });
    expect(state.activation).toMatchObject({ bonusMovePending: false, bonusMoveEvaluated: true });
    expect(state.characters.bard!.status).toBe('ready');
  });
});

describe('Cleric — Revive and Sanctuary', () => {
  it('returns an eliminated character ready to a selected unoccupied perimeter point', () => {
    const active = run(
      coreFixture({
        positions: { cleric: P(2, 2) },
        status: { warrior: 'eliminated' },
      }),
      activate('cleric'),
    );
    const target = { characterId: 'warrior', to: P(1, 0) };
    expect(legalCommands(active)).toContainEqual({ type: 'action', target });
    expect(legalCommands(active)).not.toContainEqual({
      type: 'action',
      target: { characterId: 'warrior', to: P(1, 1) },
    });
    expect(legalCommands(active)).not.toContainEqual({
      type: 'action',
      target: { characterId: 'warrior', to: P(8, 0) },
    });
    const result = run(active, action(target, 10), { type: 'endActivation' });
    expect(result.characters.warrior).toMatchObject({ pos: P(1, 0), status: 'ready' });
  });

  it('does not revive on a natural 1', () => {
    const active = run(
      coreFixture({
        positions: { cleric: P(2, 2) },
        status: { warrior: 'eliminated' },
      }),
      activate('cleric'),
    );
    const result = run(active, action({ characterId: 'warrior', to: P(1, 0) }, 1));
    expect(result.characters.warrior).toMatchObject({ pos: null, status: 'eliminated' });
    expect(result.characters.cleric!.status).toBe('exhausted');
  });

  it('cancels the final-round window when a character returns', () => {
    const state = coreFixture({
      status: {
        warrior: 'eliminated',
        druid: 'eliminated',
        bard: 'eliminated',
        rogue: 'eliminated',
        ranger: 'eliminated',
        sorcerer: 'eliminated',
        merchant: 'eliminated',
      },
    });
    state.endWindow = { turnsRemaining: 2, started: true };
    const result = run(state, activate('cleric'), action({ characterId: 'warrior', to: P(1, 0) }));
    expect(result.characters.warrior!.status).toBe('ready');
    expect(result.endWindow).toBeNull();
  });

  it('removes a returned character’s temporary barrier', () => {
    const state = coreFixture({ status: { warrior: 'eliminated' } });
    state.barriers = [{ seg: segKey(P(6, 6), P(7, 6)), temporary: { creatorId: 'warrior', player: 1 } }];
    const result = run(state, activate('cleric'), action({ characterId: 'warrior', to: P(1, 0) }));
    expect(result.characters.warrior!.status).toBe('ready');
    expect(result.barriers).toEqual([]);
  });
});

describe('Rogue — Deceive', () => {
  it('can target a stack occupied by another character and moves its top card to the bottom', () => {
    const active = run(
      coreFixture({
        positions: { rogue: P(2, 3), ranger: STACK.crown },
        stacks: [[card(4), card(8)], [card(2)], [card(3)]],
      }),
      activate('rogue'),
    );
    const target = { stackPos: STACK.crown };
    expect(legalCommands(active)).toContainEqual({ type: 'action', target });
    const result = run(active, action(target, 10));
    expect(result.stacks[0]!.cards).toEqual([card(8), card(4)]);
    expect(result.players[0]!.score).toBe(0);
  });

  it('can target the stack under the Rogue', () => {
    const active = run(
      coreFixture({
        positions: { rogue: STACK.crown },
        stacks: [[card(4), card(8)], [card(2)], [card(3)]],
      }),
      activate('rogue'),
    );
    expect(legalCommands(active)).toContainEqual({
      type: 'action',
      target: { stackPos: STACK.crown },
    });
  });

  it('honors movement obstructions while allowing an occupied target stack', () => {
    const entrance = P(2, 3);
    const barriers = neighbors(STACK.crown)
      .filter((neighbor) => neighbor !== entrance)
      .map((neighbor) => segKey(STACK.crown, neighbor));
    const state = coreFixture({
      positions: { rogue: P(1, 3), ranger: entrance, warrior: STACK.crown },
      barriers,
    });
    state.barrierCap = barriers.length;
    const command = { type: 'action', target: { stackPos: STACK.crown } };
    expect(legalCommands(run(state, activate('rogue')))).not.toContainEqual(command);
    state.characters.ranger!.pos = null;
    state.characters.ranger!.status = 'eliminated';
    expect(legalCommands(run(state, activate('rogue')))).toContainEqual(command);
  });

  it('does not target stacks beyond three legal normal moves', () => {
    const active = run(coreFixture({ positions: { rogue: P(0, 1) } }), activate('rogue'));
    expect(legalCommands(active)).toContainEqual({ type: 'action', target: { stackPos: STACK.crown } });
    expect(legalCommands(active)).not.toContainEqual({ type: 'action', target: { stackPos: STACK.dragon } });
  });
});

describe('Ranger — Stride', () => {
  it('lists one-to-three-segment straight moves and claims only at the destination', () => {
    const active = run(
      coreFixture({
        positions: { ranger: P(2, 3) },
        stacks: [[card(4)], [card(8)], [card(3)]],
      }),
      activate('ranger'),
    );
    expect(legalCommands(active)).toContainEqual({ type: 'move', to: STACK.dragon });
    expect(legalCommands(active)).not.toContainEqual({ type: 'move', to: P(6, 3) });
    const result = run(active, { type: 'move', to: STACK.dragon });
    expect(result.players[0]!.score).toBe(8);
    expect(result.stacks[0]!.cards).toEqual([card(4)]);
    expect(result.stacks[1]!.cards).toEqual([]);
  });

  it('stops Stride at the first barrier or occupied intersection', () => {
    const barrier = segKey(P(4, 3), P(5, 3));
    const active = run(
      coreFixture({ positions: { ranger: P(2, 3) }, barriers: [barrier] }),
      activate('ranger'),
    );
    expect(legalCommands(active)).toContainEqual({ type: 'move', to: P(4, 3) });
    expect(legalCommands(active)).not.toContainEqual({ type: 'move', to: P(5, 3) });
    expect(legalCommands(active)).not.toContainEqual({ type: 'move', to: P(6, 3) });
  });

  it('allows Dash and spends Stride at most once per activation', () => {
    const state = coreFixture({
      positions: { ranger: P(2, 3) },
      stacks: [[card(4)], [card(8)], [card(3)]],
    });
    const active = run(state, activate('ranger'));
    expect(legalCommands(active)).toContainEqual({ type: 'dash', to: STACK.dragon });

    const ordinaryFirst = run(active, { type: 'move', to: STACK.crown });
    expect(ordinaryFirst.characters.ranger!.enhancedMovementUsed).toBe(false);
    expect(legalCommands(ordinaryFirst)).toContainEqual({ type: 'dash', to: STACK.dragon });
    const dashAfterOrdinary = run(ordinaryFirst, { type: 'dash', to: STACK.dragon });
    expect(dashAfterOrdinary.characters.ranger!.pos).toBe(STACK.dragon);
    expect(dashAfterOrdinary.players[0]!.claimed).toEqual([card(4), card(8)]);

    const enhancedDash = run(active, { type: 'dash', to: STACK.dragon });
    expect(enhancedDash.characters.ranger!.enhancedMovementUsed).toBe(true);
    expect(legalCommands(enhancedDash)).toContainEqual({ type: 'move', to: P(4, 3) });
    expect(legalCommands(enhancedDash)).not.toContainEqual({ type: 'move', to: P(3, 3) });
    expect(() => apply(enhancedDash, { type: 'move', to: P(3, 3) })).toThrow(/legal normal movement/);
    const ordinaryAfter = run(enhancedDash, { type: 'move', to: P(4, 3) });
    expect(ordinaryAfter.characters.ranger!.pos).toBe(P(4, 3));
    expect(ordinaryAfter.characters.ranger!.enhancedMovementUsed).toBe(false);

    state.characters.warrior!.pos = P(4, 3);
    const obstructed = run(state, activate('ranger'));
    expect(legalCommands(obstructed)).toContainEqual({ type: 'move', to: STACK.crown });
    expect(legalCommands(obstructed)).not.toContainEqual({ type: 'move', to: P(4, 3) });
    expect(legalCommands(obstructed)).not.toContainEqual({ type: 'move', to: STACK.dragon });
  });
});

describe('Sorcerer — Teleport', () => {
  it('allows swap-only Teleport first and consumes the ordinary Move', () => {
    const active = run(
      coreFixture({ positions: { sorcerer: P(2, 2), warrior: P(4, 2) } }),
      activate('sorcerer'),
    );
    const target = { characterId: 'warrior' };
    expect(legalCommands(active)).toContainEqual({ type: 'move', to: P(3, 2) });
    expect(legalCommands(active)).toContainEqual({ type: 'action', target });
    expect(() => apply(active, action({ characterId: 'warrior', to: P(5, 2) }, 12))).toThrow(/target/);

    const swapped = run(active, action(target, 12));
    expect(swapped.characters.sorcerer).toMatchObject({ pos: P(4, 2), status: 'exhausted' });
    expect(swapped.characters.warrior!.pos).toBe(P(2, 2));
    expect(swapped.activation).toBeNull();
    expect(legalCommands(swapped).some((command) => command.type === 'move')).toBe(false);
    expect(() => apply(swapped, { type: 'move', to: P(5, 2) })).toThrow(/activated/);
  });

  it('makes Teleport unavailable if ordinary Move is taken first and rejects a forged Action', () => {
    const active = run(
      coreFixture({ positions: { sorcerer: P(2, 2), warrior: P(4, 2) } }),
      activate('sorcerer'),
      { type: 'move', to: P(3, 2) },
    );
    const target = { characterId: 'warrior' };
    expect(legalCommands(active)).not.toContainEqual({ type: 'action', target });
    expect(() => apply(active, action(target, 12))).toThrow(/target/);
  });

  it('consumes ordinary Move before rolling and keeps it locked on an ordinary failed check', () => {
    const active = run(
      coreFixture({ positions: { sorcerer: P(2, 2), warrior: P(4, 2) } }),
      activate('sorcerer'),
    );
    const failed = run(active, action({ characterId: 'warrior' }, 11));
    expect(failed.characters.sorcerer).toMatchObject({ pos: P(2, 2), status: 'exhausted' });
    expect(failed.characters.warrior!.pos).toBe(P(4, 2));
    expect(failed.activation).toBeNull();
    expect(failed.log.find((entry) => entry.type === 'check')?.data).toMatchObject({
      roll: 11,
      dc: 12,
      total: 11,
    });
    expect(legalCommands(failed).some((command) => command.type === 'move')).toBe(false);
    expect(() => apply(failed, { type: 'move', to: P(3, 2) })).toThrow(/activated/);
  });

  it('retains natural-1 rollback when Teleport is chosen first', () => {
    const active = run(
      coreFixture({
        positions: { sorcerer: P(2, 2), warrior: P(4, 2) },
        stacks: [[card(9)], [card(2)], [card(3)]],
      }),
      activate('sorcerer'),
    );
    const result = run(active, action({ characterId: 'warrior' }, 1));
    expect(result.characters.sorcerer).toMatchObject({ pos: P(2, 2), status: 'exhausted' });
    expect(result.characters.warrior!.pos).toBe(P(4, 2));
    expect(result.players[0]!.score).toBe(0);
    expect(result.stacks[0]!.cards).toEqual([card(9)]);
    expect(result.log.some((entry) => entry.type === 'rollback')).toBe(true);
    expect(result.activation).toBeNull();
  });

  it('keeps natural-20 bonus movement separate after Teleport consumes ordinary Move', () => {
    let result = run(
      coreFixture({
        positions: { sorcerer: P(2, 2), warrior: P(4, 2) },
        status: { druid: 'exhausted' },
      }),
      activate('sorcerer'),
      action({ characterId: 'warrior' }, 20),
    );
    expect(result.characters.sorcerer).toMatchObject({ pos: P(4, 2), status: 'ready' });
    expect(result.characters.warrior!.pos).toBe(P(2, 2));
    expect(result.activation).toMatchObject({ moved: true, critical: true, bonusMovePending: true });
    expect(legalCommands(result)).toEqual(
      expect.arrayContaining([{ type: 'bonusMove', to: P(5, 2) }, { type: 'bonusMove', to: null }]),
    );
    expect(legalCommands(result).some((command) => command.type === 'move')).toBe(false);
    expect(() => apply(result, { type: 'move', to: P(6, 2) })).toThrow(/bonus movement/);
    const declined = run(result, { type: 'bonusMove', to: null });
    expect(declined.phase).toBe('restore');
    expect(declined.characters.sorcerer).toMatchObject({ pos: P(4, 2), status: 'ready' });
    result = run(result, { type: 'bonusMove', to: P(5, 2) });
    expect(result.phase).toBe('restore');
    expect(result.characters.sorcerer).toMatchObject({ pos: P(5, 2), status: 'ready' });
    expect(legalCommands(result).some((command) => command.type === 'move')).toBe(false);
    result = run(result, { type: 'restore', characterId: 'druid' });
    expect(result.characters.druid!.status).toBe('ready');
  });

  it('can decline the critical bonus after Teleport without regaining ordinary Move', () => {
    const result = run(
      coreFixture({ positions: { sorcerer: P(2, 2), warrior: P(4, 2) } }),
      activate('sorcerer'),
      action({ characterId: 'warrior' }, 20),
    );
    expect(result.characters.sorcerer!.pos).toBe(P(4, 2));
    expect(legalCommands(result)).toContainEqual({ type: 'bonusMove', to: null });
    const declined = run(result, { type: 'bonusMove', to: null });
    expect(declined.activation).toBeNull();
    expect(declined.characters.sorcerer).toMatchObject({ pos: P(4, 2), status: 'ready' });
    expect(legalCommands(declined).some((command) => command.type === 'move')).toBe(false);
  });

  it('chooses only the character target before rolling and does not add a follow-up Move', () => {
    const active = run(
      coreFixture({
        positions: { sorcerer: STACK.crown, warrior: STACK.dragon },
        stacks: [[card(2)], [card(7)], [card(3)]],
      }),
      activate('sorcerer'),
    );
    const target = { characterId: 'warrior' };
    expect(legalCommands(active)).toContainEqual({ type: 'action', target });
    expect(() => apply(active, action({ characterId: 'warrior', to: P(6, 3) }, 12))).toThrow(/target/);

    const result = run(active, action(target, 12));
    expect(result.characters.sorcerer!.pos).toBe(STACK.dragon);
    expect(result.characters.warrior!.pos).toBe(STACK.crown);
    expect(result.players[0]).toMatchObject({ score: 9, claimed: [card(7), card(2)] });
    expect(legalCommands(result).some((command) => command.type === 'move')).toBe(false);
    expect(() => apply(result, { type: 'move', to: P(6, 3) })).toThrow(/activated/);
  });

  it('resolves Merchant Trade after a swap and keeps natural-20 bonus movement separate', () => {
    let state = run(
      coreFixture({
        positions: { sorcerer: STACK.crown, merchant: STACK.dragon },
        stacks: [[card(2), card(4), card(5)], [card(7)], [card(3)]],
      }),
      activate('sorcerer'),
      action({ characterId: 'merchant' }, 20),
    );
    expect(state.phase).toBe('trade');
    expect(state.characters.sorcerer!.pos).toBe(STACK.dragon);
    expect(state.characters.merchant!.pos).toBe(STACK.crown);
    expect(state.players[0]!.score).toBe(7);

    state = run(state, { type: 'merchantReveal', count: 3 }, { type: 'merchantTrade', keepIndex: 0, returnOrder: [1, 2] });
    expect(state.characters.sorcerer!.pos).toBe(STACK.dragon);
    expect(state.players[0]).toMatchObject({ score: 12, claimed: [card(7), card(5)] });
    expect(state.stacks[0]!.cards).toEqual([card(2), card(4)]);
    expect(state.activation).toMatchObject({ critical: true, bonusMovePending: true });
    state = run(state, { type: 'bonusMove', to: null });
    expect(state.characters.sorcerer!.status).toBe('ready');
    expect(legalCommands(state).some((command) => command.type === 'move')).toBe(false);
  });

  it('consumes ordinary Move after Teleport even when Merchant Trade is resolved', () => {
    let state = run(
      coreFixture({
        positions: { sorcerer: STACK.crown, merchant: STACK.dragon },
        stacks: [[card(2), card(4), card(5)], [card(7)], [card(3)]],
      }),
      activate('sorcerer'),
      action({ characterId: 'merchant' }, 12),
    );
    expect(state.phase).toBe('trade');
    state = run(state, { type: 'merchantReveal', count: 3 }, { type: 'merchantTrade', keepIndex: 0, returnOrder: [1, 2] });
    expect(state.characters.sorcerer!.pos).toBe(STACK.dragon);
    expect(state.characters.merchant!.pos).toBe(STACK.crown);
    expect(state.players[0]!.score).toBe(12);
    expect(state.activation).toBeNull();
    expect(legalCommands(state).some((command) => command.type === 'move')).toBe(false);
  });

  it('requires unobstructed line of sight to the selected character', () => {
    const state = coreFixture({
      positions: { sorcerer: P(1, 3), warrior: P(4, 3), ranger: P(2, 3) },
    });
    const target = { characterId: 'warrior' };
    expect(legalCommands(run(state, activate('sorcerer')))).not.toContainEqual({ type: 'action', target });
    state.characters.ranger!.pos = P(8, 3);
    state.barriers = [{ seg: segKey(P(2, 3), P(3, 3)) }];
    expect(legalCommands(run(state, activate('sorcerer')))).not.toContainEqual({ type: 'action', target });
    state.barriers = [];
    expect(legalCommands(run(state, activate('sorcerer')))).toContainEqual({ type: 'action', target });
  });

  it('offers Teleport even when no ordinary movement is available', () => {
    const center = P(4, 4);
    const state = coreFixture({
      positions: {
        sorcerer: P(3, 4),
        warrior: center,
        druid: P(3, 3),
        bard: P(4, 3),
        cleric: P(5, 3),
        rogue: P(5, 4),
        ranger: P(3, 5),
        merchant: P(4, 5),
      },
      barriers: [segKey(center, P(5, 5))],
    });
    const active = run(state, activate('sorcerer'));
    const targets = legalCommands(active).filter(
      (command) => command.type === 'action' && command.target.characterId === 'warrior',
    );
    expect(targets).toEqual([{ type: 'action', target: { characterId: 'warrior' } }]);
    const result = run(active, action({ characterId: 'warrior' }, 12));
    expect(result.characters.sorcerer!.pos).toBe(center);
    expect(result.characters.warrior!.pos).toBe(P(3, 4));
  });

  it('scores both swaps without offering an ordinary Move afterward', () => {
    const state = coreFixture({
      positions: { sorcerer: STACK.crown, warrior: STACK.dragon },
      stacks: [[card(2)], [card(7)], [card(3)]],
    });
    state.stacks[2]!.pos = P(5, 4);
    const swapped = run(
      state,
      activate('sorcerer'),
      action({ characterId: 'warrior' }, 12),
    );
    expect(swapped.players[0]).toMatchObject({ score: 9, claimed: [card(7), card(2)] });
    expect(legalCommands(swapped).some((command) => command.type === 'move')).toBe(false);
    expect(swapped.stacks[2]!.cards).toEqual([card(3)]);
  });
});

describe('Merchant — Trade', () => {
  it('reveals up to three cards, scores one choice and returns the others in the chosen order', () => {
    let state = run(
      coreFixture({
        positions: { merchant: P(2, 3) },
        stacks: [[card(2), card(5), card(9), card(1)], [card(3)], [card(4)]],
      }),
      activate('merchant'),
      { type: 'move', to: STACK.crown },
    );
    expect(state.phase).toBe('trade');
    state = run(state, { type: 'merchantReveal', count: 3 });
    expect(state.pendingTrade?.step).toBe('select');
    if (state.pendingTrade?.step !== 'select') throw new Error('Trade selection was not reached');
    expect(state.pendingTrade?.cards).toEqual([card(1), card(9), card(5)]);
    expect(legalCommands(state)).toHaveLength(6);
    expect(() => apply(state, { type: 'merchantTrade', keepIndex: 1, returnOrder: [0, 0] })).toThrow(/selection/);

    state = run(state, { type: 'merchantTrade', keepIndex: 1, returnOrder: [2, 0] });
    expect(state.players[0]).toMatchObject({ score: 9, claimed: [card(9)] });
    expect(state.stacks[0]!.cards).toEqual([card(2), card(1), card(5)]);
    expect(state.phase).toBe('activation');
  });

  it('lets the player reveal fewer than three cards without exposing the others', () => {
    const waiting = run(
      coreFixture({
        positions: { merchant: P(2, 3) },
        stacks: [[card(2), card(5), card(9)], [card(3)], [card(4)]],
      }),
      activate('merchant'),
      { type: 'move', to: STACK.crown },
    );
    expect(waiting.pendingTrade?.step).toBe('reveal');
    expect(() => apply(waiting, { type: 'merchantReveal', count: 0 })).toThrow(/count/);
    expect(() => apply(waiting, { type: 'merchantReveal', count: 4 })).toThrow(/count/);
    const one = run(waiting, { type: 'merchantReveal', count: 1 }, { type: 'merchantTrade', keepIndex: 0, returnOrder: [] });
    expect(one.players[0]!.claimed).toEqual([card(9)]);
    expect(one.stacks[0]!.cards).toEqual([card(2), card(5)]);

    const two = run(waiting, { type: 'merchantReveal', count: 2 });
    if (two.pendingTrade?.step !== 'select') throw new Error('Trade selection was not reached');
    expect(two.pendingTrade.cards).toEqual([card(9), card(5)]);
    expect(two.stacks[0]!.cards).toEqual([card(2), card(5), card(9)]);
    const kept = run(two, { type: 'merchantTrade', keepIndex: 1, returnOrder: [0] });
    expect(kept.players[0]!.claimed).toEqual([card(5)]);
    expect(kept.stacks[0]!.cards).toEqual([card(2), card(9)]);
  });

  it('completes Trade before ending the game after the last card', () => {
    const waiting = run(
      coreFixture({
        positions: { merchant: P(2, 3) },
        stacks: [[card(4)], [], []],
      }),
      activate('merchant'),
      { type: 'move', to: STACK.crown },
    );
    expect(waiting.result).toBeNull();
    expect(legalCommands(waiting)).toEqual([{ type: 'merchantReveal', count: 1 }]);
    const revealed = run(waiting, { type: 'merchantReveal', count: 1 });
    expect(revealed.result).toBeNull();
    expect(legalCommands(revealed)).toEqual([{ type: 'merchantTrade', keepIndex: 0, returnOrder: [] }]);
    const result = run(revealed, { type: 'merchantTrade', keepIndex: 0, returnOrder: [] });
    expect(result.players[0]!.claimed).toEqual([card(4)]);
    expect(result.result).toEqual({ reason: 'noCards', winners: [0] });
  });

  it('rolls back a completed Trade and a provisional end on a later critical failure', () => {
    const state = coreFixture({
      positions: { warrior: P(2, 2), ranger: P(3, 4) },
      stacks: [[card(9)], [], []],
    });
    state.config.characters.find((character) => character.id === 'warrior')!.passives = ['trade'];
    const pending = run(
      state,
      activate('warrior'),
      { type: 'move', to: STACK.crown },
      { type: 'merchantReveal', count: 1 },
      { type: 'merchantTrade', keepIndex: 0, returnOrder: [] },
    );
    expect(pending.provisionalEnd).toBe(true);
    const result = run(pending, action({ characterId: 'ranger' }, 1));
    expect(result.result).toBeNull();
    expect(result.players[0]!.claimed).toEqual([]);
    expect(result.stacks[0]!.cards).toEqual([card(9)]);
    expect(result.characters.warrior).toMatchObject({ pos: P(2, 2), status: 'exhausted' });
  });
});

describe('core roster replay', () => {
  const config = {
    players: ['A', 'B'],
    characters: [...CORE_CHARACTERS],
    stackSize: 3,
    seed: 51,
    barrierCount: 0,
    manualDice: true,
    stackPositions: [P(3, 2), P(5, 2), P(4, 4)] as [number, number, number],
    characterPlacement: {
      warrior: P(0, 0),
      druid: P(8, 0),
      bard: P(0, 8),
      cleric: P(8, 8),
      rogue: P(0, 4),
      ranger: P(8, 4),
      sorcerer: P(4, 0),
      merchant: P(3, 0),
      sentinel: P(2, 8),
      assassin: P(6, 8),
    },
  };

  it('replays Merchant choices and their ordering deterministically', () => {
    let state = createGame(config);
    const commands: Command[] = [
      activate('merchant'),
      { type: 'move', to: P(3, 1) },
      { type: 'dash', to: P(3, 2) },
      { type: 'merchantReveal', count: 3 },
      { type: 'merchantTrade', keepIndex: 0, returnOrder: [1, 2] },
    ];
    for (const command of commands) state = apply(state, command).state;
    expect(replay(config, commands)).toEqual(state);
  });

  it('replays Inspire, Merchant reveal and a declined critical bonus move', () => {
    const commands: Command[] = [
      activate('merchant'),
      { type: 'move', to: P(3, 1) },
      { type: 'shortRest' },
      activate('bard'),
      action({ characterId: 'merchant', to: P(3, 2) }, 20),
      { type: 'merchantReveal', count: 2 },
      { type: 'merchantTrade', keepIndex: 1, returnOrder: [0] },
      { type: 'bonusMove', to: null },
      { type: 'endActivation' },
    ];
    const state = commands.reduce((game, command) => apply(game, command).state, createGame(config));
    expect(replay(config, commands)).toEqual(state);
    expect(state.log.some((entry) => entry.type === 'tradeReveal')).toBe(true);
    expect(state.log.some((entry) => entry.type === 'bonusForfeit')).toBe(true);
  });
});

describe('legal command integration', () => {
  it('every listed command applies across character activations and both Trade steps', () => {
    const positions = {
      warrior: P(2, 2),
      druid: P(3, 2),
      bard: P(4, 2),
      cleric: P(5, 2),
      rogue: P(3, 3),
      ranger: P(4, 3),
      sorcerer: P(5, 3),
      merchant: P(4, 4),
    };
    const assertCommandsApply = (state: ReturnType<typeof coreFixture>) => {
      const commands = legalCommands(state);
      expect(commands.length).toBeGreaterThan(0);
      for (const command of commands) {
        expect(() => apply(state, command), JSON.stringify(command)).not.toThrow();
      }
    };

    for (const character of CORE_CHARACTERS) {
      const state = coreFixture({ positions });
      state.barrierCap = 1;
      if (character.id === 'cleric') {
        state.characters.warrior!.pos = null;
        state.characters.warrior!.status = 'eliminated';
      }
      assertCommandsApply(run(state, activate(character.id)));
    }

    const trade = run(
      coreFixture({ positions: { merchant: P(2, 3) } }),
      activate('merchant'),
      { type: 'move', to: STACK.crown },
    );
    assertCommandsApply(trade);
    assertCommandsApply(run(trade, { type: 'merchantReveal', count: 3 }));
  });
});
