import { describe, expect, it } from 'vitest';
import {
  ADVANCED_CHARACTERS,
  BOT_STRATEGIES,
  CORE_CHARACTERS,
  apply,
  applyBotDecision,
  createGame,
  decisionPlayerIndex,
  legalCommands,
  replay,
  rollD20,
  type BotStrategy,
  type GameConfig,
  type Pos,
} from '../src/engine';
import { chooseBotCommand } from '../src/ai/bots';
import {
  applyCommand,
  startSession,
  stepBot,
  type GameSession,
} from '../src/app/session';
import { P, STACK, card, fixture, run } from './helpers';

function botConfig(
  strategies: [BotStrategy, BotStrategy] = ['hybrid', 'pointFocused'],
  seed = 42,
): GameConfig {
  return {
    players: ['Ada', 'Lin'],
    seats: strategies.map((strategy) => ({ controller: 'bot', strategy })),
    characters: [...CORE_CHARACTERS],
    stackSize: 3,
    seed,
    barrierCount: 0,
    characterPlacement: 'auto',
  };
}

function activatedHybridSession(seed: number): GameSession {
  const config = botConfig(['hybrid', 'hybrid'], seed);
  const activate = { type: 'activate', characterId: 'merchant' } as const;
  const state = apply(createGame(config), activate).state;
  return { config: state.config, commands: [activate], state };
}

