import {
  applyBotDecision as applyEngineBotDecision,
  apply as applyEngine,
  createGame,
  decisionPlayerIndex,
  ENGINE_VERSION,
  legalCommands,
  PLAYTEST_RULESET,
  seatForPlayer,
  replay,
  RULEBOOK,
  sameTarget,
  BOT_STRATEGIES,
  type BotDecisionRecord,
  type BotStrategy,
  type Command,
  type GameConfig,
  type GameState,
  type HistoryCommand,
  type LogEntry,
  type PlayerSeat,
  isStrategicMonteCarloDecisionDiagnostics,
} from '../engine';
import { clone } from '../engine/clone';
import { chooseBotCommand } from '../ai/bots';

const REPLAY_FORMAT = 'crossroads-playtest-replay';
const REPLAY_SCHEMA_VERSION = 1;
const COMMAND_TYPES = new Set([
  'selectCharacter',
  'placeCharacter',
  'placeBarrier',
  'activate',
  'move',
  'dash',
  'shortRest',
  'noAction',
  'action',
  'merchantReveal',
  'merchantBargainStart',
  'merchantTrade',
  'merchantBargain',
  'bonusMove',
  'endActivation',
  'restore',
  'skipRestore',
]);

export interface GameSession {
  config: GameConfig;
  commands: HistoryCommand[];
  /** Number of commands currently applied; later commands are retained for redo. */
  cursor: number;
  state: GameState;
}

export interface CommandHistoryStep {
  cursor: number;
  command: HistoryCommand;
  events: LogEntry[];
}

interface ReplayFile {
  format: typeof REPLAY_FORMAT;
  schemaVersion: typeof REPLAY_SCHEMA_VERSION;
  engineVersion: string;
  rulebookCommit: string;
  playtestRuleset: typeof PLAYTEST_RULESET;
  config: GameConfig;
  commands: HistoryCommand[];
}

