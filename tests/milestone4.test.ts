import { describe, expect, it } from 'vitest';
import {
  ADVANCED_CHARACTERS,
  ALL_CHARACTERS,
  ALL_SEGMENTS,
  CORE_CHARACTERS,
  apply,
  createGame,
  getAction,
  incidentSegments,
  legalCommands,
  replay,
  segKey,
  type Command,
  type GameConfig,
} from '../src/engine';
import {
  applyCommand,
  startSession,
} from '../src/app/session';
import { P, STACK, card, fixture, run } from './helpers';

const m4Characters = [
  ...CORE_CHARACTERS.filter((character) => ['warrior', 'druid', 'bard', 'cleric', 'sentinel', 'assassin'].includes(character.id)),
  ...ADVANCED_CHARACTERS,
];

const m4Fixture = (options: Parameters<typeof fixture>[0] = {}) =>
  fixture({ ...options, characters: m4Characters });

const activate = (characterId: string) => ({ type: 'activate', characterId }) as const;
const action = (target: Record<string, unknown>, roll = 12) => ({ type: 'action', target, roll }) as const;

function selectionConfig(
  mode: 'randomDraft' | 'playerSelection',
  pool: 'coreOnly' | 'mixed',
  count: number,
  seed = 41,
): GameConfig {
  return {
    players: ['Ada', 'Lin'],
    characters: pool === 'coreOnly' ? [...CORE_CHARACTERS] : [...ALL_CHARACTERS],
    characterSelection: { mode, pool, count },
    stackSize: 3,
    seed,
    barrierCount: 0,
    characterPlacement: 'manual',
  };
}

function distantSegments(count: number) {
  const adjacent = new Set(incidentSegments(P(2, 2)));
  return ALL_SEGMENTS.filter((segment) => !adjacent.has(segment)).slice(0, count);
}