describe('bot strategies', () => {
  it.each(BOT_STRATEGIES)('%s chooses only engine-offered commands deterministically', (strategy) => {
    const active = run(fixture({ seed: 777 }), { type: 'activate', characterId: 'c0' });
    const first = chooseBotCommand(active, strategy);
    expect(legalCommands(active)).toContainEqual(first.command);
    expect(chooseBotCommand(active, strategy)).toEqual(first);
    expect(first.rationale.length).toBeGreaterThan(0);
  });

  it.each(['ranger', 'monk'] as const)('%s can Dash while using enhanced movement only once', (characterId) => {
    const specialCharacter =
      characterId === 'ranger'
        ? CORE_CHARACTERS.find((character) => character.id === 'ranger')!
        : ADVANCED_CHARACTERS.find((character) => character.id === 'monk')!;
    const positions: Record<string, Pos> =
      characterId === 'ranger'
        ? { ranger: P(2, 3) }
        : {
            monk: P(0, 0),
            warrior: P(8, 0),
            druid: P(8, 8),
            bard: P(0, 8),
            cleric: P(0, 4),
            rogue: P(8, 4),
          };
    const active = run(
      fixture({
        characters: [...CORE_CHARACTERS.slice(0, 5), specialCharacter],
        positions,
      }),
      { type: 'activate', characterId },
    );
    const enhancedTo = characterId === 'ranger' ? P(5, 3) : P(2, 0);
    const ordinaryStart = characterId === 'ranger' ? P(3, 3) : P(1, 0);
    const enhancedAfterOrdinary = characterId === 'ranger' ? P(5, 3) : P(3, 0);
    const ordinaryAfterEnhanced = characterId === 'ranger' ? P(4, 3) : P(3, 0);
    const tooFarAfterEnhanced = characterId === 'ranger' ? P(3, 3) : P(4, 0);

    expect(legalCommands(active)).toContainEqual({ type: 'dash', to: enhancedTo });
    const humanSession: GameSession = {
      config: active.config,
      commands: [{ type: 'activate', characterId }],
      state: active,
    };
    const humanDash = applyCommand(humanSession, { type: 'dash', to: enhancedTo });
    expect(humanDash.state.characters[characterId]!.enhancedMovementUsed).toBe(true);
    expect(legalCommands(humanDash.state)).toContainEqual({ type: 'move', to: ordinaryAfterEnhanced });
    expect(legalCommands(humanDash.state)).not.toContainEqual({ type: 'move', to: tooFarAfterEnhanced });
    expect(() => apply(humanDash.state, { type: 'move', to: tooFarAfterEnhanced })).toThrow(
      /legal normal movement/,
    );

    const ordinaryFirst = run(active, { type: 'move', to: ordinaryStart });
    expect(ordinaryFirst.characters[characterId]!.enhancedMovementUsed).toBe(false);
    expect(legalCommands(ordinaryFirst)).toContainEqual({
      type: 'dash',
      to: enhancedAfterOrdinary,
    });

    const botState = {
      ...active,
      config: {
        ...active.config,
        seats: [
          { controller: 'bot' as const, strategy: 'hybrid' as const },
          { controller: 'bot' as const, strategy: 'hybrid' as const },
        ],
      },
    };
    const botDash = applyBotDecision(botState, {
      type: 'botDecision',
      strategy: 'hybrid',
      rationale: 'use the legal enhanced Dash',
      command: { type: 'dash', to: enhancedTo },
    }).state;
    expect(botDash.characters[characterId]!.enhancedMovementUsed).toBe(true);
    for (const strategy of BOT_STRATEGIES) {
      const choice = chooseBotCommand(botDash, strategy);
      expect(legalCommands(botDash)).toContainEqual(choice.command);
      expect(chooseBotCommand(botDash, strategy)).toEqual(choice);
      expect(choice.command.type).not.toBe('dash');
    }
    const botMove = applyBotDecision(botDash, {
      type: 'botDecision',
      strategy: 'hybrid',
      rationale: 'take the remaining one-segment Move',
      command: { type: 'move', to: ordinaryAfterEnhanced },
    }).state;
    expect(botMove.characters[characterId]).toMatchObject({
      pos: ordinaryAfterEnhanced,
      enhancedMovementUsed: false,
    });
  });
  it('uses Warlock DC 5 when evaluating its Destroy Action', () => {
    const warlock = ADVANCED_CHARACTERS.find((character) => character.id === 'warlock')!;
    const active = run(
      fixture({
        characters: [...CORE_CHARACTERS.slice(0, 5), warlock],
        positions: { warlock: P(0, 3) },
        stacks: [[card(4), card(9)], [card(2)], [card(3)]],
      }),
      { type: 'activate', characterId: 'warlock' },
    );
    const seedForFive = Array.from({ length: 1_000 }, (_, seed) => seed).find(
      (seed) => rollD20(seed)[0] === 5,
    );
    expect(seedForFive).toBeDefined();
    active.rng = seedForFive!;

    const choice = chooseBotCommand(active, 'obstructionFocused');
    expect(choice.command).toEqual({ type: 'action', target: { stackPos: STACK.crown } });
    expect(apply(active, choice.command).state.discard).toEqual([card(9)]);
  });

  it('keeps Sorcerer Teleport and ordinary Move mutually exclusive for bots', () => {
    const active = run(
      fixture({
        characters: [...CORE_CHARACTERS],
        positions: { sorcerer: P(2, 2), warrior: P(4, 2) },
      }),
      { type: 'activate', characterId: 'sorcerer' },
    );
    const botActive = {
      ...active,
      config: {
        ...active.config,
        seats: [
          { controller: 'bot' as const, strategy: 'hybrid' as const },
          { controller: 'bot' as const, strategy: 'hybrid' as const },
        ],
      },
    };
    const target = { characterId: 'warrior' };
    const afterMove = apply(botActive, { type: 'move', to: P(3, 2) }).state;
    expect(legalCommands(afterMove)).not.toContainEqual({ type: 'action', target });
    for (const strategy of BOT_STRATEGIES) {
      const choice = chooseBotCommand(afterMove, strategy);
      expect(choice.command.type).not.toBe('action');
      expect(legalCommands(afterMove)).toContainEqual(choice.command);
    }
    expect(() =>
      applyBotDecision(afterMove, {
        type: 'botDecision',
        strategy: 'hybrid',
        rationale: 'Teleport is unavailable after ordinary Move',
        command: { type: 'action', target },
      }),
    ).toThrow(/did not offer/);

    const seedForTwenty = Array.from({ length: 1_000 }, (_, seed) => seed).find(
      (seed) => rollD20(seed)[0] === 20,
    );
    expect(seedForTwenty).toBeDefined();
    const criticalStart = { ...botActive, rng: seedForTwenty! };
    const critical = applyBotDecision(criticalStart, {
      type: 'botDecision',
      strategy: 'hybrid',
      rationale: 'take the offered Teleport Action',
      command: { type: 'action', target },
    }).state;
    expect(critical.activation).toMatchObject({ moved: true, critical: true, bonusMovePending: true });
    expect(legalCommands(critical).every((command) => command.type === 'bonusMove')).toBe(true);

    const bonusChoice = chooseBotCommand(critical, 'hybrid');
    expect(bonusChoice.command.type).toBe('bonusMove');
    const afterBonus = applyBotDecision(critical, {
      type: 'botDecision',
      strategy: 'hybrid',
      rationale: bonusChoice.rationale,
      command: bonusChoice.command,
    }).state;
    expect(afterBonus.activation).toBeNull();
    expect(legalCommands(afterBonus).some((command) => command.type === 'move')).toBe(false);
  });

  it('point-focused chooses a legal move that immediately scores over non-scoring options', () => {
    const state = run(
      fixture({
        positions: { c0: P(2, 2) },
        stacks: [[card(2), card(9)], [card(3)], [card(4)]],
      }),
      { type: 'activate', characterId: 'c0' },
    );
    const choice = chooseBotCommand(state, 'pointFocused');
    expect(['move', 'dash']).toContain(choice.command.type);
    if (choice.command.type === 'move' || choice.command.type === 'dash') {
      expect(choice.command.to).toBe(STACK.crown);
    }
    expect(legalCommands(state)).toContainEqual(choice.command);
    expect(choice.rationale).toContain('9 points');
  });

  it('Hybrid takes a clear scoring opportunity and reports both normalized priorities', () => {
    const state = run(
      fixture({
        positions: { c0: P(2, 2) },
        stacks: [[card(2), card(9)], [card(3)], [card(4)]],
      }),
      { type: 'activate', characterId: 'c0' },
    );
    const choice = chooseBotCommand(state, 'hybrid');

    expect(choice.command).toEqual({ type: 'move', to: STACK.crown });
    expect(legalCommands(state)).toContainEqual(choice.command);
    expect(choice.rationale).toContain('50/50 normalized');
    expect(choice.rationale).toContain('scoring');
    expect(choice.rationale).toContain('obstruction');
  });

  it('Hybrid chooses an available elimination when no immediate score competes with it', () => {
    const state = run(
      fixture({
        characters: [...CORE_CHARACTERS],
        positions: { warrior: P(2, 2), bard: P(3, 2) },
        stacks: [[], [card(2)], [card(3)]],
        seed: 12,
      }),
      { type: 'activate', characterId: 'warrior' },
    );
    const successfulRollState = Array.from({ length: 100 }, (_, seed) => seed).find((seed) => {
      const roll = rollD20(seed)[0];
      return roll >= 8 && roll < 20;
    });
    expect(successfulRollState).toBeDefined();
    state.rng = successfulRollState!;

    const choice = chooseBotCommand(state, 'hybrid');
    expect(choice.command).toEqual({ type: 'action', target: { characterId: 'bard' } });
    expect(legalCommands(state)).toContainEqual(choice.command);
    expect(choice.rationale).toContain('50/50 normalized');
  });

  it('obstruction-focused chooses a legal elimination when its simulated roll succeeds', () => {
    const state = run(
      fixture({
        characters: [...CORE_CHARACTERS],
        positions: { warrior: P(2, 2), bard: P(3, 2) },
        seed: 12,
      }),
      { type: 'activate', characterId: 'warrior' },
    );
    const successfulRollState = Array.from({ length: 100 }, (_, seed) => seed).find(
      (seed) => rollD20(seed)[0] >= 8,
    );
    expect(successfulRollState).toBeDefined();
    state.rng = successfulRollState!;

    const choice = chooseBotCommand(state, 'obstructionFocused');
    expect(choice.command).toEqual({ type: 'action', target: { characterId: 'bard' } });
    expect(legalCommands(state)).toContainEqual(choice.command);
    expect(choice.rationale).toContain('opponent options');
  });

  it('the engine rejects bot decisions that were not in its legal command list', () => {
    const session = startSession(botConfig(['hybrid', 'hybrid']));
    const seat = session.config.seats![decisionPlayerIndex(session.state)]!;
    if (seat.controller !== 'bot') throw new Error('Expected the active seat to be a bot');
    const decision = {
      type: 'botDecision',
      strategy: seat.strategy,
      rationale: 'test invalid command rejection',
      command: { type: 'move', to: 999 },
    } as const;
    expect(() => replay(session.config, [decision])).toThrow(/did not offer/);
  });

  it.each(['dash', 'shortRest', 'noAction'] as const)(
    'can choose and finish the %s branch of an activation',
    (commandType) => {
      let session: GameSession | undefined;
      for (let seed = 0; seed < 2000; seed++) {
        const candidate = activatedHybridSession(seed);
        if (chooseBotCommand(candidate.state, 'hybrid').command.type === commandType) {
          session = candidate;
          break;
        }
      }
      expect(session, `a seeded legal choice for ${commandType} should be found`).toBeDefined();
      let current = session!;
      const first = stepBot(current);
      const record = first.commands.at(-1);
      expect(record?.type).toBe('botDecision');
      if (record?.type !== 'botDecision') throw new Error('The bot choice was not recorded.');
      expect(record.command.type).toBe(commandType);
      expect(legalCommands(current.state)).toContainEqual(record.command);
      current = first;

      let steps = 0;
      while (current.state.phase === 'activation') {
        expect(steps).toBeLessThan(10);
        current = stepBot(current);
        steps++;
      }
      expect(['turn', 'restore', 'gameOver']).toContain(current.state.phase);
    },
  );
});

