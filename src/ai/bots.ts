import {
  apply,
  actionTargets,
  boardSizeForMap,
  cardPoints,
  canMoveOrAct,
  decisionPlayerIndex,
  isOccupied,
  isPositionBlocked,
  isSegmentBlocked,
  legalCommands,
  matchGroupIndexForPlayer,
  matchGroups,
  matchStandings,
  normalMoveDestinations,
  randInt,
  restoreCandidates,
  rollD20,
  segKey,
  type BotStrategy,
  type Command,
  type GameState,
  type StrategicMonteCarloDecisionSource,
  type StrategicMonteCarloDecisionDiagnostics,
} from '../engine';

export interface BotChoice {
  command: Command;
  rationale: string;
  strategicMonteCarloDiagnostics?: StrategicMonteCarloDecisionDiagnostics;
}

export interface StrategicMonteCarloConfig {
  searchLevel: 'fast' | 'balanced' | 'deep';
  preselectionLimit: number;
  candidateCount: number;
  rollouts: number;
  rolloutPolicy: 'hybrid' | 'planAheadLite';
  maxRolloutCommands: number;
  maxRolloutTurns: number;
  maxSearchNodes: number;
  maxEngineTransitions: number;
  maxTacticalDepth: number;
  maxTacticalBranching: number;
  winWeight: number;
  scoreDifferentialWeight: number;
  finalScoreWeight: number;
  finishingPositionWeight: number;
  tacticalWeight: number;
  positionalWeight: number;
}

export type StrategicMonteCarloConfigOverrides = Partial<StrategicMonteCarloConfig>;

export const PRESELECTION_LIMIT = 6;

const STRATEGIC_MONTE_CARLO_LEVELS: Readonly<Record<
  StrategicMonteCarloConfig['searchLevel'],
  Omit<StrategicMonteCarloConfig, 'searchLevel'>
>> = Object.freeze({
  fast: {
    preselectionLimit: PRESELECTION_LIMIT,
    candidateCount: 2,
    rollouts: 2,
    rolloutPolicy: 'planAheadLite',
    maxRolloutCommands: 60,
    maxRolloutTurns: 20,
    maxSearchNodes: 1_500,
    maxEngineTransitions: 4_000,
    maxTacticalDepth: 4,
    maxTacticalBranching: 2,
    winWeight: 45,
    scoreDifferentialWeight: 10,
    finalScoreWeight: 0,
    finishingPositionWeight: 0,
    tacticalWeight: 35,
    positionalWeight: 10,
  },
  balanced: {
    preselectionLimit: PRESELECTION_LIMIT,
    candidateCount: 4,
    rollouts: 8,
    rolloutPolicy: 'planAheadLite',
    maxRolloutCommands: 100,
    maxRolloutTurns: 30,
    maxSearchNodes: 4_000,
    maxEngineTransitions: 12_000,
    maxTacticalDepth: 4,
    maxTacticalBranching: 3,
    winWeight: 45,
    scoreDifferentialWeight: 10,
    finalScoreWeight: 0,
    finishingPositionWeight: 0,
    tacticalWeight: 35,
    positionalWeight: 10,
  },
  deep: {
    preselectionLimit: PRESELECTION_LIMIT,
    candidateCount: 6,
    rollouts: 16,
    rolloutPolicy: 'planAheadLite',
    maxRolloutCommands: 150,
    maxRolloutTurns: 40,
    maxSearchNodes: 10_000,
    maxEngineTransitions: 50_000,
    maxTacticalDepth: 4,
    maxTacticalBranching: 6,
    winWeight: 45,
    scoreDifferentialWeight: 10,
    finalScoreWeight: 0,
    finishingPositionWeight: 0,
    tacticalWeight: 35,
    positionalWeight: 10,
  },
});

export const DEFAULT_STRATEGIC_MONTE_CARLO_CONFIG: Readonly<StrategicMonteCarloConfig> = Object.freeze({
  searchLevel: 'fast',
  ...STRATEGIC_MONTE_CARLO_LEVELS.fast,
});

export interface StrategicMonteCarloDecisionProfile {
  decisionMilliseconds: number;
  legalCommandsConsidered: number;
  engineTransitions: number;
  planAheadSearchNodes: number;
  tacticalSearchNodes: number;
  positionalEvaluations: number;
  rolloutCommands: number;
  completedRollouts: number;
  truncatedRollouts: number;
  candidatePruningMilliseconds: number;
  tacticalSearchMilliseconds: number;
  monteCarloEvaluationMilliseconds: number;
  rolloutMilliseconds: number;
  averageMillisecondsPerRollout: number | null;
  simulatedCommandsPerSecond: number | null;
  candidatesPreselected: number;
  candidatesEvaluated: number;
  decisionSource: StrategicMonteCarloDecisionSource;
}

export type StrategicMonteCarloProfileSink = (profile: StrategicMonteCarloDecisionProfile) => void;

export function resolveStrategicMonteCarloConfig(
  overrides: StrategicMonteCarloConfigOverrides = {},
): StrategicMonteCarloConfig {
  const searchLevel = overrides.searchLevel ?? DEFAULT_STRATEGIC_MONTE_CARLO_CONFIG.searchLevel;
  if (!Object.hasOwn(STRATEGIC_MONTE_CARLO_LEVELS, searchLevel)) {
    throw new Error('Strategic Monte Carlo searchLevel must be fast, balanced or deep.');
  }
  const config: StrategicMonteCarloConfig = {
    searchLevel,
    ...STRATEGIC_MONTE_CARLO_LEVELS[searchLevel],
    ...overrides,
  };
  for (const [name, value, maximum] of [
    ['preselectionLimit', config.preselectionLimit, 100],
    ['candidateCount', config.candidateCount, 100],
    ['rollouts', config.rollouts, 1000],
    ['maxRolloutCommands', config.maxRolloutCommands, 1_000_000],
    ['maxRolloutTurns', config.maxRolloutTurns, 100_000],
    ['maxSearchNodes', config.maxSearchNodes, 1_000_000],
    ['maxEngineTransitions', config.maxEngineTransitions, 1_000_000],
    ['maxTacticalDepth', config.maxTacticalDepth, 12],
    ['maxTacticalBranching', config.maxTacticalBranching, 100],
  ] as const) {
    if (!Number.isSafeInteger(value) || value < 1 || value > maximum) {
      throw new Error(`Strategic Monte Carlo ${name} must be an integer from 1 to ${maximum}.`);
    }
  }
  if (config.candidateCount > config.preselectionLimit) {
    throw new Error('Strategic Monte Carlo candidateCount cannot exceed preselectionLimit.');
  }
  if (config.rolloutPolicy !== 'hybrid' && config.rolloutPolicy !== 'planAheadLite') {
    throw new Error('Strategic Monte Carlo rolloutPolicy must be hybrid or planAheadLite.');
  }
  for (const [name, value] of [
    ['winWeight', config.winWeight],
    ['scoreDifferentialWeight', config.scoreDifferentialWeight],
    ['finalScoreWeight', config.finalScoreWeight],
    ['finishingPositionWeight', config.finishingPositionWeight],
    ['tacticalWeight', config.tacticalWeight],
    ['positionalWeight', config.positionalWeight],
  ] as const) {
    if (!Number.isFinite(value) || value < 0) {
      throw new Error(`Strategic Monte Carlo ${name} must be a finite non-negative number.`);
    }
  }
  if (
    config.searchLevel !== 'fast' &&
    config.searchLevel !== 'balanced' &&
    config.searchLevel !== 'deep'
  ) {
    throw new Error('Strategic Monte Carlo searchLevel must be fast, balanced or deep.');
  }
  if (
    config.winWeight +
      config.scoreDifferentialWeight +
      config.finalScoreWeight +
      config.finishingPositionWeight +
      config.tacticalWeight +
      config.positionalWeight ===
    0
  ) {
    throw new Error('At least one Strategic Monte Carlo evaluation weight must be positive.');
  }
  return config;
}

type MutableDecisionProfile = {
  [Key in keyof StrategicMonteCarloDecisionProfile]: StrategicMonteCarloDecisionProfile[Key];
};

interface StrategicMonteCarloWorkContext {
  config: StrategicMonteCarloConfig;
  transitions: number;
  searchNodes: number;
  allowBudgetOverflow: boolean;
  completedRollouts: number;
  truncatedRollouts: number;
  observedWins: number;
  observedLosses: number;
  observedDraws: number;
  evaluatedUtilityTotal: number;
  evaluatedOutcomeCount: number;
  rolloutCommands: number;
  candidatesPreselected: number;
  candidatesEvaluated: number;
  rolloutsPerCandidate: number;
  profile?: MutableDecisionProfile;
}

class StrategicMonteCarloBudgetExceeded extends Error {
  constructor(readonly budget: 'search nodes' | 'engine transitions') {
    super(`Strategic Monte Carlo exceeded its ${budget} budget.`);
    this.name = 'StrategicMonteCarloBudgetExceeded';
  }
}

function createWorkContext(
  config: StrategicMonteCarloConfig,
  profileEnabled: boolean,
): StrategicMonteCarloWorkContext {
  return {
    config,
    transitions: 0,
    searchNodes: 0,
    allowBudgetOverflow: false,
    completedRollouts: 0,
    truncatedRollouts: 0,
    observedWins: 0,
    observedLosses: 0,
    observedDraws: 0,
    evaluatedUtilityTotal: 0,
    evaluatedOutcomeCount: 0,
    rolloutCommands: 0,
    candidatesPreselected: 0,
    candidatesEvaluated: 0,
    rolloutsPerCandidate: 0,
    ...(profileEnabled
      ? {
          profile: {
            decisionMilliseconds: 0,
            legalCommandsConsidered: 0,
            engineTransitions: 0,
            planAheadSearchNodes: 0,
            tacticalSearchNodes: 0,
            positionalEvaluations: 0,
            rolloutCommands: 0,
            completedRollouts: 0,
            truncatedRollouts: 0,
            candidatePruningMilliseconds: 0,
            tacticalSearchMilliseconds: 0,
            monteCarloEvaluationMilliseconds: 0,
            rolloutMilliseconds: 0,
            averageMillisecondsPerRollout: null,
            simulatedCommandsPerSecond: null,
            candidatesPreselected: 0,
            candidatesEvaluated: 0,
            decisionSource: 'monteCarlo',
          } satisfies MutableDecisionProfile,
        }
      : {}),
  };
}

