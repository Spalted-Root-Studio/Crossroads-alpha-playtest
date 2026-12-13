import {
  applyBotDecision as applyEngineBotDecision,
  apply as applyEngine,
  createGame,
  decisionPlayerIndex,
  legalCommands,
  sameTarget,
  seatForPlayer,
  type BotDecisionRecord,
  type Command,
  type GameConfig,
  type GameState,
  type HistoryCommand,
} from '../engine';
import { clone } from '../engine/clone';
import { chooseBotCommand } from '../ai/bots';

export interface GameSession {
  config: GameConfig;
  commands: HistoryCommand[];
  state: GameState;
}

export function startSession(config: GameConfig): GameSession {
  const savedConfig = clone(config);
  return {
    config: savedConfig,
    commands: [],
    state: createGame(savedConfig),
  };
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'undefined';
}

function commandIsOffered(offered: Command, requested: Command): boolean {
  if (offered.type !== requested.type) return false;
  if (offered.type === 'action' && requested.type === 'action') {
    return sameTarget(offered.target, requested.target);
  }
  return canonical(offered) === canonical(requested);
}

export function applyCommand(session: GameSession, command: Command): GameSession {
  if (seatForPlayer(session.config, decisionPlayerIndex(session.state)).controller === 'bot') {
    throw new Error('This seat is controlled by a bot.');
  }
  if (!legalCommands(session.state).some((offered) => commandIsOffered(offered, command))) {
    throw new Error('The selected command is not currently legal.');
  }
  const state = applyEngine(session.state, command).state;
  return {
    config: session.config,
    commands: [...session.commands, clone(command)],
    state,
  };
}

export function stepBot(session: GameSession): GameSession {
  const player = decisionPlayerIndex(session.state);
  const seat = seatForPlayer(session.config, player);
  if (seat.controller !== 'bot') throw new Error('The active seat is controlled by a human.');

  const choice = chooseBotCommand(session.state, seat.strategy);
  const decision: BotDecisionRecord = {
    type: 'botDecision',
    strategy: seat.strategy,
    rationale: choice.rationale,
    command: choice.command,
  };
  const state = applyEngineBotDecision(session.state, decision).state;
  return {
    config: session.config,
    commands: [...session.commands, clone(decision)],
    state,
  };
}