describe('bot turn completion', () => {
  it('resolves Merchant Trade and a natural-20 bonus move as recorded bot commands', () => {
    const config: GameConfig = { ...botConfig(['pointFocused', 'pointFocused'], 314), manualDice: true };
    let state = createGame(config);
    state.characters.bard!.pos = P(0, 0);
    state.characters.merchant!.pos = P(2, 3);
    state.characters.ranger!.status = 'exhausted';
    state.stacks[0]!.cards = [card(2), card(4), card(9)];
    state = apply(state, { type: 'activate', characterId: 'bard' }).state;
    state = apply(state, {
      type: 'action',
      target: { characterId: 'merchant', to: STACK.crown },
      roll: 20,
    }).state;
    expect(state.phase).toBe('trade');
    let session: GameSession = {
      config: state.config,
      commands: [
        { type: 'activate', characterId: 'bard' },
        { type: 'action', target: { characterId: 'merchant', to: STACK.crown }, roll: 20 },
      ],
      state,
    };

    session = stepBot(session);
    expect(session.commands.at(-1)).toMatchObject({
      type: 'botDecision',
      command: { type: 'merchantReveal' },
    });
    session = stepBot(session);
    expect(session.commands.at(-1)).toMatchObject({
      type: 'botDecision',
      command: { type: 'merchantTrade' },
    });
    expect(session.state.activation?.bonusMovePending).toBe(true);
    const bonusOptions = legalCommands(session.state);
    session = stepBot(session);
    const bonus = session.commands.at(-1);
    expect(bonus).toMatchObject({ type: 'botDecision', command: { type: 'bonusMove' } });
    if (bonus?.type !== 'botDecision') throw new Error('The bonus move decision was not recorded.');
    expect(bonusOptions).toContainEqual(bonus.command);
    expect(session.state.log.some((entry) => entry.type === 'botDecision')).toBe(true);
  });

  it('restores instead of skipping when no ready character can move or act', () => {
    const state = fixture({
      characters: Array.from({ length: 6 }, (_, index) => ({ id: `c${index}`, name: `C${index}` })),
      positions: { c1: P(8, 0) },
      status: { c0: 'exhausted', c2: 'eliminated', c3: 'eliminated', c4: 'eliminated', c5: 'eliminated' },
      barriers: ['7-8', '8-17', '8-16'],
    });
    state.config.seats = [
      { controller: 'bot', strategy: 'obstructionFocused' },
      { controller: 'bot', strategy: 'hybrid' },
    ];
    state.phase = 'restore';
    state.lastActivated = null;
    state.currentPlayer = 0;
    const session: GameSession = { config: state.config, commands: [], state };

    expect(legalCommands(state)).toContainEqual({ type: 'restore', characterId: 'c0' });
    expect(legalCommands(state)).toContainEqual({ type: 'skipRestore' });
    const restored = stepBot(session);
    expect(restored.commands.at(-1)).toMatchObject({
      type: 'botDecision',
      command: { type: 'restore', characterId: 'c0' },
    });
    expect(restored.state.characters.c0!.status).toBe('ready');
  });
});