function profileTime(context: StrategicMonteCarloWorkContext | undefined): number {
  return context?.profile ? globalThis.performance.now() : 0;
}

function addProfileTime(
  context: StrategicMonteCarloWorkContext | undefined,
  field:
    | 'candidatePruningMilliseconds'
    | 'tacticalSearchMilliseconds'
    | 'monteCarloEvaluationMilliseconds'
    | 'rolloutMilliseconds',
  startedAt: number,
): void {
  if (context?.profile) context.profile[field] += globalThis.performance.now() - startedAt;
}

function legalCommandsForSearch(
  state: GameState,
  context: StrategicMonteCarloWorkContext | undefined,
): Command[] {
  const commands = legalCommands(state);
  if (context?.profile) context.profile.legalCommandsConsidered += commands.length;
  return commands;
}

function applyForSearch(
  state: GameState,
  command: Command,
  context: StrategicMonteCarloWorkContext | undefined,
): GameState {
  if (context) {
    if (
      !context.allowBudgetOverflow &&
      context.transitions >= context.config.maxEngineTransitions
    ) {
      throw new StrategicMonteCarloBudgetExceeded('engine transitions');
    }
    context.transitions++;
    if (context.profile) context.profile.engineTransitions++;
  }
  return apply(state, command).state;
}

function countPlanAheadNode(context: StrategicMonteCarloWorkContext | undefined): void {
  if (!context) return;
  if (!context.allowBudgetOverflow && context.searchNodes >= context.config.maxSearchNodes) {
    throw new StrategicMonteCarloBudgetExceeded('search nodes');
  }
  context.searchNodes++;
  if (context.profile) context.profile.planAheadSearchNodes++;
}

function countTacticalSearchNode(context: StrategicMonteCarloWorkContext): void {
  if (!context.allowBudgetOverflow && context.searchNodes >= context.config.maxSearchNodes) {
    throw new StrategicMonteCarloBudgetExceeded('search nodes');
  }
  context.searchNodes++;
  if (context.profile) context.profile.tacticalSearchNodes++;
}

function countPositionEvaluation(context: StrategicMonteCarloWorkContext | undefined): void {
  if (context?.profile) context.profile.positionalEvaluations++;
}

function hash(value: string): number {
  let result = 0x811c9dc5;
  for (let index = 0; index < value.length; index++) {
    result = Math.imul(result ^ value.charCodeAt(index), 0x01000193);
  }
  return result >>> 0;
}

function chooseSeeded<T>(state: GameState, choices: readonly T[], salt: string): T {
  if (choices.length === 0) throw new Error('A bot cannot choose from an empty command list.');
  const seed =
    (state.rng ^
      Math.imul(state.log.length + 1, 0x9e3779b9) ^
      hash(`${state.config.seed}:${decisionPlayerIndex(state)}:${state.phase}:${salt}`)) >>>
    0;
  const [index] = randInt(seed, choices.length);
  return choices[index]!;
}

function progressCandidates(state: GameState, commands: Command[]): Command[] {
  const recentRests = state.log
    .slice(-40)
    .filter((entry) => entry.player === decisionPlayerIndex(state) && entry.type === 'shortRest').length;
  const withoutRest = commands.filter((command) => command.type !== 'shortRest');
  return recentRests > 0 && withoutRest.length > 0 ? withoutRest : commands;
}

function forcedRestore(state: GameState, commands: Command[]): BotChoice | null {
  if (
    state.phase !== 'restore' ||
    state.characterOrder.some((id) => canMoveOrAct(state, id))
  ) {
    return null;
  }
  const restores = commands.filter(
    (command): command is Extract<Command, { type: 'restore' }> => command.type === 'restore',
  );
  if (restores.length === 0) return null;
  return {
    command: chooseSeeded(state, restores, 'restore-to-avoid-stall'),
    rationale: 'restore an exhausted character because no ready character can move or act',
  };
}

function scoreGain(before: GameState, after: GameState, player: number): number {
  const beforeStanding = matchStandings(before.config, before.players)[matchGroupIndexForPlayer(before.config, player)]!;
  const afterStanding = matchStandings(after.config, after.players)[matchGroupIndexForPlayer(after.config, player)]!;
  return afterStanding.score - beforeStanding.score;
}

function actionCanScore(state: GameState, command: Extract<Command, { type: 'action' }>): boolean {
  const actorId = state.activation?.characterId;
  const actionId = state.config.characters.find((character) => character.id === actorId)?.action;
  if (actionId === 'inspire' || actionId === 'teleport') return true;
  if (actionId === 'shift') {
    const sourceId = command.target.copyCharacterId;
    const copiedAction = state.config.characters.find((character) => character.id === sourceId)?.action;
    if (copiedAction === 'inspire' || copiedAction === 'teleport') return true;
  }
  const [roll] = rollD20(state.rng);
  return roll === 20;
}

function canScoreWithCommand(state: GameState, command: Command): boolean {
  if (
    command.type === 'move' ||
    command.type === 'dash' ||
    command.type === 'bonusMove' ||
    command.type === 'merchantReveal' ||
    command.type === 'merchantBargainStart' ||
    command.type === 'merchantTrade' ||
    command.type === 'merchantBargain'
  ) {
    return true;
  }
  return command.type === 'action' && actionCanScore(state, command);
}

function bestImmediatePoints(state: GameState, player: number, tradeDepth = 3): number {
  let best = 0;
  for (const command of legalCommands(state)) {
    if (!canScoreWithCommand(state, command)) continue;
    const next = apply(state, command).state;
    const gain = scoreGain(state, next, player);
    if (gain > best) best = gain;
    if (tradeDepth > 0 && next.phase === 'trade' && next.pendingTrade) {
      best = Math.max(best, gain + bestImmediatePoints(next, player, tradeDepth - 1));
    }
  }
  return best;
}

function pointValue(state: GameState, command: Command, player: number): { value: number; now: number; next: number } {
  if (command.type !== 'activate' && !canScoreWithCommand(state, command)) {
    return { value: 0, now: 0, next: 0 };
  }
  const next = apply(state, command).state;
  const now = scoreGain(state, next, player);
  const nextValue =
    next.phase === 'activation' || next.phase === 'trade'
      ? bestImmediatePoints(next, player)
      : 0;
  return { value: now * 100 + nextValue, now, next: nextValue };
}

function choosePointFocused(state: GameState, commands: Command[]): BotChoice {
  if (!['turn', 'activation', 'trade'].includes(state.phase)) {
    return {
      command: chooseSeeded(state, commands, 'point-focused-setup'),
      rationale: 'No command in this setup stage can immediately score points.',
    };
  }

  const player = decisionPlayerIndex(state);
  const scored = commands.map((command) => ({ command, ...pointValue(state, command, player) }));
  const highest = Math.max(...scored.map((choice) => choice.value));
  const best = scored.filter((choice) => choice.value === highest);
  const choice = chooseSeeded(state, best, 'point-focused-tie');
  const detail =
    choice.now > 0
      ? `the simulated command scores ${choice.now} point${choice.now === 1 ? '' : 's'}`
      : choice.next > 0
        ? `the simulated command enables up to ${choice.next} immediate point${choice.next === 1 ? '' : 's'}`
        : 'no available command immediately scores, so the seed breaks the tie';
  return { command: choice.command, rationale: detail };
}

function availableOptions(state: GameState, exceptCharacterId: string | null): number {
  let count = 0;
  for (const id of state.characterOrder) {
    const character = state.characters[id]!;
    if (id === exceptCharacterId || character.status !== 'ready' || character.pos === null) continue;
    count += normalMoveDestinations(state, id).length;
  }
  return count;
}

function visibleTopPoints(state: GameState): number {
  return state.stacks.reduce((total, stack) => {
    const top = stack.cards.at(-1);
    return total + (top ? cardPoints(top) : 0);
  }, 0);
}

function obstructionImpact(before: GameState, after: GameState, actorId: string | null): number {
  let impact =
    availableOptions(before, actorId) -
    availableOptions(after, actorId);
  impact += visibleTopPoints(before) - visibleTopPoints(after);

  for (const id of before.characterOrder) {
    if (id === actorId) continue;
    const was = before.characters[id]!;
    const now = after.characters[id]!;
    if (was.status !== 'eliminated' && now.status === 'eliminated') {
      impact += was.status === 'ready' ? 100 : 60;
    } else if (was.status === 'ready' && now.status === 'exhausted') {
      impact += 1;
    } else if (was.status === 'eliminated' && now.status !== 'eliminated') {
      impact -= 25;
    }
  }
  return impact;
}

function bestImmediateObstruction(state: GameState, actorId: string | null): number {
  let best = 0;
  for (const command of legalCommands(state)) {
    const next = apply(state, command).state;
    best = Math.max(best, obstructionImpact(state, next, actorId));
  }
  return best;
}

function obstructionValue(state: GameState, command: Command): { value: number; impact: number; next: number } {
  const actorId =
    state.activation?.characterId ??
    (command.type === 'activate' ? command.characterId : null);
  const nextState = apply(state, command).state;
  const impact = obstructionImpact(state, nextState, actorId);
  const next =
    state.phase === 'turn' && nextState.phase === 'activation'
      ? bestImmediateObstruction(nextState, nextState.activation?.characterId ?? actorId)
      : 0;
  return { value: impact * 100 + next, impact, next };
}

