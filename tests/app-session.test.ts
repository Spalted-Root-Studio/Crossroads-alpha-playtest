import { describe, expect, it } from 'vitest';
import {
  CORE_CHARACTERS,
  createGame,
  decisionPlayerIndex,
  legalCommands,
  type GameConfig,
} from '../src/engine';
import { applyCommand, startSession, stepBot } from '../src/app/session';

function gameConfig(): GameConfig {
  return {
    players: ['Ada', 'Lin'],
    seats: [{ controller: 'human' }, { controller: 'human' }],
    characters: [...CORE_CHARACTERS],
    characterSelection: { mode: 'randomDraft', pool: 'coreOnly', count: 6 },
    stackSize: 3,
    seed: 42,
    barrierCount: 0,
    characterPlacement: 'auto',
  };
}

describe('browser game sessions', () => {
  it('accepts only engine-offered commands from human seats', () => {
    const session = startSession(gameConfig());
    const activate = legalCommands(session.state).find((command) => command.type === 'activate');
    expect(activate).toBeDefined();
    const active = applyCommand(session, activate!);

    expect(active.state.phase).toBe('activation');
    expect(active.commands).toEqual([activate]);
    expect(() => applyCommand(active, { type: 'move', to: 999 })).toThrow(
      'The selected command is not currently legal.',
    );
  });

  it('hands a mixed game from a human seat to a bot without accepting human bot commands', () => {
    const baseConfig: GameConfig = {
      ...gameConfig(),
      seats: [{ controller: 'human' }, { controller: 'bot', strategy: 'hybrid' }],
    };
    const seed = Array.from({ length: 100 }, (_, index) => index).find(
      (candidate) => createGame({ ...baseConfig, seed: candidate }).currentPlayer === 0,
    );
    expect(seed).toBeDefined();

    let session = startSession({ ...baseConfig, seed: seed! });
    expect(decisionPlayerIndex(session.state)).toBe(0);
    const activate = legalCommands(session.state).find((command) => command.type === 'activate');
    expect(activate).toBeDefined();
    session = applyCommand(session, activate!);
    session = applyCommand(session, { type: 'shortRest' });
    session = applyCommand(session, { type: 'endActivation' });

    expect(decisionPlayerIndex(session.state)).toBe(1);
    expect(() => applyCommand(session, legalCommands(session.state)[0]!)).toThrow(
      'This seat is controlled by a bot.',
    );
    const before = legalCommands(session.state);
    const botSession = stepBot(session);
    const decision = botSession.commands.at(-1);
    expect(decision?.type).toBe('botDecision');
    if (decision?.type === 'botDecision') expect(before).toContainEqual(decision.command);
  });
});