export function startSession(config: GameConfig): GameSession {
  const savedConfig = clone(config);
  return {
    config: savedConfig,
    commands: [],
    cursor: 0,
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
  if (offered.type === 'dash' && requested.type === 'dash' && offered.to !== null) {
    return offered.to === requested.to;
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
  const commands = [...session.commands.slice(0, session.cursor), clone(command)];
  return { config: session.config, commands, cursor: commands.length, state };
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
    ...(choice.strategicMonteCarloDiagnostics
      ? { strategicMonteCarloDiagnostics: choice.strategicMonteCarloDiagnostics }
      : {}),
  };
  const state = applyEngineBotDecision(session.state, decision).state;
  const commands = [...session.commands.slice(0, session.cursor), clone(decision)];
  return { config: session.config, commands, cursor: commands.length, state };
}

export function undoSession(session: GameSession): GameSession {
  if (session.cursor === 0) throw new Error('There is no command to undo.');
  return seekSession(session, session.cursor - 1);
}

export function redoSession(session: GameSession): GameSession {
  if (session.cursor >= session.commands.length) throw new Error('There is no command to redo.');
  return seekSession(session, session.cursor + 1);
}

export function seekSession(session: GameSession, cursor: number): GameSession {
  if (!Number.isSafeInteger(cursor) || cursor < 0 || cursor > session.commands.length) {
    throw new Error(`The history cursor must be an integer from 0 to ${session.commands.length}.`);
  }
  return {
    ...session,
    cursor,
    state: replay(session.config, session.commands.slice(0, cursor)),
  };
}

export function commandHistorySteps(session: GameSession): CommandHistoryStep[] {
  let state = createGame(session.config);
  return session.commands.map((command, index) => {
    const result =
      command.type === 'botDecision'
        ? applyEngineBotDecision(state, command)
        : applyEngine(state, command);
    state = result.state;
    return { cursor: index + 1, command, events: result.events };
  });
}

export function serializeReplay(session: GameSession): string {
  const replayFile: ReplayFile = {
    format: REPLAY_FORMAT,
    schemaVersion: REPLAY_SCHEMA_VERSION,
    engineVersion: ENGINE_VERSION,
    rulebookCommit: RULEBOOK.commit,
    playtestRuleset: PLAYTEST_RULESET,
    config: session.config,
    commands: session.commands.slice(0, session.cursor),
  };
  return JSON.stringify(replayFile, null, 2);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCharacterDef(value: unknown): boolean {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.name !== 'string') return false;
  if (value.action !== undefined && typeof value.action !== 'string') return false;
  if (value.dc !== undefined && typeof value.dc !== 'number') return false;
  if (value.dashDc !== undefined && typeof value.dashDc !== 'number') return false;
  return value.passives === undefined || (Array.isArray(value.passives) && value.passives.every((item) => typeof item === 'string'));
}

function isPlayerSeat(value: unknown): value is PlayerSeat {
  if (!isRecord(value)) return false;
  if (value.controller === 'human') return value.strategy === undefined;
  return value.controller === 'bot' && BOT_STRATEGIES.includes(value.strategy as BotStrategy);
}

function isGameConfig(value: unknown): value is GameConfig {
  if (!isRecord(value)) return false;
  if (value.map !== undefined && value.map !== 'standard' && value.map !== 'starter') return false;
  if (!Array.isArray(value.players) || !value.players.every((player) => typeof player === 'string')) return false;
  if (value.matchMode !== undefined && value.matchMode !== 'freeForAll' && value.matchMode !== 'teams') return false;
  if (value.matchMode === 'teams' && value.players.length !== 4 && value.players.length !== 6) return false;
  if (value.seats !== undefined && (!Array.isArray(value.seats) || !value.seats.every(isPlayerSeat))) return false;
  if (Array.isArray(value.seats) && value.seats.length !== value.players.length) return false;
  if (!Array.isArray(value.characters) || !value.characters.every(isCharacterDef)) return false;
  if (!Number.isInteger(value.stackSize) || !Number.isInteger(value.seed)) return false;
  if (
    value.characterSelection !== undefined &&
    (!isRecord(value.characterSelection) ||
      (value.characterSelection.mode !== 'randomDraft' && value.characterSelection.mode !== 'playerSelection') ||
      (value.characterSelection.pool !== 'coreOnly' && value.characterSelection.pool !== 'mixed') ||
      !Number.isInteger(value.characterSelection.count))
  ) {
    return false;
  }
  if (value.manualDice !== undefined && typeof value.manualDice !== 'boolean') return false;
  if (value.barrierCount !== undefined && !Number.isInteger(value.barrierCount)) return false;
  if (value.attackRule !== undefined) return false;
  if (
    value.characterPlacement !== undefined &&
    value.characterPlacement !== 'auto' &&
    value.characterPlacement !== 'manual' &&
    !isRecord(value.characterPlacement)
  ) {
    return false;
  }
  const expectedStackCount = value.map === 'starter' ? 1 : 3;
  if (value.stackPositions !== undefined && (!Array.isArray(value.stackPositions) || value.stackPositions.length !== expectedStackCount)) {
    return false;
  }
  return true;
}

function isCommand(value: unknown): value is Command {
  return isRecord(value) && typeof value.type === 'string' && COMMAND_TYPES.has(value.type);
}

function isHistoryCommand(value: unknown): value is HistoryCommand {
  if (!isRecord(value)) return false;
  if (value.type !== 'botDecision') return isCommand(value);
  return (
    BOT_STRATEGIES.includes(value.strategy as BotStrategy) &&
    typeof value.rationale === 'string' &&
    isCommand(value.command) &&
    (value.strategicMonteCarloDiagnostics === undefined ||
      (value.strategy === 'strategicMonteCarlo' &&
        isStrategicMonteCarloDecisionDiagnostics(value.strategicMonteCarloDiagnostics)))
  );
}

function decodeReplay(value: unknown): ReplayFile {
  if (!isRecord(value) || value.format !== REPLAY_FORMAT || value.schemaVersion !== REPLAY_SCHEMA_VERSION) {
    throw new Error('This is not a supported Crossroads playtest replay.');
  }
  if (typeof value.engineVersion !== 'string') throw new Error('The replay engine version is invalid.');
  if (
    value.engineVersion !== ENGINE_VERSION ||
    value.rulebookCommit !== RULEBOOK.commit ||
    canonical(value.playtestRuleset) !== canonical(PLAYTEST_RULESET)
  ) {
    throw new Error('This replay was created for a different engine or rulebook revision, or a different experimental playtest ruleset.');
  }
  if (!isGameConfig(value.config)) throw new Error('The replay configuration is invalid.');
  if (!Array.isArray(value.commands) || !value.commands.every(isHistoryCommand)) {
    throw new Error('The replay command history is invalid.');
  }
  return {
    format: REPLAY_FORMAT,
    schemaVersion: REPLAY_SCHEMA_VERSION,
    engineVersion: value.engineVersion,
    rulebookCommit: RULEBOOK.commit,
    playtestRuleset: PLAYTEST_RULESET,
    config: value.config,
    commands: value.commands,
  };
}

export function deserializeReplay(text: string): GameSession {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'unknown parse error';
    throw new Error(`Replay file is not valid JSON: ${detail}`);
  }
  const replayFile = decodeReplay(value);
  const config = clone(replayFile.config);
  const commands = clone(replayFile.commands);
  const state = replay(config, commands);
  return {
    config,
    commands,
    cursor: commands.length,
    state,
  };
}