function chooseObstructionFocused(state: GameState, commands: Command[]): BotChoice {
  const scored = commands.map((command) => ({ command, ...obstructionValue(state, command) }));
  const highest = Math.max(...scored.map((choice) => choice.value));
  const best = scored.filter((choice) => choice.value === highest);
  const choice = chooseSeeded(state, best, 'obstruction-focused-tie');
  const detail =
    choice.impact > 0
      ? `the simulated state removes ${choice.impact} opponent options or points`
      : choice.next > 0
        ? `the simulated state enables an obstruction worth ${choice.next} options or points`
        : 'no legal command currently hinders opponents, so the seed breaks the tie';
  return { command: choice.command, rationale: detail };
}

function normalizeScores(values: number[]): number[] {
  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  if (minimum === maximum) return values.map(() => 0);
  return values.map((value) => Math.round(((value - minimum) / (maximum - minimum)) * 10_000));
}

function chooseHybrid(state: GameState, commands: Command[]): BotChoice {
  if (!['turn', 'activation', 'trade', 'restore'].includes(state.phase)) {
    return {
      command: chooseSeeded(state, commands, 'hybrid-setup'),
      rationale: 'Setup uses a seeded choice among legal commands; the turn evaluation applies during play.',
    };
  }

  const player = decisionPlayerIndex(state);
  const evaluated = commands.map((command) => ({
    command,
    points: pointValue(state, command, player).value,
    obstruction: obstructionValue(state, command).value,
  }));
  const pointScores = normalizeScores(evaluated.map((choice) => choice.points));
  const obstructionScores = normalizeScores(evaluated.map((choice) => choice.obstruction));
  const combinedScores = evaluated.map((_, index) => pointScores[index]! + obstructionScores[index]!);
  const highest = Math.max(...combinedScores);
  const best = evaluated
    .map((choice, index) => ({
      ...choice,
      pointScore: pointScores[index]!,
      obstructionScore: obstructionScores[index]!,
      combined: combinedScores[index]!,
    }))
    .filter((choice) => choice.combined === highest);
  const choice = chooseSeeded(state, best, 'hybrid-balanced-tie');
  const pointWeight = (choice.pointScore / 10_000).toFixed(2);
  const obstructionWeight = (choice.obstructionScore / 10_000).toFixed(2);
  return {
    command: choice.command,
    rationale: `balanced scoring and obstruction priorities (50/50 normalized): scoring ${pointWeight}, obstruction ${obstructionWeight}`,
  };
}

const PLAN_AHEAD_COMMAND_LIMIT = 10;
const PLAN_AHEAD_TERMINAL_WIN_VALUE = 1_000_000;

function planAheadStateValue(state: GameState, rootPlayer: number): number {
  if (state.result) {
    if (state.result.winners.includes(rootPlayer)) return 1_000_000;
    return -1_000_000;
  }

  const rootGroupIndex = matchGroupIndexForPlayer(state.config, rootPlayer);
  const standings = matchStandings(state.config, state.players);
  const root = standings[rootGroupIndex]!;
  const opponentScore = Math.max(
    ...standings.filter((standing) => standing.index !== rootGroupIndex).map((standing) => standing.score),
  );

  const rootOptions = availableOptions(state, null);
  return (root.score - opponentScore) * 1_000 + rootOptions * 10 + visibleTopPoints(state);
}

function planAheadSearch(
  state: GameState,
  remaining: number,
  rootPlayer: number,
  context?: StrategicMonteCarloWorkContext,
): number {
  countPlanAheadNode(context);
  if (remaining === 0 || state.result) return planAheadStateValue(state, rootPlayer);

  const commands = progressCandidates(state, legalCommandsForSearch(state, context));
  if (commands.length === 0) return planAheadStateValue(state, rootPlayer);

  const actingPlayer = decisionPlayerIndex(state);
  const evaluated = commands.map((command) => {
    const next = applyForSearch(state, command, context);
    const gain = scoreGain(state, next, actingPlayer);
    const actingTeam = matchGroupIndexForPlayer(state.config, actingPlayer);
    const rootTeam = matchGroupIndexForPlayer(state.config, rootPlayer);
    const immediate = (actingTeam === rootTeam ? gain : -gain) * 100;
    return { command, next, immediate };
  });

  const sorted = [...evaluated].sort((left, right) => {
    if (right.immediate !== left.immediate) return right.immediate - left.immediate;
    const leftKey = `${left.command.type}:${JSON.stringify(left.command)}`;
    const rightKey = `${right.command.type}:${JSON.stringify(right.command)}`;
    return leftKey.localeCompare(rightKey);
  });

  const sameTeam = matchGroupIndexForPlayer(state.config, actingPlayer) === matchGroupIndexForPlayer(state.config, rootPlayer);
  let best = sameTeam ? -Infinity : Infinity;
  for (const candidate of sorted.slice(0, PLAN_AHEAD_COMMAND_LIMIT)) {
    const value =
      candidate.immediate +
      planAheadSearch(candidate.next, remaining - 1, rootPlayer, context);
    if (sameTeam) best = Math.max(best, value);
    else best = Math.min(best, value);
  }
  return best;
}

function choosePlanAhead(
  state: GameState,
  commands: Command[],
  context?: StrategicMonteCarloWorkContext,
): BotChoice {
  if (!['turn', 'activation', 'trade', 'restore'].includes(state.phase)) {
    return {
      command: chooseSeeded(state, commands, 'plan-ahead-setup'),
      rationale: 'Setup uses a seeded choice among legal commands; the three-ply search applies during play.',
    };
  }

  const rootPlayer = decisionPlayerIndex(state);
  const evaluated = commands.map((command) => {
    const next = applyForSearch(state, command, context);
    const gain = scoreGain(state, next, rootPlayer);
    const horizon = planAheadSearch(next, 2, rootPlayer, context);
    return { command, gain, horizon, value: gain * 100 + horizon };
  });
  const highest = Math.max(...evaluated.map((choice) => choice.value));
  const best = evaluated.filter((choice) => choice.value === highest);
  const choice = chooseSeeded(state, best, 'plan-ahead-tie');
  const detail =
    choice.gain > 0
      ? `the first of three decision plies scores ${choice.gain} point${choice.gain === 1 ? '' : 's'} and leads to the best searched horizon`
      : 'the three-ply search (this move plus two more decision plies) finds the strongest future position';
  return { command: choice.command, rationale: detail };
}

interface PlayerPositionPotential {
  value: number;
  readyHeroes: number;
  actionOptions: number;
  reachableStacks: number;
}

function playerTurnDistance(state: GameState, player: number, characterId: string): number {
  const currentPlayer = decisionPlayerIndex(state);
  const distance = (player - currentPlayer + state.players.length) % state.players.length;
  if (
    player === currentPlayer &&
    (state.phase === 'activation' || state.phase === 'trade') &&
    state.activation?.characterId !== characterId
  ) {
    return state.players.length;
  }
  return distance;
}

function playerRestoreOptions(
  state: GameState,
  player: number,
  candidates: ReadonlySet<string> = new Set(restoreCandidates(state)),
): number {
  return state.characterOrder.filter((id) => {
    if (!candidates.has(id)) return false;
    const reservationOwner = state.restReservations.find((reservation) => reservation.characterId === id)?.player;
    return reservationOwner === undefined || reservationOwner === player;
  }).length;
}

function geometricDistance(from: number, to: number, size: number): number {
  const fromX = from % size;
  const fromY = Math.floor(from / size);
  const toX = to % size;
  const toY = Math.floor(to / size);
  return Math.max(Math.abs(fromX - toX), Math.abs(fromY - toY));
}

function playerCanUseCharacter(state: GameState, player: number, characterId: string): boolean {
  const reservationOwner = state.restReservations.find(
    (reservation) => reservation.characterId === characterId,
  )?.player;
  return reservationOwner === undefined || reservationOwner === player;
}

function playerPositionPotential(
  state: GameState,
  player: number,
  restoreOptions: ReadonlySet<string>,
): PlayerPositionPotential {
  let readyHeroes = 0;
  let actionOptions = 0;
  const stackValues = new Map<number, number>();
  for (const id of state.characterOrder) {
    const hero = state.characters[id]!;
    if (
      hero.status !== 'ready' ||
      hero.pos === null ||
      !playerCanUseCharacter(state, player, id)
    ) {
      continue;
    }
    const distanceToTurn = playerTurnDistance(state, player, id);
    const turnAccessDiscount = 1 / (1 + distanceToTurn * 0.55);
    readyHeroes += turnAccessDiscount;
    if (state.config.characters.find((character) => character.id === id)?.action) {
      actionOptions += turnAccessDiscount;
    }
    for (const stack of state.stacks) {
      const top = stack.cards.at(-1);
      if (!top) continue;
      const distance = geometricDistance(hero.pos, stack.pos, boardSizeForMap(state.config.map));
      const points = cardPoints(top);
      const routeValue = points / (1 + distance * 0.7);
      const clearAdjacentRoute =
        distance === 1 &&
        !isPositionBlocked(state, hero.pos) &&
        !isPositionBlocked(state, stack.pos) &&
        !isOccupied(state, stack.pos) &&
        !isSegmentBlocked(state, segKey(hero.pos, stack.pos));
      const nearValue = clearAdjacentRoute
        ? points * 0.35
        : distance === 2
          ? points * 0.1
          : 0;
      stackValues.set(
        stack.pos,
        Math.max(stackValues.get(stack.pos) ?? 0, (routeValue + nearValue) * turnAccessDiscount),
      );
    }
  }

  const treasureAccess = [...stackValues.values()].reduce((total, value) => total + value, 0);
  const readiness =
    Math.min(readyHeroes, 3) * 3 +
    Math.min(actionOptions, 6) * 0.5 +
    Math.min(playerRestoreOptions(state, player, restoreOptions), 2) * 1.5;
  const tradeInformation =
    state.pendingTrade?.step === 'select' && state.currentPlayer === player
      ? Math.max(...state.pendingTrade.cards.map(cardPoints), 0) * 0.4
      : 0;
  return {
    value: treasureAccess + readiness + tradeInformation,
    readyHeroes,
    actionOptions,
    reachableStacks: stackValues.size,
  };
}

function quickPlayerOpportunity(
  state: GameState,
  player: number,
  restoreOptions: ReadonlySet<string>,
): number {
  return playerPositionPotential(state, player, restoreOptions).value;
}