describe('bot setup', () => {
  it('runs bot player selection, character placement and barrier placement through legal commands', () => {
    const config: GameConfig = {
      players: ['Ada', 'Lin'],
      seats: [
        { controller: 'bot', strategy: 'hybrid' },
        { controller: 'bot', strategy: 'obstructionFocused' },
      ],
      characters: [...CORE_CHARACTERS],
      characterSelection: { mode: 'playerSelection', pool: 'coreOnly', count: 6 },
      stackSize: 3,
      seed: 19,
      barrierCount: 2,
      characterPlacement: 'manual',
    };
    let session = startSession(config);
    let steps = 0;
    while (session.state.phase !== 'turn' && session.state.phase !== 'gameOver') {
      expect(steps).toBeLessThan(100);
      session = stepBot(session);
      const command = session.commands.at(-1);
      expect(command?.type).toBe('botDecision');
      if (command?.type === 'botDecision') {
        expect(legalCommands(replay(config, session.commands.slice(0, -1)))).toContainEqual(command.command);
      }
      steps++;
    }

    expect(session.state.phase).toBe('turn');
    expect(session.state.characterOrder).toHaveLength(6);
    expect(session.state.barriers).toHaveLength(2);
    expect(session.state.log.some((entry) => entry.type === 'botDecision')).toBe(true);

  });

  it('keeps bot steps deterministic', () => {
    const config = botConfig(['hybrid', 'pointFocused'], 321);
    let first = startSession(config);
    let second = startSession(config);
    for (let index = 0; index < 24 && !first.state.result; index++) {
      first = stepBot(first);
      second = stepBot(second);
      expect(second.commands).toEqual(first.commands);
      expect(second.state).toEqual(first.state);
    }

    expect(replay(config, first.commands)).toEqual(first.state);
  });

  it('hands control from a human seat to a bot and back without allowing human commands on the bot seat', () => {
    const baseConfig: GameConfig = {
      ...botConfig(['hybrid', 'hybrid']),
      seats: [{ controller: 'human' }, { controller: 'bot', strategy: 'hybrid' }],
    };
    const seed = Array.from({ length: 100 }, (_, index) => index).find(
      (candidate) => createGame({ ...baseConfig, seed: candidate }).currentPlayer === 0,
    );
    expect(seed).toBeDefined();
    let session = startSession({ ...baseConfig, seed: seed! });
    expect(decisionPlayerIndex(session.state)).toBe(0);
    session = applyCommand(session, { type: 'activate', characterId: 'ranger' });
    session = applyCommand(session, { type: 'noAction' });
    session = applyCommand(session, { type: 'endActivation' });
    expect(decisionPlayerIndex(session.state)).toBe(1);
    expect(() => applyCommand(session, legalCommands(session.state)[0]!)).toThrow(/controlled by a bot/);

    let steps = 0;
    while (decisionPlayerIndex(session.state) === 1 && session.state.phase !== 'gameOver') {
      expect(steps).toBeLessThan(100);
      session = stepBot(session);
      steps++;
    }
    expect(decisionPlayerIndex(session.state)).toBe(0);
    expect(steps).toBeGreaterThan(0);
  });
});