describe('M4 roster and character actions', () => {
  it('exposes ten core and five advanced characters', () => {
    expect(CORE_CHARACTERS).toHaveLength(10);
    expect(ADVANCED_CHARACTERS).toHaveLength(5);
    expect(ALL_CHARACTERS).toHaveLength(15);
  });

  it('Sentinel Protect places one temporary barrier, which expires on its creator’s next turn', () => {
    const seg = segKey(P(2, 2), P(3, 2));
    let state = run(
      m4Fixture({ positions: { sentinel: P(2, 2) } }),
      activate('sentinel'),
      action({ seg }, 8),
      { type: 'endActivation' },
    );
    expect(state.barriers).toEqual([{ seg, temporary: { creatorId: 'sentinel', player: 0 } }]);
    const alreadyProtected = m4Fixture({ positions: { sentinel: P(2, 2) } });
    alreadyProtected.barriers = [
      { seg: segKey(P(6, 6), P(7, 6)), temporary: { creatorId: 'warrior', player: 1 } },
    ];
    expect(getAction('protect').targets(alreadyProtected, 'sentinel')).toEqual([]);

    const permanentAtLimit = m4Fixture({ positions: { sentinel: P(2, 2) } });
    permanentAtLimit.barriers = distantSegments(20).map((barrierSeg) => ({ seg: barrierSeg }));
    const atLimit = run(permanentAtLimit, activate('sentinel'));
    expect(legalCommands(atLimit)).toContainEqual({
      type: 'action',
      target: { seg: segKey(P(2, 2), P(3, 2)) },
    });
    const withTemporary = run(atLimit, action({ seg: segKey(P(2, 2), P(3, 2)) }, 8));
    expect(withTemporary.barriers).toHaveLength(21);
    expect(withTemporary.barriers.filter((barrier) => !barrier.temporary)).toHaveLength(20);

    state = run(
      state,
      activate('warrior'),
      { type: 'shortRest' },
      { type: 'endActivation' },
      { type: 'skipRestore' },
    );
    expect(state.currentPlayer).toBe(0);
    expect(state.barriers).toEqual([]);
  });

  it.each([false, true])('Assassin Kill is blocked by a %s barrier', (temporary) => {
    const from = P(2, 2);
    const to = P(3, 2);
    const seg = segKey(from, to);
    const state = m4Fixture({
      positions: { assassin: from, warrior: to },
      status: { warrior: 'exhausted' },
      barriers: [seg],
    });
    if (temporary) state.barriers = [{ seg, temporary: { creatorId: 'sentinel', player: 1 } }];
    const active = run(state, activate('assassin'));
    const target = { characterId: 'warrior' };
    expect(legalCommands(active)).not.toContainEqual({ type: 'action', target });
    expect(() => apply(active, action(target, 10))).toThrow(/target/);
    expect(() => getAction('kill').resolve(active, 'assassin', target)).toThrow(/unblocked/);
  });

  it('Assassin Kill requires an adjacent exhausted target and eliminates it on success', () => {
    const state = m4Fixture({
      positions: { assassin: P(2, 2), sentinel: P(3, 2), warrior: P(6, 6) },
      status: { sentinel: 'exhausted' },
    });
    state.barriers = [
      { seg: segKey(P(6, 6), P(7, 6)), temporary: { creatorId: 'sentinel', player: 1 } },
    ];
    const active = run(state, activate('assassin'));
    expect(legalCommands(active)).toContainEqual({
      type: 'action',
      target: { characterId: 'sentinel' },
    });
    const result = run(active, action({ characterId: 'sentinel' }, 10));
    expect(result.characters.sentinel).toMatchObject({ status: 'eliminated', pos: null });
    expect(result.barriers).toEqual([]);
  });

  it('Druid Reshape may exceed the setup roll while temporary barriers do not count toward 20 permanent', () => {
    const segments = distantSegments(20);
    const state = m4Fixture({ positions: { druid: P(2, 2) } });
    state.barrierCap = 0;
    state.barriers = [
      ...segments.slice(0, 19).map((seg) => ({ seg })),
      { seg: segments[19]!, temporary: { creatorId: 'sentinel', player: 1 } },
    ];
    const target = { operation: 'place', seg: segKey(P(2, 2), P(3, 2)) };
    const active = run(state, activate('druid'));
    expect(legalCommands(active)).toContainEqual({ type: 'action', target });
    const placed = run(active, action(target, 10));
    expect(placed.barriers).toHaveLength(21);
    expect(placed.barriers.filter((barrier) => !barrier.temporary)).toHaveLength(20);
    expect(getAction('reshape').targets(placed, 'druid')).not.toContainEqual({
      operation: 'place',
      seg: segKey(P(2, 2), P(2, 3)),
    });

    const full = m4Fixture({ positions: { druid: P(2, 2) } });
    full.barrierCap = 0;
    full.barriers = [
      ...distantSegments(21).slice(0, 20).map((seg) => ({ seg })),
      { seg: distantSegments(21)[20]!, temporary: { creatorId: 'sentinel', player: 1 } },
    ];
    expect(getAction('reshape').targets(full, 'druid').filter((choice) => choice.operation === 'place')).toEqual([]);
  });

  it('Paladin Restrain forbids Dash and Short Rest and applies −2 without suppressing critical rolls', () => {
    const target = { characterId: 'assassin' };
    const state = m4Fixture({
      positions: { warrior: P(2, 2), paladin: P(2, 3), assassin: P(3, 2) },
      status: { assassin: 'exhausted' },
    });
    const active = run(state, activate('warrior'));
    expect(legalCommands(active).some((command) => command.type === 'dash')).toBe(false);
    expect(legalCommands(active).some((command) => command.type === 'shortRest')).toBe(false);
    expect(() => apply(active, { type: 'dash', to: null })).toThrow(/Restrain/);

    const failed = apply(active, action(target, 9));
    expect(failed.state.characters.assassin!.status).toBe('exhausted');
    expect(failed.events.find((event) => event.type === 'check')?.text).toContain('9 -2 vs DC 8');
    expect(failed.events.find((event) => event.type === 'check')?.data).toMatchObject({
      modifier: -2,
      total: 7,
      dc: 8,
    });

    const critical = apply(active, action(target, 20)).state;
    expect(critical.activation).toMatchObject({ critical: true, bonusMovePending: true });

    const naturalOne = apply(active, action(target, 1)).state;
    expect(naturalOne.characters.warrior).toMatchObject({ status: 'exhausted', pos: P(2, 2) });
    expect(naturalOne.characters.assassin!.status).toBe('exhausted');
  });

  it('Warlock Destroy discards a stack card without scoring and obeys range and line of sight', () => {
    const state = m4Fixture({
      positions: { warlock: P(0, 3) },
      stacks: [[card(4), card(9)], [card(2)], [card(3)]],
    });
    const active = run(state, activate('warlock'));
    const target = { stackPos: STACK.crown };
    expect(legalCommands(active)).toContainEqual({ type: 'action', target });
    const result = run(active, action(target, 12));
    expect(result.stacks[0]!.cards).toEqual([card(4)]);
    expect(result.discard).toEqual([card(9)]);
    expect(result.players[0]!.score).toBe(0);

    const blocked = m4Fixture({
      positions: { warlock: P(0, 3) },
      stacks: [[card(5)], [card(2)], [card(3)]],
      barriers: [segKey(P(1, 3), P(2, 3))],
    });
    blocked.stacks[0]!.pos = P(4, 3);
    expect(
      legalCommands(run(blocked, activate('warlock'))).some(
        (command) => command.type === 'action' && command.target.stackPos === P(4, 3),
      ),
    ).toBe(false);

    blocked.barriers = [];
    blocked.characters.warrior!.pos = P(2, 3);
    expect(
      legalCommands(run(blocked, activate('warlock'))).some(
        (command) => command.type === 'action' && command.target.stackPos === P(4, 3),
      ),
    ).toBe(false);

    blocked.characters.warrior!.pos = P(8, 8);
    blocked.stacks[0]!.pos = P(5, 3);
    expect(
      legalCommands(run(blocked, activate('warlock'))).some(
        (command) => command.type === 'action' && command.target.stackPos === P(5, 3),
      ),
    ).toBe(false);
  });

  it('Warlock succeeds on 5, fails on 4, and keeps natural 1/20 critical behavior at DC 5', () => {
    const makeState = () =>
      m4Fixture({
        positions: { warlock: P(0, 3) },
        stacks: [[card(4), card(9)], [card(2)], [card(3)]],
      });
    const target = { stackPos: STACK.crown };

    const success = run(
      makeState(),
      activate('warlock'),
      { type: 'move', to: P(1, 3) },
      action(target, 5),
    );
    expect(success.discard).toEqual([card(9)]);
    expect(success.log.find((entry) => entry.type === 'check')?.data).toMatchObject({
      roll: 5,
      dc: 5,
      total: 5,
    });

    const failure = run(
      makeState(),
      activate('warlock'),
      { type: 'move', to: P(1, 3) },
      action(target, 4),
    );
    expect(failure.discard).toEqual([]);
    expect(failure.stacks[0]!.cards).toEqual([card(4), card(9)]);
    expect(failure.log.find((entry) => entry.type === 'check')?.data).toMatchObject({
      roll: 4,
      dc: 5,
      total: 4,
    });

    const naturalOne = run(makeState(), activate('warlock'), action(target, 1));
    expect(naturalOne.discard).toEqual([]);
    expect(naturalOne.characters.warlock).toMatchObject({ pos: P(0, 3), status: 'exhausted' });
    expect(naturalOne.log.find((entry) => entry.type === 'check')?.data).toMatchObject({
      roll: 1,
      dc: 5,
    });

    const naturalTwenty = run(
      makeState(),
      activate('warlock'),
      { type: 'move', to: P(1, 3) },
      action(target, 20),
    );
    expect(naturalTwenty.discard).toEqual([card(9)]);
    expect(naturalTwenty.activation).toMatchObject({ critical: true, bonusMovePending: true });
    expect(legalCommands(naturalTwenty)).toContainEqual({ type: 'bonusMove', to: P(2, 3) });
  });

  it('Necromancer Undeath returns an exhausted character immediately and excludes it from this Restore', () => {
    const state = m4Fixture({
      positions: { necromancer: P(2, 2) },
      status: { sentinel: 'eliminated', druid: 'exhausted' },
    });
    state.barriers = [
      { seg: segKey(P(6, 6), P(7, 6)), temporary: { creatorId: 'sentinel', player: 1 } },
    ];
    const target = { characterId: 'sentinel', to: P(4, 4) };
    const active = run(state, activate('necromancer'));
    expect(legalCommands(active)).toContainEqual({ type: 'action', target });
    const returned = run(active, action(target, 12));
    expect(returned.characters.sentinel).toMatchObject({ status: 'exhausted', pos: P(4, 4) });
    expect(returned.barriers).toEqual([]);

    const restore = run(returned, { type: 'endActivation' });
    expect(restore.phase).toBe('restore');
    expect(legalCommands(restore)).toContainEqual({ type: 'restore', characterId: 'druid' });
    expect(legalCommands(restore)).not.toContainEqual({ type: 'restore', characterId: 'sentinel' });
  });

  it('Shapeshifter Shift copies a ready or exhausted character’s Action and DC, skips Move, and keeps the critical bonus', () => {
    const state = m4Fixture({
      positions: { shapeshifter: P(2, 2), warrior: P(4, 2), assassin: P(3, 2) },
      status: { assassin: 'exhausted' },
    });
    const copyAttack = { copyCharacterId: 'warrior', copiedTarget: { characterId: 'assassin' } };
    const active = run(state, activate('shapeshifter'));
    expect(legalCommands(active)).toContainEqual({ type: 'action', target: copyAttack });
    expect(
      legalCommands(active)
        .filter((command) => command.type === 'action')
        .some(
          (command) =>
            command.type === 'action' &&
            ['paladin', 'monk', 'shapeshifter'].includes(String(command.target.copyCharacterId)),
        ),
    ).toBe(false);
    const copied = apply(active, action(copyAttack, 8));
    expect(copied.state.characters.assassin!.status).toBe('eliminated');
    expect(copied.events.find((event) => event.type === 'check')?.data).toMatchObject({ dc: 8 });
    expect(copied.state.activation).toBeNull();

    const moved = run(m4Fixture({ positions: { shapeshifter: P(2, 2) } }), activate('shapeshifter'), {
      type: 'move',
      to: P(2, 1),
    });
    expect(legalCommands(moved).some((command) => command.type === 'action')).toBe(false);

    const critical = apply(active, action(copyAttack, 20)).state;
    expect(critical.activation).toMatchObject({ moved: true, critical: true, bonusMovePending: true });
    expect(legalCommands(critical).every((command) => command.type === 'bonusMove')).toBe(true);
    const declined = run(critical, { type: 'bonusMove', to: null });
    expect(declined.phase).not.toBe('activation');
  });

  it('Shift copying Protect removes the old temporary barrier and places a replacement', () => {
    const state = m4Fixture({
      positions: { shapeshifter: P(2, 2), sentinel: P(3, 2) },
      status: { sentinel: 'exhausted' },
    });
    state.barriers = [
      { seg: segKey(P(6, 6), P(7, 6)), temporary: { creatorId: 'sentinel', player: 1 } },
    ];
    const target = {
      copyCharacterId: 'sentinel',
      copiedTarget: { seg: segKey(P(2, 2), P(2, 3)) },
    };
    const active = run(state, activate('shapeshifter'));
    expect(legalCommands(active)).toContainEqual({ type: 'action', target });
    const result = run(active, action(target, 8));
    expect(result.barriers).toEqual([
      { seg: segKey(P(2, 2), P(2, 3)), temporary: { creatorId: 'shapeshifter', player: 0 } },
    ]);
  });

  it('Monk Vault moves exactly two segments, ignores one obstruction, and cannot return or land occupied', () => {
    const state = m4Fixture({
      positions: { monk: P(0, 0), warrior: P(1, 0), druid: P(8, 8) },
      barriers: [segKey(P(0, 0), P(1, 1)), segKey(P(1, 1), P(2, 0))],
      stacks: [[card(5)], [card(2)], [card(3)]],
    });
    state.stacks[0]!.pos = P(1, 0);
    const active = run(state, activate('monk'));
    expect(legalCommands(active)).toContainEqual({ type: 'dash', to: P(2, 0) });
    expect(legalCommands(active)).toContainEqual({ type: 'move', to: P(2, 0) });
    expect(legalCommands(active)).not.toContainEqual({ type: 'move', to: P(1, 0) });
    expect(legalCommands(active)).not.toContainEqual({ type: 'move', to: P(0, 0) });
    const moved = run(active, { type: 'move', to: P(2, 0) });
    expect(moved.characters.monk!.pos).toBe(P(2, 0));
    expect(moved.players[0]!.score).toBe(0);
    expect(moved.stacks[0]!.cards).toEqual([card(5)]);

    state.barriers.push({ seg: segKey(P(1, 0), P(2, 0)) });
    const blocked = run(state, activate('monk'));
    expect(legalCommands(blocked)).not.toContainEqual({ type: 'move', to: P(2, 0) });

    state.barriers = [];
    state.characters.warlock!.pos = P(2, 0);
    const occupied = run(state, activate('monk'));
    expect(legalCommands(occupied)).not.toContainEqual({ type: 'move', to: P(2, 0) });
  });

  it('lets Monk Dash with Vault once, then leaves only ordinary one-segment Move', () => {
    const state = m4Fixture({
      positions: { monk: P(0, 0), warrior: P(1, 0), druid: P(8, 8) },
      barriers: [segKey(P(0, 0), P(1, 1)), segKey(P(1, 1), P(2, 0))],
    });
    const active = run(state, activate('monk'));
    expect(legalCommands(active)).toContainEqual({ type: 'dash', to: P(2, 0) });

    const enhancedDash = run(active, { type: 'dash', to: P(2, 0) });
    expect(enhancedDash.characters.monk!.enhancedMovementUsed).toBe(true);
    expect(legalCommands(enhancedDash)).toContainEqual({ type: 'move', to: P(3, 0) });
    expect(legalCommands(enhancedDash)).not.toContainEqual({ type: 'move', to: P(2, 2) });
    expect(() => apply(enhancedDash, { type: 'move', to: P(2, 2) })).toThrow(/legal normal movement/);

    const ordinaryMove = run(enhancedDash, { type: 'move', to: P(3, 0) });
    expect(ordinaryMove.characters.monk).toMatchObject({ pos: P(3, 0), status: 'exhausted' });
    expect(ordinaryMove.characters.monk!.enhancedMovementUsed).toBe(false);
  });

  it('allows Inspire to use Monk Vault without spending the Monk own-activation allowance', () => {
    const state = m4Fixture({
      positions: {
        monk: P(0, 0),
        bard: P(2, 2),
        warrior: P(8, 8),
        druid: P(8, 0),
        cleric: P(0, 8),
        sentinel: P(8, 6),
        assassin: P(0, 2),
        paladin: P(8, 2),
        warlock: P(0, 4),
        necromancer: P(8, 4),
        shapeshifter: P(0, 6),
      },
    });
    const active = run(state, activate('bard'));
    const target = { characterId: 'monk', to: P(2, 0) };
    expect(legalCommands(active)).toContainEqual({ type: 'action', target });

    const inspired = run(active, action(target, 10));
    expect(inspired.characters.monk).toMatchObject({ pos: P(2, 0), enhancedMovementUsed: false });
    const monkActive = run(inspired, { type: 'endActivation' }, activate('monk'));
    expect(legalCommands(monkActive)).toContainEqual({ type: 'move', to: P(4, 0) });
  });
});