function rolloutQuickPositionValue(
  state: GameState,
  player: number,
  context?: StrategicMonteCarloWorkContext,
): number {
  countPositionEvaluation(context);
  const rootGroupIndex = matchGroupIndexForPlayer(state.config, player);
  const groups = matchGroups(state.config);
  const restoreOptions = new Set(restoreCandidates(state));
  const ownPotential = groups[rootGroupIndex]!.playerIndices.reduce(
    (total, teammate) => total + quickPlayerOpportunity(state, teammate, restoreOptions),
    0,
  );
  let bestOpponentPotential = 0;
  for (const group of groups) {
    if (group.index === rootGroupIndex) continue;
    const potential = group.playerIndices.reduce(
      (total, teammate) => total + quickPlayerOpportunity(state, teammate, restoreOptions),
      0,
    );
    bestOpponentPotential = Math.max(bestOpponentPotential, potential);
  }
  return ownPotential - bestOpponentPotential * 0.8;
}

export function rolloutPositionValue(state: GameState, player: number): number {
  return rolloutQuickPositionValue(state, player);
}

interface RolloutCommandChoice {
  command: Command;
  next: GameState;
}

interface RolloutCommandEvaluation {
  command: Command;
  next?: GameState;
  gain: number;
  value: number;
  key: string;
}

function treasureOpportunityAt(state: GameState, position: number): number {
  let value = 0;
  for (const stack of state.stacks) {
    const top = stack.cards.at(-1);
    if (!top) continue;
    const distance = geometricDistance(position, stack.pos, boardSizeForMap(state.config.map));
    const points = cardPoints(top);
    const clearAdjacentRoute =
      distance === 1 &&
      !isPositionBlocked(state, position) &&
      !isPositionBlocked(state, stack.pos) &&
      !isOccupied(state, stack.pos) &&
      !isSegmentBlocked(state, segKey(position, stack.pos));
    value += points / (1 + distance * 0.8) + (clearAdjacentRoute ? points * 0.25 : 0);
  }
  return value;
}

function rolloutCommandHeuristic(
  state: GameState,
  command: Command,
  policy: StrategicMonteCarloConfig['rolloutPolicy'],
): number {
  const activeCharacterId =
    state.activation?.characterId ??
    (command.type === 'activate' ? command.characterId : null);
  const activeCharacter =
    activeCharacterId === null ? undefined : state.characters[activeCharacterId];
  const positionWeight = policy === 'hybrid' ? 5 : 8;

  if (
    (command.type === 'move' || command.type === 'dash' || command.type === 'bonusMove') &&
    activeCharacter?.pos !== null &&
    activeCharacter?.pos !== undefined &&
    command.to !== null
  ) {
    const movementScale = command.type === 'dash' ? 0.6 : 1;
    return (
      (treasureOpportunityAt(state, command.to) -
        treasureOpportunityAt(state, activeCharacter.pos)) *
      positionWeight *
      movementScale
    );
  }
  if (command.type === 'activate' && activeCharacter?.pos !== null && activeCharacter?.pos !== undefined) {
    const actionPotential =
      state.config.characters.find(({ id }) => id === command.characterId)?.action ? 0.25 : 0;
    return treasureOpportunityAt(state, activeCharacter.pos) + actionPotential;
  }
  if (command.type === 'restore') {
    const hero = state.characters[command.characterId]!;
    return 2 + (hero.pos === null ? 0 : treasureOpportunityAt(state, hero.pos));
  }
  if (command.type === 'action') return 0.25 + Object.keys(command.target).length * 0.05;
  if (command.type === 'shortRest') return 0;
  if (command.type === 'merchantReveal' || command.type === 'merchantBargainStart') return 0.2;
  if (command.type === 'endActivation' || command.type === 'noAction') return -0.1;
  return 0;
}

function mayScoreImmediately(state: GameState, command: Command): boolean {
  if (command.type === 'move' || command.type === 'dash' || command.type === 'bonusMove') {
    const activeId = state.activation?.characterId;
    const from = activeId ? state.characters[activeId]?.pos : null;
    return (
      command.to !== null &&
      from !== null &&
      from !== undefined &&
      from !== command.to &&
      state.stacks.some((stack) => stack.pos === command.to && stack.cards.length > 0)
    );
  }
  if (
    command.type === 'merchantTrade' ||
    command.type === 'merchantBargain' ||
    command.type === 'action'
  ) {
    return canScoreWithCommand(state, command);
  }
  return false;
}

function choosePlanAheadLite(
  state: GameState,
  commands: Command[],
  policy: StrategicMonteCarloConfig['rolloutPolicy'],
  context: StrategicMonteCarloWorkContext,
): RolloutCommandChoice {
  const player = decisionPlayerIndex(state);
  const evaluated = new Map<Command, RolloutCommandEvaluation>();
  const scoringCommands: RolloutCommandEvaluation[] = [];
  for (const command of commands) {
    if (!mayScoreImmediately(state, command)) continue;
    const next = applyForSearch(state, command, context);
    const gain = scoreGain(state, next, player);
    const key = candidateKey(command);
    const value =
      gain * 1_000 +
      (next.result && completedRolloutStatus(next, player) === 'completedWin'
        ? PLAN_AHEAD_TERMINAL_WIN_VALUE
        : 0) +
      rolloutCommandHeuristic(state, command, policy);
    const candidate: RolloutCommandEvaluation = { command, next, gain, value, key };
    evaluated.set(command, candidate);
    if (gain > 0 || (next.result && completedRolloutStatus(next, player) === 'completedWin')) {
      scoringCommands.push(candidate);
    }
  }

  let best: { command: Command; next?: GameState; value: number; key: string } | undefined;
  const options: RolloutCommandEvaluation[] = scoringCommands.length
    ? scoringCommands
    : commands.map((command) => {
        const previous = evaluated.get(command);
        const key = previous?.key ?? candidateKey(command);
        const next = previous?.next;
        const gain = previous?.gain ?? 0;
        const value = previous
          ? gain * 100 + rolloutCommandHeuristic(state, command, policy)
          : rolloutCommandHeuristic(state, command, policy);
        return { command, next, gain, value, key };
      });
  for (const candidate of options) {
    if (
      !best ||
      candidate.value > best.value ||
      (candidate.value === best.value && candidate.key < best.key)
    ) {
      best = candidate;
    }
  }
  if (!best) throw new Error(`Monte Carlo rollout has no legal command in phase ${state.phase}.`);
  const next = best.next ?? applyForSearch(state, best.command, context);
  return { command: best.command, next };
}

function rolloutChoice(
  state: GameState,
  config: StrategicMonteCarloConfig,
  context: StrategicMonteCarloWorkContext,
): RolloutCommandChoice {
  const offered = legalCommandsForSearch(state, context);
  if (offered.length === 0) throw new Error(`Monte Carlo rollout has no legal command in phase ${state.phase}.`);
  const commands = progressCandidates(state, offered);
  return choosePlanAheadLite(state, commands, config.rolloutPolicy, context);
}

export type StrategicMonteCarloRolloutStatus =
  | 'completedWin'
  | 'completedLoss'
  | 'completedDraw'
  | 'truncatedCommands'
  | 'truncatedTurns';
type CandidateSource = keyof StrategicMonteCarloDecisionDiagnostics['candidateSources'];

export interface StrategicMonteCarloRolloutOutcome {
  status: StrategicMonteCarloRolloutStatus;
  finalScore: number;
  scoreDifferential: number;
  finishingPosition: number;
  estimatedUtility: number;
  positionalValue: number;
}

interface StrategicCandidate {
  command: Command;
  next: GameState;
  key: string;
  categories: Set<CandidateCategory>;
  fastValue: number;
  actionPotential: number;
  planAheadValue: number;
  tacticalScore: number;
  immediateWinningLine: boolean;
  immediateScoreValue: number;
  defensiveValue: number;
  positionalValue: number;
  tacticalValue: number;
  sources: Set<CandidateSource>;
}

type CandidateCategory = 'scoring' | 'defensive' | 'positioning' | 'heroAction' | 'restoration';

interface EvaluatedStrategicCandidate extends StrategicCandidate {
  value: number;
  completedRollouts: number;
  truncatedRollouts: number;
  observedWins: number;
  observedLosses: number;
  observedDraws: number;
  observedWinRate: number | null;
  averageScoreDifferential: number | null;
  averageEvaluatedUtility: number;
  averageFinalScore: number | null;
  averageFinishingPosition: number | null;
  averagePositionalValue: number;
}

function publicStateFingerprint(state: GameState): string {
  const scores = state.players.map(({ score, claimed }) => `${score}:${claimed.length}`).join(',');
  const characters = state.characterOrder.map((id) => {
    const character = state.characters[id]!;
    return `${id}:${character.status}:${character.pos ?? 'x'}`;
  }).join(',');
  const stacks = state.stacks.map((stack) => {
    const top = stack.cards.at(-1);
    return `${stack.pos}:${stack.cards.length}:${top ? `${top.rank}:${top.suit}` : '-'}`;
  }).join(',');
  const reservations = state.restReservations
    .map(({ characterId, player }) => `${characterId}:${player}`)
    .join(',');
  const activation = state.activation
    ? `${state.activation.characterId}:${Number(state.activation.moved)}:${state.activation.choice ?? '-'}:${Number(state.activation.critical)}:${Number(state.activation.bonusMovePending)}`
    : '-';
  const trade = state.pendingTrade
    ? `${state.pendingTrade.merchantId}:${state.pendingTrade.stackPos}:${state.pendingTrade.step}:${state.pendingTrade.step === 'select' ? state.pendingTrade.cards.map(({ rank, suit }) => `${rank}${suit}`).join(',') : ''}`
    : '-';
  return [
    state.turn,
    state.phase,
    decisionPlayerIndex(state),
    scores,
    characters,
    stacks,
    state.barriers.map(({ seg }) => seg).join(','),
    state.wards.map(({ creatorId, position }) => `${creatorId}:${position}`).join(','),
    state.blockedPositions.map(({ creatorId, position }) => `${creatorId}:${position}`).join(','),
    reservations,
    activation,
    trade,
    state.restoreExclusions.join(','),
    state.endWindow ? `${state.endWindow.turnsRemaining}:${Number(state.endWindow.started)}` : '-',
    Number(state.provisionalEnd),
    state.log.length,
  ].join('|');
}