describe('human/bot setup matrix', () => {
  it('supports every seat count from 2–6 and every human count from 0–N', () => {
    const tested: Array<{ players: number; humans: number; botSteps: number }> = [];
    const usedStrategies = new Set<BotStrategy>();
    for (let players = 2; players <= 6; players++) {
      for (let humans = 0; humans <= players; humans++) {
        const botSeats = Array.from({ length: players - humans }, (_, index) => ({
          controller: 'bot' as const,
          strategy: BOT_STRATEGIES[(players + humans + index) % BOT_STRATEGIES.length]!,
        }));
        const config: GameConfig = {
          players: Array.from({ length: players }, (_, index) => `P${index + 1}`),
          seats: [...Array.from({ length: humans }, () => ({ controller: 'human' as const })), ...botSeats],
          characters: [...CORE_CHARACTERS],
          characterSelection: { mode: 'playerSelection', pool: 'coreOnly', count: 6 },
          stackSize: 3,
          seed: players * 100 + humans,
          barrierCount: 1,
          characterPlacement: 'manual',
        };
        let session = startSession(config);
        let commands = 0;
        let botSteps = 0;
        while (session.state.phase !== 'turn' && session.state.phase !== 'gameOver') {
          expect(commands, `setup stalled at N=${players}, H=${humans}`).toBeLessThan(100);
          const seat = config.seats![decisionPlayerIndex(session.state)]!;
          if (seat.controller === 'bot') {
            usedStrategies.add(seat.strategy);
            const before = session.state;
            session = stepBot(session);
            botSteps++;
            const recorded = session.commands.at(-1);
            expect(recorded?.type).toBe('botDecision');
            if (recorded?.type === 'botDecision') {
              expect(legalCommands(before)).toContainEqual(recorded.command);
            }
          } else {
            const legal = legalCommands(session.state);
            const command = legal.find((choice) => choice.type !== 'shortRest') ?? legal[0];
            expect(command, `human setup seat had no command at N=${players}, H=${humans}`).toBeDefined();
            session = applyCommand(session, command!);
          }
          commands++;
        }
        expect(session.state.phase, `setup did not finish at N=${players}, H=${humans}`).toBe('turn');
        expect(session.config.seats?.filter((seat) => seat.controller === 'human')).toHaveLength(humans);
        expect(session.state.characterOrder).toHaveLength(6);
        tested.push({ players, humans, botSteps });
      }
    }

    expect(tested).toHaveLength(25);
    expect(usedStrategies).toEqual(new Set(BOT_STRATEGIES));
    expect(tested.some((item) => item.players === 2 && item.humans === 0 && item.botSteps > 0)).toBe(true);
    expect(tested.some((item) => item.players === 6 && item.humans === 6 && item.botSteps === 0)).toBe(true);
  });
});