describe('engine-driven character selection', () => {
  it('Random Draft selects a seeded subset from the requested pool and replays exactly', () => {
    const config = selectionConfig('randomDraft', 'coreOnly', 8);
    const first = createGame(config);
    const again = createGame(config);
    expect(first.characterOrder).toHaveLength(8);
    expect(first.characterOrder.every((id) => CORE_CHARACTERS.some((character) => character.id === id))).toBe(true);
    expect(first).toEqual(again);
    expect(replay(config, [])).toEqual(first);
    expect(first.log.some((entry) => entry.type === 'randomDraft')).toBe(true);

    const mixed = createGame(selectionConfig('randomDraft', 'mixed', 12));
    expect(mixed.characterOrder).toHaveLength(12);
    expect(mixed.characterOrder.every((id) => ALL_CHARACTERS.some((character) => character.id === id))).toBe(true);
  });

  it('Player Selection offers only unselected characters in seeded clockwise order and replays its commands', () => {
    const config = selectionConfig('playerSelection', 'mixed', 6);
    const initial = createGame(config);
    expect(initial.phase).toBe('selectCharacters');
    expect(initial.selectionPlayer).toBe(initial.setupPlayer);
    expect(legalCommands(initial)).toHaveLength(15);

    const chosen = ['paladin', 'warlock', 'monk', 'sentinel', 'assassin', 'warrior'];
    const commands: Command[] = [];
    let state = initial;
    const firstPlayer = initial.selectionPlayer;
    for (const [index, characterId] of chosen.entries()) {
      const command: Command = { type: 'selectCharacter', characterId };
      expect(legalCommands(state)).toContainEqual(command);
      state = apply(state, command).state;
      commands.push(command);
      if (index < chosen.length - 1) {
        expect(state.selectionPlayer).toBe((firstPlayer + index + 1) % state.players.length);
      }
    }

    expect(state.phase).toBe('placeCharacters');
    expect(state.characterOrder).toEqual(chosen);
    expect(replay(config, commands)).toEqual(state);

    let session = startSession(config);
    session = applyCommand(session, commands[0]!);
    expect(session.commands).toEqual([commands[0]]);
    expect(session.state.characterOrder).toContain((commands[0] as Extract<Command, { type: 'selectCharacter' }>).characterId);
  });

  it('rejects counts outside the selected pool and invalid player counts', () => {
    expect(() => createGame(selectionConfig('randomDraft', 'coreOnly', 11))).toThrow();
    expect(() => createGame(selectionConfig('randomDraft', 'mixed', 13))).toThrow();
    expect(() => createGame({ ...selectionConfig('playerSelection', 'coreOnly', 6), players: ['Ada'] })).toThrow();
    const alteredPool = selectionConfig('randomDraft', 'coreOnly', 6);
    alteredPool.characters[0] = { ...alteredPool.characters[0]!, name: 'Altered Warrior' };
    expect(() => createGame(alteredPool)).toThrow(/canonical roster/);
  });
});
