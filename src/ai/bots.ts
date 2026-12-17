import {
  apply,
  actionTargets,
  cardPoints,
  canActivateCharacter,
  canMoveOrAct,
  dashDestinations,
  decisionPlayerIndex,
  isOccupied,
  isPositionBlocked,
  isSegmentBlocked,
  legalCommands,
  matchGroupIndexForPlayer,
  matchGroups,
  matchStandings,
  neighbors,
  normalMoveDestinations,
  randInt,
  restoreCandidates,
  rollD20,
  segKey,
  SIZE,
  type BotStrategy,
  type Command,
  type GameState,
  type StrategicMonteCarloDecisionDiagnostics,
} from '../engine';

export interface BotChoice {
  command: Command;
  rationale: string;
  strategicMonteCarloDiagnostics?: StrategicMonteCarloDecisionDiagnostics;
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
  const beforeStanding = matchStandings(before.config, before.players)[matchGroupIndexForPlayer(before.config, player)]!;
  const afterStanding = matchStandings(after.config, after.players)[matchGroupIndexForPlayer(after.config, player)]!;
  return afterStanding.score - beforeStanding.score;
}

function actionCanScore(state: GameState, command: Extract<Command, { type: 'action' }>): boolean {
  const actorId = state.activation?.characterId;
  const actionId = state.config.characters.find((character) => character.id === actorId)?.action;
  if (actionId === 'inspire' || actionId === 'teleport' || actionId === 'vault') return true;
  if (actionId === 'shift') {
    const sourceId = command.target.copyCharacterId;
    const copiedAction = state.config.characters.find((character) => character.id === sourceId)?.action;
    if (copiedAction === 'inspire' || copiedAction === 'teleport' || copiedAction === 'vault') return true;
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
): number {
  if (remaining === 0 || state.result) return planAheadStateValue(state, rootPlayer);

  const commands = progressCandidates(state, legalCommands(state));
  if (commands.length === 0) return planAheadStateValue(state, rootPlayer);

  const actingPlayer = decisionPlayerIndex(state);
  const evaluated = commands.map((command) => {
    const next = apply(state, command).state;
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
      planAheadSearch(candidate.next, remaining - 1, rootPlayer);
    if (sameTeam) best = Math.max(best, value);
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
      if (isOccupied(state, next) || isPositionBlocked(state, next)) continue;
      distanceByPosition[next] = distanceByPosition[position]! + 1;
      queue.push(next);
    }
  }
  return distances;
}

interface PlayerPositionPotential {
  value: number;
  readyHeroes: number;
  actionOptions: number;
  reachableStacks: number;
}

function playerTurnDistance(state: GameState, player: number): number {
  const currentPlayer = decisionPlayerIndex(state);
  return (player - currentPlayer + state.players.length) % state.players.length;
}

function playerRestoreOptions(state: GameState, player: number): number {
  const candidates = new Set(restoreCandidates(state));
  return state.characterOrder.filter((id) => {
    if (!candidates.has(id)) return false;
    const reservationOwner = state.restReservations.find((reservation) => reservation.characterId === id)?.player;
    return reservationOwner === undefined || reservationOwner === player;
  }).length;
}

function playerPositionPotential(state: GameState, player: number): PlayerPositionPotential {
  const perspective = player === state.currentPlayer ? state : { ...state, currentPlayer: player };
  let readyHeroes = 0;
  let actionOptions = 0;
  const stackValues = new Map<number, number>();
  for (const id of state.characterOrder) {
    const hero = state.characters[id]!;
    if (
      state.phase === 'activation' &&
      player !== state.currentPlayer &&
      state.activation?.characterId === id
    ) {
      continue;
    }
    if (hero.status !== 'ready' || hero.pos === null || !canActivateCharacter(perspective, id)) continue;
    if (!canMoveOrAct(perspective, id)) continue;
    readyHeroes++;
    actionOptions += actionTargets(perspective, id).length;
    const normalDests = new Set(normalMoveDestinations(perspective, id));
    const dashDests = new Set(dashDestinations(perspective, id));
    const distances = openDistancesToStacks(perspective, hero.pos);
    for (const stack of state.stacks) {
      const top = stack.cards.at(-1);
      if (!top) continue;
      const distance = distances.get(stack.pos);
      if (distance === undefined) continue;
      const points = cardPoints(top);
      const routeValue = points / (1 + distance * 0.7);
      const immediateValue = Math.max(normalDests.has(stack.pos) ? points : 0, dashDests.has(stack.pos) ? points * 0.85 : 0);
      stackValues.set(stack.pos, Math.max(stackValues.get(stack.pos) ?? 0, routeValue + immediateValue));
    }
  }

  const distanceToTurn = playerTurnDistance(state, player);
  const turnAccessDiscount = 1 / (1 + distanceToTurn * 0.55);
  const treasureAccess = [...stackValues.values()].reduce((total, value) => total + value, 0);
  const readiness =
    Math.min(readyHeroes, 3) * 3 +
    Math.min(actionOptions, 6) * 0.5 +
    Math.min(playerRestoreOptions(state, player), 2) * 1.5;
  const tradeInformation =
    state.pendingTrade?.step === 'select' && state.currentPlayer === player
      ? Math.max(...state.pendingTrade.cards.map(cardPoints), 0) * 0.4
      : 0;
  return {
    value: (treasureAccess + readiness + tradeInformation) * turnAccessDiscount,
    readyHeroes,
    actionOptions,
    reachableStacks: stackValues.size,
  };
}

export function rolloutPositionValue(state: GameState, player: number): number {
  const rootGroupIndex = matchGroupIndexForPlayer(state.config, player);
  const groups = matchGroups(state.config);
  const ownPotential = groups[rootGroupIndex]!.playerIndices.reduce(
    (total, teammate) => total + playerPositionPotential(state, teammate).value,
    0,
  );
  let bestOpponentPotential = 0;
  for (const group of groups) {
    if (group.index === rootGroupIndex) continue;
    const potential = group.playerIndices.reduce(
      (total, teammate) => total + playerPositionPotential(state, teammate).value,
      0,
    );
    bestOpponentPotential = Math.max(bestOpponentPotential, potential);
  }
  return ownPotential - bestOpponentPotential * 0.8;
}

function rolloutStateValue(state: GameState, player: number): number {
  const rootGroupIndex = matchGroupIndexForPlayer(state.config, player);
  const standings = matchStandings(state.config, state.players);
  const rootScore = standings[rootGroupIndex]!.score;
  const opponentScore = Math.max(...standings.filter((standing) => standing.index !== rootGroupIndex).map((standing) => standing.score));
  const activeCharacter = state.activation?.characterId;
  const activeOptions =
    activeCharacter &&
    matchGroupIndexForPlayer(state.config, decisionPlayerIndex(state)) === rootGroupIndex
      ? normalMoveDestinations(state, activeCharacter).length + actionTargets(state, activeCharacter).length * 2
      : 0;
  return (rootScore - opponentScore) * 100 + rolloutPositionValue(state, player) + activeOptions * 4;
}

function quickPlayerOpportunity(state: GameState, player: number): number {
  const perspective = player === state.currentPlayer ? state : { ...state, currentPlayer: player };
  let readyHeroes = 0;
  let actionOptions = 0;
  const stackValues = new Map<number, number>();
  for (const id of state.characterOrder) {
    const hero = state.characters[id]!;
    if (
      state.phase === 'activation' &&
      player !== state.currentPlayer &&
      state.activation?.characterId === id
    ) {
      continue;
    }
    if (hero.status !== 'ready' || hero.pos === null || !canActivateCharacter(perspective, id)) continue;
    if (!canMoveOrAct(perspective, id)) continue;
    readyHeroes++;
    actionOptions += Math.min(actionTargets(perspective, id).length, 2);
    for (const stack of state.stacks) {
      const top = stack.cards.at(-1);
      if (!top) continue;
      const hx = hero.pos! % SIZE;
      const hy = Math.floor(hero.pos! / SIZE);
      const sx = stack.pos % SIZE;
      const sy = Math.floor(stack.pos / SIZE);
      const distance = Math.max(Math.abs(hx - sx), Math.abs(hy - sy));
      stackValues.set(stack.pos, Math.max(stackValues.get(stack.pos) ?? 0, cardPoints(top) / (distance + 1)));
    }
  }
  const access = [...stackValues.values()].reduce((sum, value) => sum + value, 0);
  return access + Math.min(readyHeroes, 3) * 2 + actionOptions * 0.4 + Math.min(playerRestoreOptions(state, player), 2);
}

function rolloutQuickPositionValue(state: GameState, player: number): number {
  const rootGroupIndex = matchGroupIndexForPlayer(state.config, player);
  const groups = matchGroups(state.config);
  const own = groups[rootGroupIndex]!.playerIndices.reduce(
    (total, teammate) => total + quickPlayerOpportunity(state, teammate),
    0,
  );
  let opponent = 0;
  for (const group of groups) {
    if (group.index === rootGroupIndex) continue;
    const opportunity = group.playerIndices.reduce(
      (total, teammate) => total + quickPlayerOpportunity(state, teammate),
      0,
    );
    opponent = Math.max(opponent, opportunity);
  }
  return own - opponent * 0.8;
}

function choosePlanAheadLite(
  state: GameState,
  commands: Command[],
  candidateCount: number,
  rootPlayer = decisionPlayerIndex(state),
): BotChoice {
  if (!['turn', 'activation', 'trade', 'restore'].includes(state.phase)) {
    return {
      command: chooseSeeded(state, commands, 'strategic-mc-rollout-setup'),
      rationale: 'the rollout setup policy chooses reproducibly among legal commands',
    };
  }

  const player = decisionPlayerIndex(state);
  const sameTeam = matchGroupIndexForPlayer(state.config, player) === matchGroupIndexForPlayer(state.config, rootPlayer);
  const activeCharacter = state.activation?.characterId ?? null;
  const currentQuickPosition = rolloutQuickPositionValue(state, rootPlayer);
  const scored = commands.map((command) => {
    const next = apply(state, command).state;
    const scoreGainForActor = scoreGain(state, next, player);
    const quickPositionGain =
      (rolloutQuickPositionValue(next, rootPlayer) - currentQuickPosition) * (sameTeam ? 1 : -1);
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
  key: string;
  planAheadValue: number;
  immediateWinningLine: boolean;
  immediateScoreValue: number;
  defensiveValue: number;
  positionalValue: number;
  tacticalValue: number;
  sources: Set<CandidateSource>;
}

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

function rolloutSeed(state: GameState, rolloutIndex: number, salt: string): number {
  const publicState = {
    turn: state.turn,
    phase: state.phase,
    currentPlayer: decisionPlayerIndex(state),
    scores: state.players.map(({ score, claimed }) => [score, claimed.length]),
    characters: state.characterOrder.map((id) => {
      const character = state.characters[id]!;
      return [id, character.status, character.pos];
    }),
    stacks: state.stacks.map((stack) => [stack.pos, stack.cards.length, stack.cards.at(-1)]),
    barriers: state.barriers.map(({ seg }) => seg),
    wards: state.wards.map(({ creatorId, position }) => [creatorId, position]),
    blockedPositions: state.blockedPositions.map(({ creatorId, position }) => [creatorId, position]),
    logLength: state.log.length,
  };
  return hash(`${state.config.seed}:${JSON.stringify(publicState)}:${rolloutIndex}:${salt}`);
}

export function prepareStrategicMonteCarloRolloutState(
  state: GameState,
  candidate: Command,
  rolloutIndex: number,
): GameState {
  const immediateState = apply(state, candidate).state;
  return {
    ...immediateState,
    // Apply the candidate with the actual next engine roll; sample only future randomness on the copy.
    rng: rolloutSeed(state, rolloutIndex, 'shared-future-scenario'),
  };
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

function estimatedRolloutUtility(state: GameState, player: number, scoreDifferential: number): number {
  const scoreAdvantage = 0.5 + 0.5 * Math.tanh(scoreDifferential / 30);
  const positionAdvantage = 0.5 + 0.5 * Math.tanh(rolloutPositionValue(state, player) / 35);
  return 0.65 * scoreAdvantage + 0.35 * positionAdvantage;
}

export function runStrategicMonteCarloRollout(
  state: GameState,
  candidate: Command,
  rootPlayer: number,
  rolloutIndex: number,
  configOverrides: StrategicMonteCarloConfigOverrides = {},
): StrategicMonteCarloRolloutOutcome {
  const config = resolveStrategicMonteCarloConfig(configOverrides);
  const startingTurn = state.turn;
  let rolloutState = prepareStrategicMonteCarloRolloutState(state, candidate, rolloutIndex);
  let commandCount = 1;
  while (
    !rolloutState.result &&
    commandCount < config.maxRolloutCommands &&
    rolloutState.turn - startingTurn < config.maxRolloutTurns
  ) {
    const choice = rolloutChoice(rolloutState, config.rolloutPolicy, config.candidateCount);
    rolloutState = apply(rolloutState, choice.command).state;
    commandCount++;
  }

  const rootGroupIndex = matchGroupIndexForPlayer(rolloutState.config, rootPlayer);
  const standings = matchStandings(rolloutState.config, rolloutState.players);
  const rootScore = standings[rootGroupIndex]!.score;
  const bestOpponentScore = Math.max(...standings.filter((standing) => standing.index !== rootGroupIndex).map((standing) => standing.score));
  const scoreDifferential = rootScore - bestOpponentScore;
  if (rolloutState.result) {
    return {
      status: completedRolloutStatus(rolloutState, rootPlayer),
      finalScore: rootScore,
      scoreDifferential,
      finishingPosition: finishingPosition(rolloutState, rootPlayer),
      estimatedUtility: new Set(rolloutState.result.winners.map((winner) =>
        matchGroupIndexForPlayer(rolloutState.config, winner),
      )).size > 1
        ? 0.5
        : rolloutState.result.winners.includes(rootPlayer)
          ? 1
          : 0,
      positionalValue: rolloutPositionValue(rolloutState, rootPlayer),
    };
  }

  const truncatedByCommands = commandCount >= config.maxRolloutCommands;
  return {
    status: truncatedByCommands ? 'truncatedCommands' : 'truncatedTurns',
    finalScore: rootScore,
    scoreDifferential,
    finishingPosition: finishingPosition(rolloutState, rootPlayer),
    estimatedUtility: estimatedRolloutUtility(rolloutState, rootPlayer, scoreDifferential),
    positionalValue: rolloutPositionValue(rolloutState, rootPlayer),
  };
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

function tacticalCandidateEvaluations(
  state: GameState,
  commands: Command[],
  rootPlayer: number,
  config: StrategicMonteCarloConfig,
): StrategicCandidate[] {
  const sampleCount = Math.min(config.rollouts, 3);
  const raw = commands.map((command) => {
    const immediateState = apply(state, command).state;
    const candidate: StrategicCandidate = {
      command,
      key: candidateKey(command),
      planAheadValue: 0,
      immediateWinningLine: false,
      immediateScoreValue: 0,
      defensiveValue: obstructionImpact(
        state,
        immediateState,
        command.type === 'activate' ? command.characterId : null,
      ),
      positionalValue: 0,
      tacticalValue: 0,
      sources: new Set<CandidateSource>(),
    };

    for (let scenario = 0; scenario < sampleCount; scenario++) {
      const sampledState =
        scenario === 0 ? immediateState : prepareStrategicMonteCarloRolloutState(state, command, scenario);
      const planAheadContinuation = planAheadSearch(sampledState, 2, rootPlayer);
      if (scenario === 0 && planAheadContinuation >= PLAN_AHEAD_TERMINAL_WIN_VALUE) {
        candidate.immediateWinningLine = true;
      }
      const immediateGain = scoreGain(state, immediateState, rootPlayer);
      candidate.planAheadValue += immediateGain * 100 + planAheadContinuation;
      candidate.immediateScoreValue += immediateGain + bestImmediatePoints(sampledState, rootPlayer);
      candidate.positionalValue += rolloutPositionValue(sampledState, rootPlayer);
    }
    candidate.planAheadValue /= sampleCount;
    candidate.immediateScoreValue /= sampleCount;
    candidate.positionalValue /= sampleCount;
    return candidate;
  });

  const planAheadScores = normalizeScores(raw.map(({ planAheadValue }) => planAheadValue));
  const pointScores = normalizeScores(raw.map(({ immediateScoreValue }) => immediateScoreValue));
  const defensiveScores = normalizeScores(raw.map(({ defensiveValue }) => defensiveValue));
  return raw.map((candidate, index) => ({
    ...candidate,
    tacticalValue: planAheadScores[index]! * 0.6 + pointScores[index]! * 0.25 + defensiveScores[index]! * 0.15,
  }));
}

function selectStrategicCandidates(
  state: GameState,
  candidates: StrategicCandidate[],
  maximum: number,
): { candidates: StrategicCandidate[]; planAheadCommandKey: string; sourceCounts: StrategicMonteCarloDecisionDiagnostics['candidateSources'] } {
  const isDominated = (candidate: StrategicCandidate) => {
    const values = [
      candidate.planAheadValue,
      candidate.immediateScoreValue,
      candidate.defensiveValue,
      candidate.positionalValue,
    ];
    return candidates.some((other) => {
      if (other === candidate) return false;
      const otherValues = [
        other.planAheadValue,
        other.immediateScoreValue,
        other.defensiveValue,
        other.positionalValue,
      ];
      return otherValues.every((value, index) => value >= values[index]!) &&
        otherValues.some((value, index) => value > values[index]!);
    });
  };
  const ordered = [...candidates].sort(
    (left, right) =>
      right.planAheadValue - left.planAheadValue ||
      right.tacticalValue - left.tacticalValue ||
      left.key.localeCompare(right.key),
  );
  const selected = new Map<string, StrategicCandidate>();
  const add = (candidate: StrategicCandidate | undefined, source: CandidateSource, preserve = false) => {
    if (!candidate || (!preserve && isDominated(candidate))) return;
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
        right.planAheadValue - left.planAheadValue ||
        left.key.localeCompare(right.key),
    )[0];

  add(ordered.find(({ immediateWinningLine }) => immediateWinningLine), 'tactical', true);
  add(bestOf((candidate) => candidate.planAheadValue), 'tactical', true);
  add(bestOf((candidate) => candidate.immediateScoreValue), 'immediateScore');
  add(bestOf((candidate) => candidate.defensiveValue), 'defensive');
  add(bestOf((candidate) => candidate.positionalValue), 'positional');

  const representedPlans = new Set(
    [...selected.values()].map((candidate) => strategicDistinctKey(state, candidate.command)),
  );
  for (const candidate of ordered) {
    if (selected.size >= maximum) break;
    if (isDominated(candidate)) continue;
    const plan = strategicDistinctKey(state, candidate.command);
    if (representedPlans.has(plan)) continue;
    representedPlans.add(plan);
    add(candidate, 'strategicallyDistinct');
  }
  for (const candidate of ordered) {
    if (selected.size >= maximum) break;
    if (isDominated(candidate)) continue;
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
  return {
    candidates: chosen,
    planAheadCommandKey: ordered[0]!.key,
    sourceCounts,
  };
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

function completedStatus(outcome: StrategicMonteCarloRolloutOutcome): outcome is StrategicMonteCarloRolloutOutcome & {
  status: 'completedWin' | 'completedLoss' | 'completedDraw';
} {
  return outcome.status === 'completedWin' || outcome.status === 'completedLoss' || outcome.status === 'completedDraw';
}

function evaluateStrategicCandidate(
  state: GameState,
  candidate: StrategicCandidate,
  rootPlayer: number,
  config: StrategicMonteCarloConfig,
): EvaluatedStrategicCandidate {
  const outcomes = Array.from({ length: config.rollouts }, (_, rolloutIndex) =>
    runStrategicMonteCarloRollout(state, candidate.command, rootPlayer, rolloutIndex, config),
  );
  const completed = outcomes.filter(completedStatus);
  const truncated = outcomes.length - completed.length;
  const count = (status: StrategicMonteCarloRolloutStatus) => outcomes.filter((outcome) => outcome.status === status).length;
  const mean = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  const observedWins = count('completedWin');
  const observedLosses = count('completedLoss');
  const observedDraws = count('completedDraw');
  const completedRollouts = completed.length;
  const averageScoreDifferential = mean(completed.map(({ scoreDifferential }) => scoreDifferential));
  const averageFinalScore = mean(completed.map(({ finalScore }) => finalScore));
  const averageFinishingPosition = mean(completed.map(({ finishingPosition }) => finishingPosition));
  const averageEvaluatedUtility = mean(outcomes.map(({ estimatedUtility }) => estimatedUtility)) ?? 0;
  const averagePositionValue = mean(outcomes.map((outcome) => outcome.positionalValue)) ?? 0;
  const observedWinRate = completedRollouts
    ? (observedWins + observedDraws * 0.5) / completedRollouts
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
  const scoreUtility = averageScoreDifferential === null ? 0.5 : normalizedDifferential(averageScoreDifferential);
  const finalScoreUtility = averageFinalScore === null ? 0.5 : normalizedFinalScore(averageFinalScore, state);
  const rankUtility = averageFinishingPosition === null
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
    completedRollouts,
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
    const choice = choosePlanAhead(state, commands);
    return {
      ...choice,
      rationale: `Plan Ahead executes tactical within-turn choices; ${choice.rationale}`,
    };
  }

  const player = decisionPlayerIndex(state);
  const rankedCandidates = tacticalCandidateEvaluations(state, commands, player, config);
  const selection = selectStrategicCandidates(state, rankedCandidates, config.candidateCount);
  const evaluated = selection.candidates
    .map((candidate) => evaluateStrategicCandidate(state, candidate, player, config))
    .sort((left, right) => right.value - left.value || left.key.localeCompare(right.key));
  const highest = evaluated[0]!.value;
  const best = evaluated.filter((candidate) => candidate.value === highest);
  const protectedWin = evaluated.find(({ immediateWinningLine }) => immediateWinningLine);
  const choice = protectedWin ?? chooseSeeded(state, best, 'strategic-monte-carlo-tie');
  const selectedCandidateRank = evaluated.findIndex(({ key }) => key === choice.key) + 1;
  const completedRollouts = evaluated.reduce((total, candidate) => total + candidate.completedRollouts, 0);
  const truncatedRollouts = evaluated.reduce((total, candidate) => total + candidate.truncatedRollouts, 0);
  const observedWins = evaluated.reduce((total, candidate) => total + candidate.observedWins, 0);
  const observedLosses = evaluated.reduce((total, candidate) => total + candidate.observedLosses, 0);
  const observedDraws = evaluated.reduce((total, candidate) => total + candidate.observedDraws, 0);
  const completedDifferentials = evaluated.flatMap((candidate) =>
    candidate.averageScoreDifferential === null
      ? []
      : Array.from({ length: candidate.completedRollouts }, () => candidate.averageScoreDifferential!),
  );
  const completedFinalScores = evaluated.flatMap((candidate) =>
    candidate.averageFinalScore === null
      ? []
      : Array.from({ length: candidate.completedRollouts }, () => candidate.averageFinalScore!),
  );
  const completedFinishingPositions = evaluated.flatMap((candidate) =>
    candidate.averageFinishingPosition === null
      ? []
      : Array.from({ length: candidate.completedRollouts }, () => candidate.averageFinishingPosition!),
  );
  const utilitySamples = evaluated.flatMap((candidate) =>
    Array.from({ length: config.rollouts }, () => candidate.averageEvaluatedUtility),
  );
  const average = (values: number[]) =>
    values.length ? values.reduce((total, value) => total + value, 0) / values.length : null;
  const averageScoreDifferential = average(completedDifferentials);
  const averageFinalScore = average(completedFinalScores);
  const averageFinishingPosition = average(completedFinishingPositions);
  const averageEvaluatedUtility = utilitySamples.reduce((total, value) => total + value, 0) / utilitySamples.length;
  const observedWinRate = completedRollouts
    ? (observedWins + observedDraws * 0.5) / completedRollouts
    : null;
  const candidateSelectionReason = protectedWin
    ? 'immediate Plan Ahead winning line protected'
    : [...choice.sources].sort().join(', ');
  const diagnostics: StrategicMonteCarloDecisionDiagnostics = {
    candidatesConsidered: evaluated.length,
    rolloutsPerCandidate: config.rollouts,
    completedRollouts,
    truncatedRollouts,
    observedWins,
    observedLosses,
    observedDraws,
    observedWinRate,
    averageScoreDifferential,
    averageFinalScore,
    averageFinishingPosition,
    averageEvaluatedUtility,
    selectedCandidateRank,
    candidateSelectionReason,
    candidateSources: selection.sourceCounts,
    planAheadCommandMatched: choice.key === selection.planAheadCommandKey,
  };
  return {
    command: choice.command,
    rationale: `${completedRollouts} completed/${truncatedRollouts} truncated rollouts across ${evaluated.length} candidates; observed win rate ${observedWinRate === null ? 'not rated' : `${(observedWinRate * 100).toFixed(1)}%`}, average score differential ${averageScoreDifferential === null ? 'not rated' : averageScoreDifferential.toFixed(2)}, average evaluated utility ${averageEvaluatedUtility.toFixed(3)}, selected candidate ${selectedCandidateRank} (${candidateSelectionReason}); Plan Ahead ${diagnostics.planAheadCommandMatched ? 'agreed' : 'differed'}`,
    strategicMonteCarloDiagnostics: diagnostics,
  };
}

export function chooseBotCommand(
  state: GameState,
  strategy: BotStrategy,
  strategicMonteCarlo?: StrategicMonteCarloConfigOverrides,
): BotChoice {
  const offered = legalCommands(state);
  if (offered.length === 0) throw new Error(`No legal command is available in phase ${state.phase}.`);
  const restore = strategy === 'strategicMonteCarlo' ? null : forcedRestore(state, offered);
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