function rolloutSeed(
  state: GameState,
  rolloutIndex: number,
  salt: string,
  fingerprint = publicStateFingerprint(state),
): number {
  return hash(`${state.config.seed}:${fingerprint}:${rolloutIndex}:${salt}`);
}

function applyRolloutSeed(
  state: GameState,
  immediateState: GameState,
  rolloutIndex: number,
  fingerprint: string,
): GameState {
  return {
    ...immediateState,
    // The candidate uses the engine's next actual roll; only future simulation uses this public-state seed.
    rng: rolloutSeed(state, rolloutIndex, 'shared-future-scenario', fingerprint),
  };
}

export function prepareStrategicMonteCarloRolloutState(
  state: GameState,
  candidate: Command,
  rolloutIndex: number,
): GameState {
  return applyRolloutSeed(state, apply(state, candidate).state, rolloutIndex, publicStateFingerprint(state));
}

function finishingPosition(state: GameState, player: number): number {
  const rootGroupIndex = matchGroupIndexForPlayer(state.config, player);
  const standings = matchStandings(state.config, state.players);
  const root = standings[rootGroupIndex]!;
  return (
    1 +
    standings.filter((standing) => {
      if (standing.index === rootGroupIndex) return false;
      return standing.score > root.score || (standing.score === root.score && standing.cards > root.cards);
    }).length
  );
}

function completedRolloutStatus(state: GameState, player: number): StrategicMonteCarloRolloutStatus {
  const winners = state.result?.winners;
  if (!winners || winners.length === 0) throw new Error('A completed rollout has no engine-reported winners.');
  const winningGroups = new Set(winners.map((winner) => matchGroupIndexForPlayer(state.config, winner)));
  if (winningGroups.size > 1) return 'completedDraw';
  return winningGroups.has(matchGroupIndexForPlayer(state.config, player)) ? 'completedWin' : 'completedLoss';
}

function terminalRolloutUtility(status: StrategicMonteCarloRolloutStatus): number {
  switch (status) {
    case 'completedWin':
      return 1;
    case 'completedDraw':
      return 0.5;
    case 'completedLoss':
      return 0;
    case 'truncatedCommands':
    case 'truncatedTurns':
      throw new Error('A truncated rollout cannot have a terminal utility.');
  }
}

function estimatedRolloutUtility(scoreDifferential: number): number {
  return 0.5 + 0.5 * Math.tanh(scoreDifferential / 30);
}

function recordRolloutOutcome(
  context: StrategicMonteCarloWorkContext,
  outcome: StrategicMonteCarloRolloutOutcome,
): void {
  if (outcome.status === 'completedWin') {
    context.completedRollouts++;
    context.observedWins++;
  } else if (outcome.status === 'completedLoss') {
    context.completedRollouts++;
    context.observedLosses++;
  } else if (outcome.status === 'completedDraw') {
    context.completedRollouts++;
    context.observedDraws++;
  } else {
    context.truncatedRollouts++;
  }
  context.evaluatedUtilityTotal += outcome.estimatedUtility;
  context.evaluatedOutcomeCount++;
  if (context.profile) {
    context.profile.completedRollouts = context.completedRollouts;
    context.profile.truncatedRollouts = context.truncatedRollouts;
  }
}

function runStrategicMonteCarloRolloutInternal(
  state: GameState,
  candidate: Command,
  immediateState: GameState | undefined,
  rootPlayer: number,
  rolloutIndex: number,
  config: StrategicMonteCarloConfig,
  context: StrategicMonteCarloWorkContext,
  fingerprint: string,
): StrategicMonteCarloRolloutOutcome {
  const startedAt = profileTime(context);
  const startingTurn = state.turn;
  let rolloutState = applyRolloutSeed(
    state,
    immediateState ?? applyForSearch(state, candidate, context),
    rolloutIndex,
    fingerprint,
  );
  let commandCount = 1;
  context.rolloutCommands++;
  if (context.profile) context.profile.rolloutCommands = context.rolloutCommands;
  try {
    while (
      !rolloutState.result &&
      commandCount < config.maxRolloutCommands &&
      rolloutState.turn - startingTurn < config.maxRolloutTurns
    ) {
      const choice = rolloutChoice(rolloutState, config, context);
      rolloutState = choice.next;
      commandCount++;
      context.rolloutCommands++;
      if (context.profile) context.profile.rolloutCommands = context.rolloutCommands;
    }

    const rootGroupIndex = matchGroupIndexForPlayer(rolloutState.config, rootPlayer);
    const standings = matchStandings(rolloutState.config, rolloutState.players);
    const rootScore = standings[rootGroupIndex]!.score;
    const bestOpponentScore = Math.max(
      ...standings.filter((standing) => standing.index !== rootGroupIndex).map((standing) => standing.score),
    );
    const scoreDifferential = rootScore - bestOpponentScore;
    const completed = rolloutState.result !== null;
    const status = completed
      ? completedRolloutStatus(rolloutState, rootPlayer)
      : commandCount >= config.maxRolloutCommands
        ? 'truncatedCommands'
        : 'truncatedTurns';
    const outcome: StrategicMonteCarloRolloutOutcome = {
      status,
      finalScore: rootScore,
      scoreDifferential,
      finishingPosition: finishingPosition(rolloutState, rootPlayer),
      estimatedUtility: completed
        ? terminalRolloutUtility(status)
        : estimatedRolloutUtility(scoreDifferential),
      positionalValue: rolloutQuickPositionValue(rolloutState, rootPlayer, context),
    };
    recordRolloutOutcome(context, outcome);
    return outcome;
  } finally {
    addProfileTime(context, 'rolloutMilliseconds', startedAt);
  }
}

export function runStrategicMonteCarloRollout(
  state: GameState,
  candidate: Command,
  rootPlayer: number,
  rolloutIndex: number,
  configOverrides: StrategicMonteCarloConfigOverrides = {},
): StrategicMonteCarloRolloutOutcome {
  const config = resolveStrategicMonteCarloConfig(configOverrides);
  const context = createWorkContext(config, false);
  return runStrategicMonteCarloRolloutInternal(
    state,
    candidate,
    undefined,
    rootPlayer,
    rolloutIndex,
    config,
    context,
    publicStateFingerprint(state),
  );
}

function candidateKey(command: Command): string {
  return `${command.type}:${JSON.stringify(command)}`;
}

function strategicDistinctKey(state: GameState, command: Command): string {
  if (command.type === 'activate') {
    const action = state.config.characters.find(({ id }) => id === command.characterId)?.action ?? 'passive';
    return `hero:${command.characterId}:${action}`;
  }
  if (command.type === 'restore') return `restore:${command.characterId}`;
  return command.type;
}

function quickDefensiveImpact(before: GameState, after: GameState, rootPlayer: number): number {
  const rootGroup = matchGroupIndexForPlayer(before.config, rootPlayer);
  let impact = 0;
  for (const id of before.characterOrder) {
    const was = before.characters[id]!;
    const now = after.characters[id]!;
    const reservationOwner = before.restReservations.find((reservation) => reservation.characterId === id)?.player;
    const availableToOpponent =
      reservationOwner === undefined ||
      matchGroupIndexForPlayer(before.config, reservationOwner) !== rootGroup;
    if (availableToOpponent && was.status === 'ready' && now.status === 'eliminated') impact += 100;
    if (availableToOpponent && was.status === 'eliminated' && now.status === 'ready') impact -= 25;
  }
  return impact;
}

function tacticalCandidateEvaluations(
  state: GameState,
  commands: Command[],
  rootPlayer: number,
  context: StrategicMonteCarloWorkContext,
): StrategicCandidate[] {
  const currentPosition = rolloutQuickPositionValue(state, rootPlayer, context);
  return commands.map((command) => {
    const next = applyForSearch(state, command, context);
    const immediateScoreValue = scoreGain(state, next, rootPlayer);
    const defensiveValue = quickDefensiveImpact(state, next, rootPlayer);
    const positionalValue = rolloutQuickPositionValue(next, rootPlayer, context);
    const actionPotential =
      command.type === 'activate' &&
      Boolean(state.config.characters.find(({ id }) => id === command.characterId)?.action)
        ? 1
        : 0;
    const terminalStatus = next.result ? completedRolloutStatus(next, rootPlayer) : null;
    const immediateWinningLine = terminalStatus === 'completedWin';
    const categories = new Set<CandidateCategory>();
    if (immediateScoreValue > 0) categories.add('scoring');
    if (defensiveValue > 0) categories.add('defensive');
    if (
      command.type === 'activate' ||
      command.type === 'move' ||
      command.type === 'dash' ||
      command.type === 'bonusMove'
    ) {
      categories.add('positioning');
    }
    if (actionPotential > 0) categories.add('heroAction');
    if (command.type === 'restore') categories.add('restoration');
    return {
      command,
      next,
      key: candidateKey(command),
      categories,
      fastValue:
        (terminalStatus === 'completedWin'
          ? PLAN_AHEAD_TERMINAL_WIN_VALUE
          : terminalStatus === 'completedLoss'
            ? -PLAN_AHEAD_TERMINAL_WIN_VALUE
            : 0) +
        immediateScoreValue * 1_000 +
        (positionalValue - currentPosition) * 10 +
        defensiveValue * 2,
      actionPotential,
      planAheadValue: 0,
      tacticalScore: 0,
      immediateWinningLine,
      immediateScoreValue,
      defensiveValue,
      positionalValue,
      tacticalValue: 0,
      sources: new Set<CandidateSource>(),
    };
  });
}

