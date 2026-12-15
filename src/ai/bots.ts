import {
  apply,
  actionTargets,
  cardPoints,
  canMoveOrAct,
  decisionPlayerIndex,
  isOccupied,
  isSegmentBlocked,
  legalCommands,
  neighbors,
  normalMoveDestinations,
  randInt,
  rollD20,
  segKey,
  SIZE,
  type BotStrategy,
  type Command,
  type GameState,
} from '../engine';

export interface BotChoice {
  command: Command;
  rationale: string;
}

export interface StrategicMonteCarloConfig {
  candidateCount: number;
  rollouts: number;
  rolloutPolicy: 'hybrid' | 'planAheadLite';
  maxRolloutCommands: number;
  maxRolloutTurns: number;
  winWeight: number;
  scoreDifferentialWeight: number;
  finalScoreWeight: number;
  finishingPositionWeight: number;
  tacticalWeight: number;
  positionalWeight: number;
}

export type StrategicMonteCarloConfigOverrides = Partial<StrategicMonteCarloConfig>;

export const DEFAULT_STRATEGIC_MONTE_CARLO_CONFIG: Readonly<StrategicMonteCarloConfig> = Object.freeze({
  candidateCount: 2,
  rollouts: 2,
  rolloutPolicy: 'planAheadLite',
  maxRolloutCommands: 500,
  maxRolloutTurns: 100,
  winWeight: 10_000,
  scoreDifferentialWeight: 50,
  finalScoreWeight: 15,
  finishingPositionWeight: 250,
  tacticalWeight: 100,
  positionalWeight: 0.25,
});

export function resolveStrategicMonteCarloConfig(
  overrides: StrategicMonteCarloConfigOverrides = {},
): StrategicMonteCarloConfig {
  const config = { ...DEFAULT_STRATEGIC_MONTE_CARLO_CONFIG, ...overrides };
  for (const [name, value, maximum] of [
    ['candidateCount', config.candidateCount, 100],
    ['rollouts', config.rollouts, 1000],
    ['maxRolloutCommands', config.maxRolloutCommands, 1_000_000],
    ['maxRolloutTurns', config.maxRolloutTurns, 100_000],
  ] as const) {
    if (!Number.isSafeInteger(value) || value < 1 || value > maximum) {
      throw new Error(`Strategic Monte Carlo ${name} must be an integer from 1 to ${maximum}.`);
    }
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
  return after.players[player]!.score - before.players[player]!.score;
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
    command.type === 'merchantTrade'
  ) {
    return true;
  }
  return command.type === 'action' && actionCanScore(state, command);
}

