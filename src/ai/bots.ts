import {
  apply,
  cardPoints,
  canMoveOrAct,
  decisionPlayerIndex,
  legalCommands,
  normalMoveDestinations,
  randInt,
  rollD20,
  type BotStrategy,
  type Command,
  type GameState,
} from '../engine';

export interface BotChoice {
  command: Command;
  rationale: string;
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

export function chooseBotCommand(state: GameState, strategy: BotStrategy): BotChoice {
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