function preselectStrategicCandidates(
  candidates: StrategicCandidate[],
  maximum: number,
): StrategicCandidate[] {
  const ordered = [...candidates].sort(
    (left, right) => right.fastValue - left.fastValue || left.key.localeCompare(right.key),
  );
  const selected = new Map<string, StrategicCandidate>();
  const bestValue = ordered[0]!.fastValue;
  const qualityFloor = bestValue - Math.max(50, Math.abs(bestValue) * 0.3);
  const add = (
    candidate: StrategicCandidate | undefined,
    source: CandidateSource,
    preserve = false,
  ) => {
    if (!candidate || (!preserve && candidate.fastValue < qualityFloor)) return;
    const existing = selected.get(candidate.key);
    if (existing) {
      existing.sources.add(source);
      return;
    }
    if (selected.size >= maximum) return;
    candidate.sources.add(source);
    selected.set(candidate.key, candidate);
  };
  const bestOf = (selector: (candidate: StrategicCandidate) => number) =>
    [...candidates].sort(
      (left, right) =>
        selector(right) - selector(left) ||
        right.fastValue - left.fastValue ||
        left.key.localeCompare(right.key),
    )[0];

  add(ordered.find(({ immediateWinningLine }) => immediateWinningLine), 'tactical', true);
  add(ordered[0], 'tactical', true);
  add(bestOf((candidate) => candidate.immediateScoreValue), 'immediateScore');
  add(bestOf((candidate) => candidate.defensiveValue), 'defensive');
  add(bestOf((candidate) => candidate.positionalValue), 'positional');
  add(bestOf((candidate) => candidate.actionPotential), 'strategicallyDistinct');
  add(candidates.find((candidate) => candidate.categories.has('restoration')), 'strategicallyDistinct');

  for (const candidate of ordered) {
    if (selected.size >= maximum) break;
    add(candidate, 'strategicallyDistinct');
  }
  return [...selected.values()];
}

function planAheadBaseline(
  state: GameState,
  candidates: StrategicCandidate[],
  rootPlayer: number,
  context: StrategicMonteCarloWorkContext,
): { candidates: StrategicCandidate[]; commandKey: string } {
  const evaluated = candidates.map((candidate) => {
    const gain = scoreGain(state, candidate.next, rootPlayer);
    const continuation = planAheadSearch(candidate.next, 2, rootPlayer, context);
    return { ...candidate, planAheadValue: gain * 100 + continuation };
  });
  const highest = Math.max(...evaluated.map(({ planAheadValue }) => planAheadValue));
  const best = evaluated.filter(({ planAheadValue }) => planAheadValue === highest);
  const selected = chooseSeeded(state, best, 'plan-ahead-tie');
  return { candidates: evaluated, commandKey: selected.key };
}

function tacticalStateValue(
  state: GameState,
  rootPlayer: number,
  context: StrategicMonteCarloWorkContext,
): number {
  if (state.result) {
    const status = completedRolloutStatus(state, rootPlayer);
    return status === 'completedWin'
      ? PLAN_AHEAD_TERMINAL_WIN_VALUE
      : status === 'completedLoss'
        ? -PLAN_AHEAD_TERMINAL_WIN_VALUE
        : 0;
  }
  const rootGroup = matchGroupIndexForPlayer(state.config, rootPlayer);
  const standings = matchStandings(state.config, state.players);
  const rootScore = standings[rootGroup]!.score;
  const opponentScore = Math.max(
    ...standings.filter((standing) => standing.index !== rootGroup).map((standing) => standing.score),
  );
  return (
    (rootScore - opponentScore) * 1_000 +
    rolloutQuickPositionValue(state, rootPlayer, context) * 10 +
    visibleTopPoints(state)
  );
}

function tacticalImmediateGainEstimate(state: GameState, command: Command): number {
  if (command.type === 'move' || command.type === 'dash' || command.type === 'bonusMove') {
    const activeId = state.activation?.characterId;
    const from = activeId ? state.characters[activeId]?.pos : null;
    if (command.to === null || from === null || from === undefined || from === command.to) return 0;
    const top = state.stacks.find((stack) => stack.pos === command.to)?.cards.at(-1);
    if (!top) return 0;
    return cardPoints(top) * (command.type === 'dash' ? 0.6 : 1);
  }
  if (command.type === 'merchantTrade' || command.type === 'merchantBargain') {
    const pending = state.pendingTrade;
    if (pending?.step !== 'select') return 0;
    return cardPoints(pending.cards[command.keepIndex] ?? pending.cards[0]!);
  }
  if (command.type === 'action' && canScoreWithCommand(state, command)) return 1;
  return 0;
}

export function orderStrategicMonteCarloTacticalCandidates<
  Candidate extends { immediate: number; key: string },
>(candidates: readonly Candidate[], maximizing: boolean): Candidate[] {
  return [...candidates].sort((left, right) =>
    maximizing
      ? right.immediate - left.immediate || left.key.localeCompare(right.key)
      : left.immediate - right.immediate || left.key.localeCompare(right.key),
  );
}

function boundedTacticalSearch(
  state: GameState,
  remaining: number,
  rootPlayer: number,
  context: StrategicMonteCarloWorkContext,
  alpha = -Infinity,
  beta = Infinity,
): number {
  countTacticalSearchNode(context);
  if (remaining === 0 || state.result) return tacticalStateValue(state, rootPlayer, context);

  const commands = progressCandidates(state, legalCommandsForSearch(state, context));
  if (commands.length === 0) return tacticalStateValue(state, rootPlayer, context);
  const actingPlayer = decisionPlayerIndex(state);
  const maximizing =
    matchGroupIndexForPlayer(state.config, actingPlayer) ===
    matchGroupIndexForPlayer(state.config, rootPlayer);
  const ordered = orderStrategicMonteCarloTacticalCandidates(
    commands.map((command) => {
      const gainEstimate = tacticalImmediateGainEstimate(state, command);
      const positionEstimate = rolloutCommandHeuristic(state, command, 'planAheadLite');
      return {
        command,
        immediate:
          (maximizing ? gainEstimate : -gainEstimate) * 100 +
          (maximizing ? positionEstimate : -positionEstimate),
        key: candidateKey(command),
      };
    }),
    maximizing,
  );

  let best = maximizing ? -Infinity : Infinity;
  for (const candidate of ordered.slice(0, context.config.maxTacticalBranching)) {
    const next = applyForSearch(state, candidate.command, context);
    const gain = scoreGain(state, next, actingPlayer);
    const value =
      (maximizing ? gain : -gain) * 100 +
      boundedTacticalSearch(next, remaining - 1, rootPlayer, context, alpha, beta);
    if (maximizing) {
      best = Math.max(best, value);
      alpha = Math.max(alpha, best);
    } else {
      best = Math.min(best, value);
      beta = Math.min(beta, best);
    }
    if (beta <= alpha) break;
  }
  return best;
}

function evaluateTacticalCandidates(
  candidates: StrategicCandidate[],
  rootPlayer: number,
  context: StrategicMonteCarloWorkContext,
): StrategicCandidate[] {
  const startedAt = profileTime(context);
  const evaluated = candidates.map((candidate) => {
    const tacticalScore = boundedTacticalSearch(
      candidate.next,
      context.config.maxTacticalDepth,
      rootPlayer,
      context,
    );
    return {
      ...candidate,
      tacticalScore,
      immediateWinningLine: tacticalScore >= PLAN_AHEAD_TERMINAL_WIN_VALUE,
    };
  });
  const tacticalScores = normalizeScores(evaluated.map(({ tacticalScore }) => tacticalScore));
  addProfileTime(context, 'tacticalSearchMilliseconds', startedAt);
  return evaluated.map((candidate, index) => ({
    ...candidate,
    tacticalValue: tacticalScores[index]!,
  }));
}

function selectStrategicCandidates(
  state: GameState,
  candidates: StrategicCandidate[],
  maximum: number,
  planAheadCommandKey: string,
): {
  candidates: StrategicCandidate[];
  planAheadCommandKey: string;
  sourceCounts: StrategicMonteCarloDecisionDiagnostics['candidateSources'];
} {
  const ordered = [...candidates].sort(
    (left, right) =>
      right.tacticalValue - left.tacticalValue ||
      right.tacticalScore - left.tacticalScore ||
      left.key.localeCompare(right.key),
  );
  const selected = new Map<string, StrategicCandidate>();
  const add = (
    candidate: StrategicCandidate | undefined,
    source: CandidateSource,
    preserve = false,
  ) => {
    if (!candidate) return;
    const existing = selected.get(candidate.key);
    if (existing) {
      existing.sources.add(source);
      return;
    }
    if (selected.size >= maximum) return;
    candidate.sources.add(source);
    selected.set(candidate.key, candidate);
  };
  const bestOf = (selector: (candidate: StrategicCandidate) => number) =>
    [...candidates].sort(
      (left, right) =>
        selector(right) - selector(left) ||
        right.tacticalValue - left.tacticalValue ||
        left.key.localeCompare(right.key),
    )[0];

  const winningLine = ordered.find(({ immediateWinningLine }) => immediateWinningLine);
  if (winningLine) add(winningLine, 'tactical', true);
  add(candidates.find(({ key }) => key === planAheadCommandKey), 'tactical', true);
  add(bestOf((candidate) => candidate.immediateScoreValue), 'immediateScore');
  add(bestOf((candidate) => candidate.defensiveValue), 'defensive');
  add(bestOf((candidate) => candidate.positionalValue), 'positional');

  const representedPlans = new Set(
    [...selected.values()].map((candidate) => strategicDistinctKey(state, candidate.command)),
  );
  for (const candidate of ordered) {
    if (selected.size >= maximum) break;
    const plan = strategicDistinctKey(state, candidate.command);
    if (representedPlans.has(plan)) continue;
    representedPlans.add(plan);
    add(candidate, 'strategicallyDistinct');
  }
  for (const candidate of ordered) {
    if (selected.size >= maximum) break;
    add(candidate, 'tactical');
  }

  const chosen = [...selected.values()];
  const sourceCounts: StrategicMonteCarloDecisionDiagnostics['candidateSources'] = {
    tactical: 0,
    immediateScore: 0,
    defensive: 0,
    positional: 0,
    strategicallyDistinct: 0,
  };
  for (const candidate of chosen) for (const source of candidate.sources) sourceCounts[source]++;
  return { candidates: chosen, planAheadCommandKey, sourceCounts };
}