function bestImmediatePoints(state: GameState, player: number, tradeDepth = 1): number {
  let best = 0;
  for (const command of legalCommands(state)) {
    if (!canScoreWithCommand(state, command)) continue;
    const next = apply(state, command).state;
    const gain = scoreGain(state, next, player);
    if (gain > best) best = gain;
    if (
      tradeDepth > 0 &&
      next.phase === 'trade' &&
      next.pendingTrade?.step === 'select'
    ) {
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

function planAheadStateValue(state: GameState, rootPlayer: number): number {
  if (state.result) {
    if (state.result.winners.includes(rootPlayer)) return 1_000_000;
    return -1_000_000;
  }

  const root = state.players[rootPlayer]!;
  let opponentScore = 0;
  for (let player = 0; player < state.players.length; player++) {
    if (player !== rootPlayer) opponentScore += state.players[player]!.score;
  }

  const rootOptions = availableOptions(state, null);
  return (root.score - opponentScore) * 1_000 + rootOptions * 10 + visibleTopPoints(state);
}

function planAheadSearch(
  state: GameState,
  remaining: number,
  rootPlayer: number,
): number {
  if (remaining === 0 || state.result) return planAheadStateValue(state, rootPlayer);

  const commands = progressCandidates(state, legalCommands(state));
  if (commands.length === 0) return planAheadStateValue(state, rootPlayer);

  const actingPlayer = decisionPlayerIndex(state);
  const evaluated = commands.map((command) => {
    const next = apply(state, command).state;
    const gain = next.players[actingPlayer]!.score - state.players[actingPlayer]!.score;
    const immediate = (actingPlayer === rootPlayer ? gain : -gain) * 100;
    return { command, next, immediate };
  });

  const sorted = [...evaluated].sort((left, right) => {
    if (right.immediate !== left.immediate) return right.immediate - left.immediate;
    const leftKey = `${left.command.type}:${JSON.stringify(left.command)}`;
    const rightKey = `${right.command.type}:${JSON.stringify(right.command)}`;
    return leftKey.localeCompare(rightKey);
  });

  let best = actingPlayer === rootPlayer ? -Infinity : Infinity;
  for (const candidate of sorted.slice(0, PLAN_AHEAD_COMMAND_LIMIT)) {
    const value =
      candidate.immediate +
      planAheadSearch(candidate.next, remaining - 1, rootPlayer);
    if (actingPlayer === rootPlayer) best = Math.max(best, value);
    else best = Math.min(best, value);
  }
  return best;
}

function choosePlanAhead(state: GameState, commands: Command[]): BotChoice {
  if (!['turn', 'activation', 'trade', 'restore'].includes(state.phase)) {
    return {
      command: chooseSeeded(state, commands, 'plan-ahead-setup'),
      rationale: 'Setup uses a seeded choice among legal commands; the three-ply search applies during play.',
    };
  }

  const rootPlayer = decisionPlayerIndex(state);
  const evaluated = commands.map((command) => {
    const next = apply(state, command).state;
    const gain = scoreGain(state, next, rootPlayer);
    const horizon = planAheadSearch(next, 2, rootPlayer);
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

function openDistancesToStacks(state: GameState, start: number): Map<number, number> {
  const targets = new Set(state.stacks.filter((stack) => stack.cards.length > 0).map((stack) => stack.pos));
  const distances = new Map<number, number>();
  const queue = [start];
  const distanceByPosition = new Int16Array(SIZE * SIZE);
  distanceByPosition.fill(-1);
  distanceByPosition[start] = 0;
  for (let cursor = 0; cursor < queue.length && distances.size < targets.size; cursor++) {
    const position = queue[cursor]!;
    if (targets.has(position)) distances.set(position, distanceByPosition[position]!);
    for (const next of neighbors(position)) {
      if (distanceByPosition[next] !== -1 || isSegmentBlocked(state, segKey(position, next))) continue;
      if (!targets.has(next) && isOccupied(state, next)) continue;
      distanceByPosition[next] = distanceByPosition[position]! + 1;
      queue.push(next);
    }
  }
  return distances;
}

function rolloutPositionValue(state: GameState): number {
  let readyHeroes = 0;
  let eliminatedHeroes = 0;
  let movementOptions = 0;
  let reachableTreasureValue = 0;
  for (const id of state.characterOrder) {
    const hero = state.characters[id]!;
    if (hero.status === 'eliminated') {
      eliminatedHeroes++;
      continue;
    }
    if (hero.status !== 'ready' || hero.pos === null) continue;
    readyHeroes++;
    movementOptions += normalMoveDestinations(state, id).length;
    const distances = openDistancesToStacks(state, hero.pos);
    const bestTreasure = state.stacks.reduce((best, stack) => {
      const top = stack.cards.at(-1);
      if (!top) return best;
      const distance = distances.get(stack.pos);
      if (distance === undefined) return best;
      return Math.max(best, cardPoints(top) / (distance + 1));
    }, 0);
    reachableTreasureValue += bestTreasure;
  }

  const tradeInformationValue =
    state.pendingTrade?.step === 'select'
      ? Math.max(...state.pendingTrade.cards.map(cardPoints), 0)
      : 0;
  return readyHeroes * 12 - eliminatedHeroes * 18 + movementOptions * 1.5 + reachableTreasureValue * 3 + tradeInformationValue;
}

function rolloutStateValue(state: GameState, player: number): number {
  const opponentScore = state.players.reduce(
    (best, contestant, index) => (index === player ? best : Math.max(best, contestant.score)),
    0,
  );
  const activeCharacter = state.activation?.characterId;
  const activeOptions = activeCharacter
    ? normalMoveDestinations(state, activeCharacter).length +
      actionTargets(state, activeCharacter).length * 2
    : 0;
  return (state.players[player]!.score - opponentScore) * 100 + rolloutPositionValue(state) + activeOptions * 4;
}

function rolloutQuickPositionValue(state: GameState): number {
  let value = 0;
  for (const id of state.characterOrder) {
    const hero = state.characters[id]!;
    if (hero.status !== 'ready' || hero.pos === null) continue;
    const nearestTreasure = state.stacks.reduce((best, stack) => {
      const top = stack.cards.at(-1);
      if (!top) return best;
      const hx = hero.pos! % SIZE;
      const hy = Math.floor(hero.pos! / SIZE);
      const sx = stack.pos % SIZE;
      const sy = Math.floor(stack.pos / SIZE);
      const distance = Math.max(Math.abs(hx - sx), Math.abs(hy - sy));
      return Math.max(best, cardPoints(top) / (distance + 1));
    }, 0);
    value += nearestTreasure;
  }
  return value;
}

function choosePlanAheadLite(
  state: GameState,
  commands: Command[],
  candidateCount: number,
): BotChoice {
  if (!['turn', 'activation', 'trade', 'restore'].includes(state.phase)) {
    return {
      command: chooseSeeded(state, commands, 'strategic-mc-rollout-setup'),
      rationale: 'the rollout setup policy chooses reproducibly among legal commands',
    };
  }

  const player = decisionPlayerIndex(state);
  const activeCharacter = state.activation?.characterId ?? null;
  const currentQuickPosition = rolloutQuickPositionValue(state);
  const scored = commands.map((command) => {
    const next = apply(state, command).state;
    const scoreGainForActor = next.players[player]!.score - state.players[player]!.score;
    const quickPositionGain = rolloutQuickPositionValue(next) - currentQuickPosition;
    const obstruction =
      command.type === 'action' ? obstructionImpact(state, next, activeCharacter) : 0;
    const quickValue = scoreGainForActor * 100 + quickPositionGain * 8 + obstruction * 5;
    return { command, next, quickValue, scoreGainForActor };
  });
  const shortlisted = [...scored]
    .sort((left, right) => {
      if (right.quickValue !== left.quickValue) return right.quickValue - left.quickValue;
      return `${left.command.type}:${JSON.stringify(left.command)}`.localeCompare(
        `${right.command.type}:${JSON.stringify(right.command)}`,
      );
    })
    .slice(0, candidateCount);
  const currentValue = rolloutStateValue(state, player);
  const evaluated = shortlisted.map((candidate) => ({
    ...candidate,
    value:
      candidate.scoreGainForActor * 100 +
      (rolloutStateValue(candidate.next, player) - currentValue) * 3 +
      candidate.quickValue,
  }));
  const highest = Math.max(...evaluated.map(({ value }) => value));
  const best = evaluated.filter(({ value }) => value === highest).map(({ command }) => command);
  return {
    command: chooseSeeded(state, best, 'strategic-mc-plan-ahead-lite'),
    rationale: `the lightweight rollout policy compares ${shortlisted.length} immediate continuations for score, treasure access, hero availability, mobility and denial`,
  };
}

function rolloutChoice(
  state: GameState,
  policy: StrategicMonteCarloConfig['rolloutPolicy'],
  candidateCount: number,
): BotChoice {
  const offered = legalCommands(state);
  if (offered.length === 0) throw new Error(`Monte Carlo rollout has no legal command in phase ${state.phase}.`);
  const restore = forcedRestore(state, offered);
  if (restore) return restore;
  const commands = progressCandidates(state, offered);
  return policy === 'hybrid'
    ? chooseHybrid(state, commands)
    : choosePlanAheadLite(state, commands, candidateCount);
}

function rolloutSeed(state: GameState, command: Command, rolloutIndex: number): number {
  return hash(
    `${state.config.seed}:${state.rng}:${state.turn}:${state.log.length}:${JSON.stringify(command)}:${rolloutIndex}`,
  );
}

interface RolloutOutcome {
  completed: boolean;
  won: boolean;
  finalScore: number;
  scoreDifferential: number;
  finishingPosition: number;
  positionalValue: number;
}

function runRollout(
  state: GameState,
  candidate: Command,
  rootPlayer: number,
  rolloutIndex: number,
  config: StrategicMonteCarloConfig,
): RolloutOutcome {
  let rolloutState = { ...state, rng: rolloutSeed(state, candidate, rolloutIndex) };
  rolloutState = apply(rolloutState, candidate).state;
  let commandCount = 1;
  while (
    !rolloutState.result &&
    commandCount < config.maxRolloutCommands &&
    rolloutState.turn <= config.maxRolloutTurns
  ) {
    const choice = rolloutChoice(rolloutState, config.rolloutPolicy, config.candidateCount);
    rolloutState = apply(rolloutState, choice.command).state;
    commandCount++;
  }
  const rootScore = rolloutState.players[rootPlayer]!.score;
  const rootCards = rolloutState.players[rootPlayer]!.claimed.length;
  const bestOpponentScore = rolloutState.players.reduce(
    (best, player, index) => (index === rootPlayer ? best : Math.max(best, player.score)),
    0,
  );
  const finishingPosition =
    1 +
    rolloutState.players.filter(
      (player, index) =>
        index !== rootPlayer &&
        (player.score > rootScore || (player.score === rootScore && player.claimed.length > rootCards)),
    ).length;
  return {
    completed: rolloutState.result !== null,
    won: rolloutState.result?.winners.includes(rootPlayer) ?? false,
    finalScore: rootScore,
    scoreDifferential: rootScore - bestOpponentScore,
    finishingPosition,
    positionalValue: rolloutPositionValue(rolloutState),
  };
}

function chooseStrategicMonteCarlo(
  state: GameState,
  commands: Command[],
  overrides: StrategicMonteCarloConfigOverrides = {},
): BotChoice {
  if (!['turn', 'activation', 'trade', 'restore'].includes(state.phase)) {
    return {
      command: chooseSeeded(state, commands, 'strategic-mc-setup'),
      rationale: 'setup uses a seeded choice among legal commands; Monte Carlo evaluation applies during play',
    };
  }
  const config = resolveStrategicMonteCarloConfig(overrides);
  if (state.phase === 'activation' || state.phase === 'trade') {
    const choice = choosePlanAheadLite(state, commands, config.candidateCount);
    return {
      ...choice,
      rationale: `PlanAheadLite resolves within-turn choices; Monte Carlo rollouts compare legal activations and Restore decisions at decision boundaries. ${choice.rationale}`,
    };
  }
  const player = decisionPlayerIndex(state);
  const tactical = commands.map((command) => ({
    command,
    point: pointValue(state, command, player).value,
    obstruction: obstructionValue(state, command).value,
  }));
  const pointScores = normalizeScores(tactical.map(({ point }) => point));
  const obstructionScores = normalizeScores(tactical.map(({ obstruction }) => obstruction));
  const candidates = tactical
    .map((candidate, index) => ({
      ...candidate,
      tacticalValue: (pointScores[index]! + obstructionScores[index]!) / 20_000,
      stableKey: `${candidate.command.type}:${JSON.stringify(candidate.command)}`,
    }))
    .sort((left, right) => right.tacticalValue - left.tacticalValue || left.stableKey.localeCompare(right.stableKey))
    .slice(0, config.candidateCount);

  const evaluated = candidates.map((candidate) => {
    const outcomes = Array.from({ length: config.rollouts }, (_, rolloutIndex) =>
      runRollout(state, candidate.command, player, rolloutIndex, config),
    );
    const average = (select: (outcome: RolloutOutcome) => number) =>
      outcomes.reduce((total, outcome) => total + select(outcome), 0) / outcomes.length;
    const winRate = average((outcome) => Number(outcome.won));
    const completedRollouts = outcomes.filter((outcome) => outcome.completed).length;
    const scoreDifferential = average((outcome) => outcome.scoreDifferential);
    const finalScore = average((outcome) => outcome.finalScore);
    const averageFinishingPosition = average((outcome) => outcome.finishingPosition);
    const finishingPositionUtility = state.players.length - averageFinishingPosition;
    const positionValue = average((outcome) => outcome.positionalValue);
    const value =
      winRate * config.winWeight +
      scoreDifferential * config.scoreDifferentialWeight +
      finalScore * config.finalScoreWeight +
      finishingPositionUtility * config.finishingPositionWeight +
      positionValue * config.positionalWeight +
      candidate.tacticalValue * config.tacticalWeight;
    return { ...candidate, value, winRate, scoreDifferential, finalScore, averageFinishingPosition, completedRollouts };
  });
  const highest = Math.max(...evaluated.map(({ value }) => value));
  const best = evaluated.filter(({ value }) => value === highest);
  const choice = chooseSeeded(state, best, 'strategic-monte-carlo-tie');
  return {
    command: choice.command,
    rationale: `${choice.completedRollouts}/${config.rollouts} seeded ${config.rolloutPolicy} rollouts completed across ${candidates.length} tactically pruned candidates; win rate ${(choice.winRate * 100).toFixed(1)}%, average score differential ${choice.scoreDifferential.toFixed(2)}, final score ${choice.finalScore.toFixed(2)}, average finishing position ${choice.averageFinishingPosition.toFixed(2)}`,
  };
}

export function chooseBotCommand(
  state: GameState,
  strategy: BotStrategy,
  strategicMonteCarlo?: StrategicMonteCarloConfigOverrides,
): BotChoice {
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
    case 'strategicMonteCarlo':
      return chooseStrategicMonteCarlo(state, commands, strategicMonteCarlo);
  }
}