function normalizedDifferential(value: number): number {
  return 0.5 + 0.5 * Math.tanh(value / 40);
}

function normalizedFinalScore(value: number, state: GameState): number {
  return Math.max(0, Math.min(1, value / (state.config.stackSize * 30)));
}

function normalizedFinishingPosition(position: number, playerCount: number): number {
  return playerCount <= 1 ? 1 : 1 - (position - 1) / (playerCount - 1);
}

function normalizedPosition(value: number): number {
  return 0.5 + 0.5 * Math.tanh(value / 40);
}

function completedStatus(
  outcome: StrategicMonteCarloRolloutOutcome,
): outcome is StrategicMonteCarloRolloutOutcome & {
  status: 'completedWin' | 'completedLoss' | 'completedDraw';
} {
  return outcome.status === 'completedWin' || outcome.status === 'completedLoss' || outcome.status === 'completedDraw';
}

function mean(values: number[]): number | null {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function evaluateStrategicCandidate(
  state: GameState,
  candidate: StrategicCandidate,
  rootPlayer: number,
  config: StrategicMonteCarloConfig,
  rolloutCount: number,
  fingerprint: string,
  context: StrategicMonteCarloWorkContext,
): EvaluatedStrategicCandidate {
  context.candidatesEvaluated++;
  if (context.profile) context.profile.candidatesEvaluated = context.candidatesEvaluated;
  const outcomes: StrategicMonteCarloRolloutOutcome[] = [];
  for (let rolloutIndex = 0; rolloutIndex < rolloutCount; rolloutIndex++) {
    outcomes.push(
      runStrategicMonteCarloRolloutInternal(
        state,
        candidate.command,
        candidate.next,
        rootPlayer,
        rolloutIndex,
        config,
        context,
        fingerprint,
      ),
    );
  }
  const completed = outcomes.filter(completedStatus);
  const truncated = outcomes.length - completed.length;
  const observedWins = outcomes.filter(({ status }) => status === 'completedWin').length;
  const observedLosses = outcomes.filter(({ status }) => status === 'completedLoss').length;
  const observedDraws = outcomes.filter(({ status }) => status === 'completedDraw').length;
  const averageScoreDifferential = mean(completed.map(({ scoreDifferential }) => scoreDifferential));
  const averageFinalScore = mean(completed.map(({ finalScore }) => finalScore));
  const averageFinishingPosition = mean(completed.map(({ finishingPosition }) => finishingPosition));
  const averageEvaluatedUtility = mean(outcomes.map(({ estimatedUtility }) => estimatedUtility)) ?? 0.5;
  const averagePositionValue = mean(outcomes.map(({ positionalValue }) => positionalValue)) ?? 0;
  const observedWinRate = completed.length
    ? (observedWins + observedDraws * 0.5) / completed.length
    : null;
  const weights = [
    config.winWeight,
    config.scoreDifferentialWeight,
    config.finalScoreWeight,
    config.finishingPositionWeight,
    config.tacticalWeight,
    config.positionalWeight,
  ];
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const scoreUtility =
    averageScoreDifferential === null ? 0.5 : normalizedDifferential(averageScoreDifferential);
  const finalScoreUtility =
    averageFinalScore === null ? 0.5 : normalizedFinalScore(averageFinalScore, state);
  const rankUtility =
    averageFinishingPosition === null
      ? 0.5
      : normalizedFinishingPosition(averageFinishingPosition, state.players.length);
  const value = (
    config.winWeight * averageEvaluatedUtility +
    config.scoreDifferentialWeight * scoreUtility +
    config.finalScoreWeight * finalScoreUtility +
    config.finishingPositionWeight * rankUtility +
    config.tacticalWeight * (candidate.tacticalValue / 10_000) +
    config.positionalWeight * normalizedPosition(averagePositionValue)
  ) / totalWeight;

  return {
    ...candidate,
    value,
    completedRollouts: completed.length,
    truncatedRollouts: truncated,
    observedWins,
    observedLosses,
    observedDraws,
    observedWinRate,
    averageScoreDifferential,
    averageEvaluatedUtility,
    averageFinalScore,
    averageFinishingPosition,
    averagePositionalValue: averagePositionValue,
  };
}

function emptyCandidateSources(): StrategicMonteCarloDecisionDiagnostics['candidateSources'] {
  return {
    tactical: 0,
    immediateScore: 0,
    defensive: 0,
    positional: 0,
    strategicallyDistinct: 0,
  };
}

function decisionDiagnostics(
  context: StrategicMonteCarloWorkContext,
  decisionSource: StrategicMonteCarloDecisionSource,
  candidateSelectionReason: string,
  candidateSources = emptyCandidateSources(),
  planAheadCommandMatched = false,
  averages: {
    scoreDifferential?: number | null;
    finalScore?: number | null;
    finishingPosition?: number | null;
    selectedCandidateRank?: number;
  } = {},
): StrategicMonteCarloDecisionDiagnostics {
  const completed = context.completedRollouts;
  const observed = context.observedWins + context.observedLosses + context.observedDraws;
  return {
    decisionSource,
    preselectedCandidates: context.candidatesPreselected,
    candidatesConsidered: context.candidatesEvaluated,
    rolloutsPerCandidate: context.rolloutsPerCandidate,
    completedRollouts: completed,
    truncatedRollouts: context.truncatedRollouts,
    observedWins: context.observedWins,
    observedLosses: context.observedLosses,
    observedDraws: context.observedDraws,
    observedWinRate: observed
      ? (context.observedWins + context.observedDraws * 0.5) / observed
      : null,
    averageScoreDifferential: averages.scoreDifferential ?? null,
    averageFinalScore: averages.finalScore ?? null,
    averageFinishingPosition: averages.finishingPosition ?? null,
    averageEvaluatedUtility:
      context.evaluatedOutcomeCount > 0
        ? context.evaluatedUtilityTotal / context.evaluatedOutcomeCount
        : 0.5,
    selectedCandidateRank: averages.selectedCandidateRank ?? 1,
    candidateSelectionReason,
    candidateSources,
    planAheadCommandMatched,
  };
}

function weightedAverage(
  candidates: EvaluatedStrategicCandidate[],
  select: (candidate: EvaluatedStrategicCandidate) => number | null,
  weight: (candidate: EvaluatedStrategicCandidate) => number,
): number | null {
  let total = 0;
  let samples = 0;
  for (const candidate of candidates) {
    const value = select(candidate);
    const count = weight(candidate);
    if (value === null || count === 0) continue;
    total += value * count;
    samples += count;
  }
  return samples ? total / samples : null;
}

function candidatesAreEquivalent(
  state: GameState,
  candidates: StrategicCandidate[],
): boolean {
  if (candidates.length < 2) return true;
  const signature = (candidate: StrategicCandidate) => {
    const command = candidate.command;
    const action =
      command.type === 'activate'
        ? state.config.characters.find(({ id }) => id === command.characterId)?.action ?? 'passive'
        : command.type;
    return [
      command.type,
      action,
      candidate.fastValue,
      candidate.immediateScoreValue,
      candidate.defensiveValue,
      candidate.positionalValue,
      candidate.tacticalScore,
      candidate.actionPotential,
    ].join(':');
  };
  const first = signature(candidates[0]!);
  return candidates.every((candidate) => signature(candidate) === first);
}

function adaptiveRolloutCount(
  state: GameState,
  candidates: StrategicCandidate[],
  config: StrategicMonteCarloConfig,
): number {
  if (candidates.length < 2) return 0;
  const ordered = [...candidates].sort(
    (left, right) => right.tacticalScore - left.tacticalScore || left.key.localeCompare(right.key),
  );
  const best = ordered[0]!;
  const second = ordered[1]!;
  const nearTerminal =
    state.provisionalEnd ||
    (state.endWindow !== null && state.endWindow.turnsRemaining <= 1) ||
    state.stacks.filter((stack) => stack.cards.length > 0).length <= 1;
  const scale = Math.max(100, Math.abs(best.tacticalScore), Math.abs(second.tacticalScore));
  const closeTacticalValues = Math.abs(best.tacticalScore - second.tacticalScore) / scale <= 0.2;
  return nearTerminal || closeTacticalValues
    ? config.rollouts
    : Math.min(config.rollouts, 2);
}

function fallbackToPlanAhead(
  state: GameState,
  commands: Command[],
  context: StrategicMonteCarloWorkContext,
  reason: string,
  candidateSources = emptyCandidateSources(),
): BotChoice {
  context.allowBudgetOverflow = true;
  const fallback = choosePlanAhead(state, commands, context);
  if (context.profile) context.profile.decisionSource = 'fallback';
  return {
    command: fallback.command,
    rationale: `Strategic Monte Carlo fallback to Plan Ahead (${reason}); ${fallback.rationale}`,
    strategicMonteCarloDiagnostics: decisionDiagnostics(
      context,
      'fallback',
      reason,
      candidateSources,
    ),
  };
}

function chooseStrategicMonteCarlo(
  state: GameState,
  commands: Command[],
  config: StrategicMonteCarloConfig,
  context: StrategicMonteCarloWorkContext,
): BotChoice {
  if (commands.length === 1) {
    if (context.profile) context.profile.decisionSource = 'forcedAction';
    return {
      command: commands[0]!,
      rationale: 'a single legal command is forced; Monte Carlo is skipped',
      strategicMonteCarloDiagnostics: decisionDiagnostics(
        context,
        'forcedAction',
        'single legal command',
      ),
    };
  }

  if (!['turn', 'activation', 'trade', 'restore'].includes(state.phase)) {
    if (context.profile) context.profile.decisionSource = 'seededSetup';
    return {
      command: chooseSeeded(state, commands, 'strategic-mc-setup'),
      rationale: 'setup uses a deterministic seeded legal choice; Monte Carlo is skipped',
      strategicMonteCarloDiagnostics: decisionDiagnostics(
        context,
        'seededSetup',
        'setup choice',
      ),
    };
  }

  if (state.phase === 'activation' || state.phase === 'trade') {
    context.allowBudgetOverflow = true;
    const choice = choosePlanAhead(state, commands, context);
    if (context.profile) context.profile.decisionSource = 'tacticalSearch';
    return {
      ...choice,
      rationale: `Plan Ahead executes tactical within-turn choices; ${choice.rationale}`,
      strategicMonteCarloDiagnostics: decisionDiagnostics(
        context,
        'tacticalSearch',
        'within-activation Plan Ahead decision',
      ),
    };
  }

  const player = decisionPlayerIndex(state);
  const pruningStartedAt = profileTime(context);
  const fastCandidates = tacticalCandidateEvaluations(state, commands, player, context);
  const preselected = preselectStrategicCandidates(
    fastCandidates,
    Math.min(config.preselectionLimit, fastCandidates.length),
  );
  context.candidatesPreselected = preselected.length;
  if (context.profile) context.profile.candidatesPreselected = preselected.length;
  addProfileTime(context, 'candidatePruningMilliseconds', pruningStartedAt);
  let sourceCounts = emptyCandidateSources();
  try {
    if (preselected.length === 0) {
      return fallbackToPlanAhead(state, commands, context, 'candidate filtering returned no legal options');
    }

    const baselineStartedAt = profileTime(context);
    const baseline = planAheadBaseline(state, preselected, player, context);
    addProfileTime(context, 'tacticalSearchMilliseconds', baselineStartedAt);
    const tacticallyEvaluated = evaluateTacticalCandidates(baseline.candidates, player, context);
    const winningLine = tacticallyEvaluated.find(({ immediateWinningLine }) => immediateWinningLine);
    if (winningLine) {
      if (context.profile) context.profile.decisionSource = 'tacticalSearch';
      const winningSources = emptyCandidateSources();
      winningSources.tactical = 1;
      return {
        command: winningLine.command,
        rationale: 'the bounded tactical search verified a forced winning line; Monte Carlo is skipped',
        strategicMonteCarloDiagnostics: decisionDiagnostics(
          context,
          'tacticalSearch',
          'verified tactical winning line',
          winningSources,
        ),
      };
    }

    const selectionStartedAt = profileTime(context);
    const selection = selectStrategicCandidates(
      state,
      tacticallyEvaluated,
      Math.min(config.candidateCount, tacticallyEvaluated.length),
      baseline.commandKey,
    );
    sourceCounts = selection.sourceCounts;
    addProfileTime(context, 'candidatePruningMilliseconds', selectionStartedAt);
    if (selection.candidates.length === 0) {
      return fallbackToPlanAhead(state, commands, context, 'candidate selection returned no valid options');
    }

    if (candidatesAreEquivalent(state, selection.candidates)) {
      const choice =
        selection.candidates.find(({ key }) => key === selection.planAheadCommandKey) ??
        selection.candidates[0]!;
      if (context.profile) context.profile.decisionSource = 'tacticalSearch';
      return {
        command: choice.command,
        rationale: 'the shortlisted alternatives are equivalent under tactical and positional features; Plan Ahead is retained',
        strategicMonteCarloDiagnostics: decisionDiagnostics(
          context,
          'tacticalSearch',
          'no meaningful candidate distinction',
          selection.sourceCounts,
          choice.key === selection.planAheadCommandKey,
        ),
      };
    }

    const rolloutCount = adaptiveRolloutCount(state, selection.candidates, config);
    if (rolloutCount === 0) {
      const choice =
        selection.candidates.find(({ key }) => key === selection.planAheadCommandKey) ??
        selection.candidates[0]!;
      if (context.profile) context.profile.decisionSource = 'tacticalSearch';
      return {
        command: choice.command,
        rationale: 'only one meaningful candidate remains after tactical selection; Monte Carlo is skipped',
        strategicMonteCarloDiagnostics: decisionDiagnostics(
          context,
          'tacticalSearch',
          'only one meaningful candidate',
          selection.sourceCounts,
          choice.key === selection.planAheadCommandKey,
        ),
      };
    }

    context.rolloutsPerCandidate = rolloutCount;
    if (context.profile) context.profile.decisionSource = 'monteCarlo';
    const fingerprint = publicStateFingerprint(state);
    const monteCarloStartedAt = profileTime(context);
    const evaluated = selection.candidates.map((candidate) =>
      evaluateStrategicCandidate(
        state,
        candidate,
        player,
        config,
        rolloutCount,
        fingerprint,
        context,
      ),
    );
    addProfileTime(context, 'monteCarloEvaluationMilliseconds', monteCarloStartedAt);

    if (evaluated.some((candidate) => !Number.isFinite(candidate.value))) {
      return fallbackToPlanAhead(
        state,
        commands,
        context,
        'candidate evaluation produced a non-finite value',
        selection.sourceCounts,
      );
    }
    const totalRollouts = context.completedRollouts + context.truncatedRollouts;
    const averageRolloutCommands =
      totalRollouts === 0 ? 0 : context.rolloutCommands / totalRollouts;
    const minimumUsefulCommands = Math.min(
      10,
      Math.max(2, Math.floor(config.maxRolloutCommands / 4)),
    );
    if (
      totalRollouts > 0 &&
      context.truncatedRollouts / totalRollouts >= 0.9 &&
      averageRolloutCommands < minimumUsefulCommands
    ) {
      return fallbackToPlanAhead(
        state,
        commands,
        context,
        'at least 90% of rollouts stopped before useful simulation depth',
        selection.sourceCounts,
      );
    }

    evaluated.sort((left, right) => right.value - left.value || left.key.localeCompare(right.key));
    const highest = evaluated[0]!.value;
    const best = evaluated.filter((candidate) => candidate.value === highest);
    const choice = chooseSeeded(state, best, 'strategic-monte-carlo-tie');
    const selectedCandidateRank = evaluated.findIndex(({ key }) => key === choice.key) + 1;
    const averageScoreDifferential = weightedAverage(
      evaluated,
      ({ averageScoreDifferential: value }) => value,
      ({ completedRollouts }) => completedRollouts,
    );
    const averageFinalScore = weightedAverage(
      evaluated,
      ({ averageFinalScore: value }) => value,
      ({ completedRollouts }) => completedRollouts,
    );
    const averageFinishingPosition = weightedAverage(
      evaluated,
      ({ averageFinishingPosition: value }) => value,
      ({ completedRollouts }) => completedRollouts,
    );
    const diagnostics = decisionDiagnostics(
      context,
      'monteCarlo',
      [...choice.sources].sort().join(', ') || 'Monte Carlo utility',
      selection.sourceCounts,
      choice.key === selection.planAheadCommandKey,
      {
        scoreDifferential: averageScoreDifferential,
        finalScore: averageFinalScore,
        finishingPosition: averageFinishingPosition,
        selectedCandidateRank,
      },
    );
    return {
      command: choice.command,
      rationale: `${context.completedRollouts} completed/${context.truncatedRollouts} truncated rollouts (n=${rolloutCount} across ${evaluated.length} candidates); observed win rate ${diagnostics.observedWinRate === null ? 'not rated' : `${(diagnostics.observedWinRate * 100).toFixed(1)}%`}, average score differential ${averageScoreDifferential === null ? 'not rated' : averageScoreDifferential.toFixed(2)}, estimated utility ${diagnostics.averageEvaluatedUtility.toFixed(3)}, selected candidate ${selectedCandidateRank} (${diagnostics.candidateSelectionReason}); Plan Ahead ${diagnostics.planAheadCommandMatched ? 'agreed' : 'differed'}`,
      strategicMonteCarloDiagnostics: diagnostics,
    };
  } catch (error) {
    if (!(error instanceof StrategicMonteCarloBudgetExceeded)) throw error;
    return fallbackToPlanAhead(state, commands, context, error.message, sourceCounts);
  }
}

export function chooseBotCommand(
  state: GameState,
  strategy: BotStrategy,
  strategicMonteCarlo?: StrategicMonteCarloConfigOverrides,
  profileSink?: StrategicMonteCarloProfileSink,
): BotChoice {
  if (strategy === 'strategicMonteCarlo') {
    const config = resolveStrategicMonteCarloConfig(strategicMonteCarlo);
    const context = createWorkContext(config, profileSink !== undefined);
    const startedAt = profileTime(context);
    const offered = legalCommands(state);
    if (context.profile) context.profile.legalCommandsConsidered += offered.length;
    if (offered.length === 0) throw new Error(`No legal command is available in phase ${state.phase}.`);
    const choice = chooseStrategicMonteCarlo(
      state,
      progressCandidates(state, offered),
      config,
      context,
    );
    if (context.profile && profileSink) {
      const totalRollouts = context.completedRollouts + context.truncatedRollouts;
      context.profile.decisionMilliseconds = globalThis.performance.now() - startedAt;
      context.profile.averageMillisecondsPerRollout =
        totalRollouts > 0 ? context.profile.rolloutMilliseconds / totalRollouts : null;
      context.profile.simulatedCommandsPerSecond =
        context.profile.rolloutMilliseconds > 0
          ? (context.profile.rolloutCommands * 1_000) / context.profile.rolloutMilliseconds
          : null;
      profileSink({ ...context.profile });
    }
    return choice;
  }

  const offered = legalCommands(state);
  if (offered.length === 0) throw new Error(`No legal command is available in phase ${state.phase}.`);
  const restore = forcedRestore(state, offered);
  if (restore) return restore;
  const commands = progressCandidates(state, offered);

  switch (strategy) {
    case 'hybrid':
      return chooseHybrid(state, commands);
    case 'pointFocused':
      return choosePointFocused(state, commands);
    case 'obstructionFocused':
      return chooseObstructionFocused(state, commands);
    case 'planAhead':
      return choosePlanAhead(state, commands);
  }
}
