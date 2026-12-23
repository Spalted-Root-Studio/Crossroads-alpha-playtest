import {
  cardPoints,
  isStrategicMonteCarloDecisionDiagnostics,
  matchStandings,
  PLAYTEST_RULESET,
  seatForPlayer,
  type BotStrategy,
  type BoardMap,
  type Card,
  type EndReason,
  type GameState,
  type StrategicMonteCarloDecisionSource,
  type StrategicMonteCarloDecisionDiagnostics,
} from '../engine';

export const ESTIMATED_SECONDS_PER_TURN = 30;

export type GameReportStatus = 'completed' | 'commandCap' | 'turnCap' | 'stuck';
export type GameReportEndReason = EndReason | Exclude<GameReportStatus, 'completed'>;
export type WinBasis = 'highestScore' | 'mostCards' | 'sharedVictory' | 'none';

export interface ScoringImpactHeuristic {
  metric: 'creditedPointsPerActivation';
  numerator: number;
  denominator: number;
  value: number | null;
}

export interface ImpactSubscore {
  formula: string;
  scale: string;
  numerator: number;
  denominator: number;
  value: number | null;
}

export interface CharacterImpactSubscores {
  brutality: ImpactSubscore;
  interactivity: ImpactSubscore;
  mobility: ImpactSubscore;
  claimTendency: ImpactSubscore;
  observedEliminationTargetRate: ImpactSubscore;
  activationPreference: ImpactSubscore;
  claimConversion: ImpactSubscore;
  activity: ImpactSubscore;
  movementStepsPerActivation: ImpactSubscore;
}

export interface ImpactSubscoreData {
  activations: number;
  eligibleActivationAppearances: number;
  abilityUses: number;
  eliminationsCaused: number;
  eliminationsSuffered: number;
  movementEvents: number;
  appearances: number;
  appearancesWithDirectInteraction: number;
  eligibleClaimMovements: number;
  successfulClaims: number;
}

export interface ContestantGameReport {
  playerIndex: number;
  seatNumber: number;
  name: string;
  strategy: BotStrategy | null;
  score: number;
  cardsClaimed: number;
  completedTurns: number;
  estimatedTurnSeconds: number;
  winner: boolean;
}

export interface CharacterGameReport {
  characterId: string;
  characterName: string;
  appeared: true;
  appearanceSamples: 1;
  creditedPoints: number;
  activationCount: number;
  abilityUseCount: number;
  eliminationsCaused: number;
  eliminationsSuffered: number;
  restorationCount: number;
  revivalsEnacted: number;
  movementCount: number;
  cardStackInteractionCount: number;
  barrierInteractionCount: number;
  successfulAbilityCheckCount: number;
  failedAbilityCheckCount: number;
  interactionEventParticipationCount: number;
  interactionInvolved: boolean;
  claimOpportunityCount: number;
  successfulClaimCount: number;
  scoringImpactHeuristic: ScoringImpactHeuristic;
  impactSubscores: CharacterImpactSubscores;
}

export interface EliminationMatrixCell {
  attackerCharacterId: string;
  victimCharacterId: string;
  appearancePairSamples: number;
  eliminationCount: number;
  eliminationsPer100AppearancePairs: number | null;
}

export interface EliminationMatrixReport {
  tokenIds: string[];
  cells: EliminationMatrixCell[];
}

export interface GameEndingReport {
  status: GameReportStatus;
  reason: GameReportEndReason;
  completed: boolean;
  limitReached: number | null;
  winnerIndices: number[];
  winBasis: WinBasis;
  reasonDescription: string;
  outcomeDetail: string;
}

export interface GameActionCounts {
  skippedActions: number;
  shortRests: number;
  normalMovesForfeited: number;
  dashesTaken: number;
}

export interface StrategicMonteCarloReportDiagnostics {
  decisions: number;
  candidatesConsidered: number;
  completedRollouts: number;
  truncatedRollouts: number;
  completedWins: number;
  completedLosses: number;
  completedDraws: number;
  observedWinRate: number | null;
  averageScoreDifferential: number | null;
  averageFinalScore: number | null;
  averageFinishingPosition: number | null;
  averageEvaluatedUtility: number | null;
  selectedCandidateRanks: Array<{ value: number; count: number }>;
  planAheadAgreements: number;
  planAheadDisagreements: number;
  decisionSources: Record<StrategicMonteCarloDecisionSource | 'unclassified', number>;
  fallbackRate: number | null;
  candidateSources: StrategicMonteCarloDecisionDiagnostics['candidateSources'];
}

export interface GameReport {
  gameNumber: number;
  seed: number;
  map: BoardMap;
  engineVersion: string;
  rulebookCommit: string;
  playtestRuleset: typeof PLAYTEST_RULESET;
  commandCount: number;
  ending: GameEndingReport;
  actionCounts: GameActionCounts;
  strategicMonteCarlo: StrategicMonteCarloReportDiagnostics;
  contestants: ContestantGameReport[];
  characters: CharacterGameReport[];
  eliminationMatrix: EliminationMatrixReport;
}

export interface GameReportOptions {
  gameNumber: number;
  status: GameReportStatus;
  commandCount: number;
  limitReached?: number;
}

interface RollbackRange {
  fromLogIndex: number;
  throughLogIndex: number;
}

interface CharacterActivity {
  creditedPoints: number;
  activationCount: number;
  abilityUseCount: number;
  eliminationsCaused: number;
  eliminationsSuffered: number;
  restorationCount: number;
  revivalsEnacted: number;
  movementCount: number;
  cardStackInteractionCount: number;
  barrierInteractionCount: number;
  successfulAbilityCheckCount: number;
  failedAbilityCheckCount: number;
  interactionEventParticipationCount: number;
  interactionInvolved: boolean;
  claimOpportunityCount: number;
  successfulClaimCount: number;
}

interface ActivityMetrics {
  characters: Map<string, CharacterActivity>;
  eliminationMatrix: EliminationMatrixReport;
  actionCounts: GameActionCounts;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readCharacterId(value: unknown, context: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`Cannot build game report: ${context} is missing a character id.`);
  }
  return value;
}

function readCard(value: unknown, context: string): Card {
  if (!isRecord(value) || !Number.isInteger(value.rank) || typeof value.suit !== 'string') {
    throw new Error(`Cannot build game report: ${context} is missing a valid card.`);
  }
  const rank = value.rank as number;
  if (rank < 1 || rank > 13 || !['S', 'H', 'D', 'C'].includes(value.suit)) {
    throw new Error(`Cannot build game report: ${context} has an invalid card.`);
  }
  return { rank, suit: value.suit as Card['suit'] };
}

function rollbackRanges(state: GameState): RollbackRange[] {
  return state.log.flatMap((entry) => {
    if (entry.type !== 'rollback') return [];
    const data = entry.data;
    const fromLogIndex = data?.fromLogIndex;
    const throughLogIndex = data?.throughLogIndex;
    if (
      typeof fromLogIndex !== 'number' ||
      typeof throughLogIndex !== 'number' ||
      !Number.isInteger(fromLogIndex) ||
      !Number.isInteger(throughLogIndex) ||
      fromLogIndex < 0 ||
      fromLogIndex > throughLogIndex ||
      throughLogIndex > state.log.length
    ) {
      throw new Error('Cannot build game report: a rollback log entry has an invalid range.');
    }
    return [{ fromLogIndex, throughLogIndex }];
  });
}

function characterReferences(value: unknown): string[] {
  if (!isRecord(value)) return [];
  const ids = [
    ...(typeof value.characterId === 'string' ? [value.characterId] : []),
    ...(typeof value.copyCharacterId === 'string' ? [value.copyCharacterId] : []),
    ...characterReferences(value.copiedTarget),
  ];
  return [...new Set(ids)];
}

function activityMetrics(state: GameState): ActivityMetrics {
  const characters = new Map<string, CharacterActivity>(
    state.characterOrder.map((characterId) => [
      characterId,
      {
        creditedPoints: 0,
        activationCount: 0,
        abilityUseCount: 0,
        eliminationsCaused: 0,
        eliminationsSuffered: 0,
        restorationCount: 0,
        revivalsEnacted: 0,
        movementCount: 0,
        cardStackInteractionCount: 0,
        barrierInteractionCount: 0,
        successfulAbilityCheckCount: 0,
        failedAbilityCheckCount: 0,
        interactionEventParticipationCount: 0,
        interactionInvolved: false,
        claimOpportunityCount: 0,
        successfulClaimCount: 0,
      },
    ]),
  );
  if (characters.size !== state.characterOrder.length) {
    throw new Error('Cannot build game report: the shared character list contains duplicates.');
  }
  const eliminationCounts = new Map(
    state.characterOrder.map((attackerId) => [
      attackerId,
      new Map(state.characterOrder.map((victimId) => [victimId, 0])),
    ]),
  );
  const requireMetric = (characterId: string, context: string): CharacterActivity => {
    const metric = characters.get(characterId);
    if (!metric) {
      throw new Error(`Cannot build game report: ${context} references unselected character "${characterId}".`);
    }
    return metric;
  };
  const recordInteraction = (ids: string[]) => {
    for (const id of new Set(ids)) {
      const metric = requireMetric(id, 'interaction event');
      metric.interactionEventParticipationCount++;
      metric.interactionInvolved = true;
    }
  };

  const ranges = rollbackRanges(state);
  const wasRolledBack = (index: number) =>
    ranges.some(({ fromLogIndex, throughLogIndex }) => index >= fromLogIndex && index < throughLogIndex);
  const actionCounts: GameActionCounts = {
    skippedActions: 0,
    shortRests: 0,
    normalMovesForfeited: 0,
    dashesTaken: 0,
  };
  let activeActivation: { characterId: string; normalMoveTaken: boolean } | null = null;
  for (const [index, entry] of state.log.entries()) {
    if (entry.type === 'turnComplete') {
      if (!Number.isInteger(entry.player) || entry.player < 0 || entry.player >= state.players.length) {
        throw new Error('Cannot build game report: a completed-turn log entry has an invalid player.');
      }
      if (entry.data?.player !== entry.player) {
        throw new Error('Cannot build game report: a completed-turn log entry has inconsistent player attribution.');
      }
    }
    if (entry.type === 'activate' && !wasRolledBack(index)) {
      const characterId = readCharacterId(entry.data?.characterId, 'activation event');
      requireMetric(characterId, 'activation event').activationCount++;
      activeActivation = { characterId, normalMoveTaken: false };
    }
    if (entry.type === 'check') {
      const actorId = readCharacterId(entry.data?.characterId, 'Action check');
      const roll = entry.data?.roll;
      const total = entry.data?.total;
      const dc = entry.data?.dc;
      if (
        typeof roll !== 'number' ||
        !Number.isInteger(roll) ||
        roll < 1 ||
        roll > 20 ||
        typeof total !== 'number' ||
        !Number.isInteger(total) ||
        typeof dc !== 'number' ||
        !Number.isFinite(dc)
      ) {
        throw new Error('Cannot build game report: an ability-check event has invalid roll, total, or DC data.');
      }
      const checkName = entry.data?.checkName;
      if (checkName !== 'Action' && checkName !== 'Dash') {
        throw new Error('Cannot build game report: an ability-check event has an invalid check name.');
      }
      const checkMetric = requireMetric(actorId, 'ability-check event');
      if (checkName === 'Action') checkMetric.abilityUseCount++;
      else actionCounts.dashesTaken++;
      if (roll === 20 || (roll !== 1 && total >= dc)) checkMetric.successfulAbilityCheckCount++;
      else checkMetric.failedAbilityCheckCount++;
      const targets = characterReferences(entry.data?.target).filter((id) => id !== actorId);
      if (targets.length > 0) recordInteraction([actorId, ...targets]);
    }
    if (entry.type === 'move' && !wasRolledBack(index)) {
      const characterId = readCharacterId(entry.data?.characterId, 'movement event');
      const metric = requireMetric(characterId, 'movement event');
      if (typeof entry.data?.claimOpportunity !== 'boolean') {
        throw new Error('Cannot build game report: a movement event has no claim-opportunity attribution.');
      }
      const movementKind = entry.data?.movementKind;
      if (!['normal', 'dash', 'bonus', 'ability'].includes(String(movementKind))) {
        throw new Error('Cannot build game report: a movement event has an invalid movement kind.');
      }
      if (
        movementKind === 'normal' &&
        activeActivation?.characterId === characterId
      ) {
        activeActivation.normalMoveTaken = true;
      }
      metric.movementCount++;
      if (entry.data.claimOpportunity) metric.claimOpportunityCount++;
    }
    if (entry.type === 'noAction' && !wasRolledBack(index)) {
      const characterId = readCharacterId(entry.data?.characterId, 'skipped Action event');
      requireMetric(characterId, 'skipped Action event');
      actionCounts.skippedActions++;
    }
    if (entry.type === 'shortRest' && !wasRolledBack(index)) {
      const characterId = readCharacterId(entry.data?.characterId, 'Short Rest event');
      requireMetric(characterId, 'Short Rest event');
      actionCounts.shortRests++;
    }
    if (entry.type === 'activationEnd' && !wasRolledBack(index)) {
      const characterId = readCharacterId(entry.data?.characterId, 'activation end event');
      requireMetric(characterId, 'activation end event');
      if (activeActivation?.characterId !== characterId) {
        throw new Error(`Cannot build game report: activation end for "${characterId}" has no matching activation.`);
      }
      if (!activeActivation.normalMoveTaken) actionCounts.normalMovesForfeited++;
      activeActivation = null;
    }
    if (entry.type === 'restore' && !wasRolledBack(index)) {
      const characterId = readCharacterId(entry.data?.characterId, 'Restore event');
      requireMetric(characterId, 'Restore event').restorationCount++;
    }
    if (entry.type === 'return' && !wasRolledBack(index) && entry.data?.actorId !== undefined) {
      const actorId = readCharacterId(entry.data.actorId, 'Revive/Undeath return event actor');
      requireMetric(actorId, 'Revive/Undeath return event actor').revivalsEnacted++;
    }
    if (
      (entry.type === 'deceive' || entry.type === 'tradeReveal' || entry.type === 'destroy') &&
      !wasRolledBack(index)
    ) {
      const characterId = readCharacterId(entry.data?.characterId, 'card-stack interaction event');
      requireMetric(characterId, 'card-stack interaction event').cardStackInteractionCount++;
    }
    if (entry.type === 'reshape' && !wasRolledBack(index)) {
      const characterId = readCharacterId(entry.data?.characterId, 'barrier interaction event');
      requireMetric(characterId, 'barrier interaction event').barrierInteractionCount++;
    }
    if (entry.type === 'eliminate' && !wasRolledBack(index)) {
      const victimId = readCharacterId(entry.data?.characterId, 'elimination event');
      const attackerId = readCharacterId(entry.data?.attackerId, 'elimination event attacker');
      requireMetric(victimId, 'elimination event').eliminationsSuffered++;
      requireMetric(attackerId, 'elimination event attacker').eliminationsCaused++;
      const victimCounts = eliminationCounts.get(attackerId);
      if (!victimCounts?.has(victimId)) {
        throw new Error(`Cannot build game report: elimination references unselected token pair "${attackerId}" -> "${victimId}".`);
      }
      victimCounts.set(victimId, victimCounts.get(victimId)! + 1);
      recordInteraction([attackerId, victimId]);
    }
    if ((entry.type !== 'claim' && entry.type !== 'trade') || wasRolledBack(index)) continue;
    const characterId = readCharacterId(entry.data?.characterId, `${entry.type} event`);
    const metric = requireMetric(characterId, `${entry.type} event`);
    const card = readCard(entry.data?.[entry.type === 'claim' ? 'card' : 'kept'], `${entry.type} event`);
    metric.creditedPoints += cardPoints(card);
    metric.successfulClaimCount++;
  }

  const creditedPoints = [...characters.values()].reduce((total, metric) => total + metric.creditedPoints, 0);
  const playerPoints = state.players.reduce((total, player) => total + player.score, 0);
  if (creditedPoints !== playerPoints) {
    throw new Error(
      `Cannot build game report: character-attributed points (${creditedPoints}) do not match player scores (${playerPoints}).`,
    );
  }
  for (const metric of characters.values()) {
    if (metric.successfulClaimCount > metric.claimOpportunityCount) {
      throw new Error('Cannot build game report: scored claims exceed eligible claim-opportunity movements.');
    }
  }
  const tokenIds = [...state.characterOrder];
  const cells = tokenIds.flatMap((attackerCharacterId) =>
    tokenIds.map((victimCharacterId): EliminationMatrixCell => {
      const eliminationCount = eliminationCounts.get(attackerCharacterId)!.get(victimCharacterId)!;
      return {
        attackerCharacterId,
        victimCharacterId,
        appearancePairSamples: 1,
        eliminationCount,
        eliminationsPer100AppearancePairs: 100 * eliminationCount,
      };
    }),
  );
  return { characters, eliminationMatrix: { tokenIds, cells }, actionCounts };
}

export function buildImpactSubscores(activity: ImpactSubscoreData): CharacterImpactSubscores {
  const score = (
    formula: string,
    scale: string,
    numerator: number,
    denominator: number,
    multiplier = 100,
  ): ImpactSubscore => ({
    formula,
    scale,
    numerator,
    denominator,
    value: denominator === 0 ? null : (multiplier * numerator) / denominator,
  });
  return {
    brutality: score(
      '100 * eliminationsCaused / activations',
      'elimination events per 100 activations',
      activity.eliminationsCaused,
      activity.activations,
    ),
    interactivity: score(
      '100 * appearancesWithDirectInteraction / appearances',
      'percent of selected appearances with a direct interaction',
      activity.appearancesWithDirectInteraction,
      activity.appearances,
    ),
    mobility: score(
      '100 * movementEvents / appearances',
      'movement events per 100 selected appearances',
      activity.movementEvents,
      activity.appearances,
    ),
    claimTendency: score(
      '100 * successfulClaims / eligibleClaimMovements',
      'percent of eligible claim movements that scored a card',
      activity.successfulClaims,
      activity.eligibleClaimMovements,
    ),
    observedEliminationTargetRate: score(
      '100 * eliminationsSuffered / appearances',
      'elimination events suffered per 100 selected appearances',
      activity.eliminationsSuffered,
      activity.appearances,
    ),
    activationPreference: score(
      'activations / eligibleActivationAppearances',
      'activations per eligible selected appearance',
      activity.activations,
      activity.eligibleActivationAppearances,
      1,
    ),
    claimConversion: score(
      'successfulClaims / activations',
      'claims per activation',
      activity.successfulClaims,
      activity.activations,
      1,
    ),
    activity: score(
      'abilityUses / activations',
      'Action ability uses per activation',
      activity.abilityUses,
      activity.activations,
      1,
    ),
    movementStepsPerActivation: score(
      'movementEvents / activations',
      'completed movement events per activation',
      activity.movementEvents,
      activity.activations,
      1,
    ),
  };
}

function reasonDescription(reason: GameReportEndReason): string {
  switch (reason) {
    case 'noCards':
      return 'No cards remain in the stacks.';
    case 'noCharacters':
      return 'No characters remain in play.';
    case 'lastCharacter':
      return 'The full-round window ended with one character in play.';
    case 'deadlock':
      return 'A full round passed with no legal movement, Action or restoration.';
    case 'commandCap':
      return 'The simulation reached its per-game command limit.';
    case 'turnCap':
      return 'The simulation reached its per-game turn limit.';
    case 'stuck':
      return 'No legal engine command was available before a rule-defined result.';
  }
}

function buildEnding(state: GameState, options: GameReportOptions): GameEndingReport {
  const completed = options.status === 'completed';
  if (completed !== (state.result !== null)) {
    throw new Error('Cannot build game report: completion status does not match the engine result.');
  }
  const isCap = options.status === 'commandCap' || options.status === 'turnCap';
  if (isCap !== (options.limitReached !== undefined)) {
    throw new Error('Cannot build game report: capped games must include exactly one reached limit.');
  }
  if (
    options.limitReached !== undefined &&
    (!Number.isInteger(options.limitReached) || options.limitReached < 1)
  ) {
    throw new Error('Cannot build game report: the reached limit must be a positive integer.');
  }

  if (!state.result) {
    const reason = options.status as Exclude<GameReportStatus, 'completed'>;
    const limitText = options.limitReached === undefined ? '' : ` (${options.limitReached})`;
    const statusText = reason === 'commandCap' ? 'command cap' : reason === 'turnCap' ? 'turn cap' : 'stuck state';
    return {
      status: options.status,
      reason,
      completed: false,
      limitReached: options.limitReached ?? null,
      winnerIndices: [],
      winBasis: 'none',
      reasonDescription: reasonDescription(reason),
      outcomeDetail: `Stopped at ${statusText}${limitText}; no winner was recorded.`,
    };
  }

  const standings = matchStandings(state.config, state.players);
  const highestScore = Math.max(...standings.map((standing) => standing.score));
  const scoreLeaders = standings.filter((standing) => standing.score === highestScore);
  const mostCards = Math.max(...scoreLeaders.map((standing) => standing.cards));
  const cardLeaders = scoreLeaders.filter((standing) => standing.cards === mostCards);
  const expectedWinners = cardLeaders.flatMap((standing) => standing.playerIndices).sort((a, b) => a - b);
  const actualWinners = [...state.result.winners].sort((a, b) => a - b);
  if (
    expectedWinners.length !== actualWinners.length ||
    expectedWinners.some((index, i) => index !== actualWinners[i])
  ) {
    throw new Error('Cannot build game report: winner details do not match the engine result.');
  }

  let winBasis: WinBasis;
  let outcomeDetail: string;
  if (scoreLeaders.length === 1) {
    winBasis = 'highestScore';
    const winner = scoreLeaders[0]!;
    const members = winner.playerIndices.map((index) => state.players[index]!.name).join(' & ');
    const name = state.config.matchMode === 'teams' ? `${winner.label} (${members})` : winner.label;
    outcomeDetail = `${name} wins outright with ${winner.score} points.`;
  } else if (cardLeaders.length === 1) {
    winBasis = 'mostCards';
    const winner = cardLeaders[0]!;
    const members = winner.playerIndices.map((index) => state.players[index]!.name).join(' & ');
    const name = state.config.matchMode === 'teams' ? `${winner.label} (${members})` : winner.label;
    outcomeDetail = `${name} wins the most-cards tie-break with ${winner.cards} cards after tying at ${winner.score} points.`;
  } else {
    winBasis = 'sharedVictory';
    const names = cardLeaders
      .map((group) => {
        if (state.config.matchMode !== 'teams') return group.label;
        const members = group.playerIndices.map((index) => state.players[index]!.name).join(' & ');
        return `${group.label} (${members})`;
      })
      .join(' and ');
    outcomeDetail = `Shared victory: ${names} tie on score (${scoreLeaders[0]!.score}) and cards (${mostCards}).`;
  }

  return {
    status: options.status,
    reason: state.result.reason,
    completed: true,
    limitReached: null,
    winnerIndices: [...state.result.winners],
    winBasis,
    reasonDescription: reasonDescription(state.result.reason),
    outcomeDetail,
  };
}

function strategicMonteCarloDiagnostics(state: GameState): StrategicMonteCarloReportDiagnostics {
  const decisions: StrategicMonteCarloDecisionDiagnostics[] = [];
  for (const entry of state.log) {
    if (entry.type !== 'botDecision' || entry.data?.strategy !== 'strategicMonteCarlo') continue;
    const raw = entry.data.strategicMonteCarloDiagnostics;
    if (raw === undefined) continue;
    if (!isStrategicMonteCarloDecisionDiagnostics(raw)) {
      throw new Error('Cannot build game report: a Strategic Monte Carlo decision has invalid diagnostics.');
    }
    decisions.push(raw);
  }

  const sum = (select: (decision: StrategicMonteCarloDecisionDiagnostics) => number) =>
    decisions.reduce((total, decision) => total + select(decision), 0);
  const average = (
    select: (decision: StrategicMonteCarloDecisionDiagnostics) => number | null,
    weight: (decision: StrategicMonteCarloDecisionDiagnostics) => number,
  ): number | null => {
    let total = 0;
    let sampleCount = 0;
    for (const decision of decisions) {
      const value = select(decision);
      const weightValue = weight(decision);
      if (value === null || weightValue === 0) continue;
      total += value * weightValue;
      sampleCount += weightValue;
    }
    return sampleCount === 0 ? null : total / sampleCount;
  };
  const rankCounts = new Map<number, number>();
  for (const decision of decisions) {
    rankCounts.set(
      decision.selectedCandidateRank,
      (rankCounts.get(decision.selectedCandidateRank) ?? 0) + 1,
    );
  }
  const observedWins = sum(({ observedWins: count }) => count);
  const observedLosses = sum(({ observedLosses: count }) => count);
  const observedDraws = sum(({ observedDraws: count }) => count);
  const observedCount = observedWins + observedLosses + observedDraws;
  const decisionSources: StrategicMonteCarloReportDiagnostics['decisionSources'] = {
    monteCarlo: 0,
    tacticalSearch: 0,
    forcedAction: 0,
    fallback: 0,
    seededSetup: 0,
    unclassified: 0,
  };
  for (const decision of decisions) {
    decisionSources[decision.decisionSource ?? 'unclassified']++;
  }
  const monteCarloOrFallback = decisionSources.monteCarlo + decisionSources.fallback;
  return {
    decisions: decisions.length,
    candidatesConsidered: sum(({ candidatesConsidered }) => candidatesConsidered),
    completedRollouts: sum(({ completedRollouts }) => completedRollouts),
    truncatedRollouts: sum(({ truncatedRollouts }) => truncatedRollouts),
    completedWins: observedWins,
    completedLosses: observedLosses,
    completedDraws: observedDraws,
    observedWinRate: observedCount === 0 ? null : (observedWins + observedDraws * 0.5) / observedCount,
    averageScoreDifferential: average(
      ({ averageScoreDifferential }) => averageScoreDifferential,
      ({ completedRollouts }) => completedRollouts,
    ),
    averageFinalScore: average(
      ({ averageFinalScore }) => averageFinalScore,
      ({ completedRollouts }) => completedRollouts,
    ),
    averageFinishingPosition: average(
      ({ averageFinishingPosition }) => averageFinishingPosition,
      ({ completedRollouts }) => completedRollouts,
    ),
    averageEvaluatedUtility: average(
      ({ averageEvaluatedUtility }) => averageEvaluatedUtility,
      ({ completedRollouts, truncatedRollouts }) => completedRollouts + truncatedRollouts,
    ),
    selectedCandidateRanks: [...rankCounts.entries()]
      .sort(([left], [right]) => left - right)
      .map(([value, count]) => ({ value, count })),
    planAheadAgreements: decisions.filter(
      ({ decisionSource, planAheadCommandMatched }) =>
        (decisionSource === undefined || decisionSource === 'monteCarlo') && planAheadCommandMatched,
    ).length,
    planAheadDisagreements: decisions.filter(
      ({ decisionSource, planAheadCommandMatched }) =>
        (decisionSource === undefined || decisionSource === 'monteCarlo') && !planAheadCommandMatched,
    ).length,
    decisionSources,
    fallbackRate:
      monteCarloOrFallback === 0
        ? null
        : decisionSources.fallback / monteCarloOrFallback,
    candidateSources: {
      tactical: sum(({ candidateSources }) => candidateSources.tactical),
      immediateScore: sum(({ candidateSources }) => candidateSources.immediateScore),
      defensive: sum(({ candidateSources }) => candidateSources.defensive),
      positional: sum(({ candidateSources }) => candidateSources.positional),
      strategicallyDistinct: sum(({ candidateSources }) => candidateSources.strategicallyDistinct),
    },
  };
}

export function buildGameReport(state: GameState, options: GameReportOptions): GameReport {
  if (
    !Number.isInteger(options.gameNumber) ||
    options.gameNumber < 1 ||
    !Number.isInteger(options.commandCount) ||
    options.commandCount < 0
  ) {
    throw new Error('Cannot build game report: game number and command count must be valid non-negative integers.');
  }

  const activity = activityMetrics(state);
  const completedTurns = Array.from({ length: state.players.length }, () => 0);
  for (const entry of state.log) {
    if (entry.type === 'turnComplete') completedTurns[entry.player]!++;
  }
  const ending = buildEnding(state, options);
  const characterNames = new Map(state.config.characters.map((character) => [character.id, character.name]));
  const contestants = state.players.map((player, playerIndex) => {
    const seat = seatForPlayer(state.config, playerIndex);
    return {
      playerIndex,
      seatNumber: playerIndex + 1,
      name: player.name,
      strategy: seat.controller === 'bot' ? seat.strategy : null,
      score: player.score,
      cardsClaimed: player.claimed.length,
      completedTurns: completedTurns[playerIndex]!,
      estimatedTurnSeconds: completedTurns[playerIndex]! * ESTIMATED_SECONDS_PER_TURN,
      winner: ending.winnerIndices.includes(playerIndex),
    };
  });
  const characters = state.characterOrder.map((characterId): CharacterGameReport => {
    const metric = activity.characters.get(characterId);
    const characterName = characterNames.get(characterId);
    if (!metric || !characterName) {
      throw new Error(`Cannot build game report: character "${characterId}" has no matching definition.`);
    }
    return {
      characterId,
      characterName,
      appeared: true,
      appearanceSamples: 1,
      creditedPoints: metric.creditedPoints,
      activationCount: metric.activationCount,
      abilityUseCount: metric.abilityUseCount,
      eliminationsCaused: metric.eliminationsCaused,
      eliminationsSuffered: metric.eliminationsSuffered,
      restorationCount: metric.restorationCount,
      revivalsEnacted: metric.revivalsEnacted,
      movementCount: metric.movementCount,
      cardStackInteractionCount: metric.cardStackInteractionCount,
      barrierInteractionCount: metric.barrierInteractionCount,
      successfulAbilityCheckCount: metric.successfulAbilityCheckCount,
      failedAbilityCheckCount: metric.failedAbilityCheckCount,
      interactionEventParticipationCount: metric.interactionEventParticipationCount,
      interactionInvolved: metric.interactionInvolved,
      claimOpportunityCount: metric.claimOpportunityCount,
      successfulClaimCount: metric.successfulClaimCount,
      scoringImpactHeuristic: {
        metric: 'creditedPointsPerActivation',
        numerator: metric.creditedPoints,
        denominator: metric.activationCount,
        value: metric.activationCount === 0 ? null : metric.creditedPoints / metric.activationCount,
      },
      impactSubscores: buildImpactSubscores({
        activations: metric.activationCount,
        eligibleActivationAppearances: 1,
        abilityUses: metric.abilityUseCount,
        eliminationsCaused: metric.eliminationsCaused,
        eliminationsSuffered: metric.eliminationsSuffered,
        movementEvents: metric.movementCount,
        appearances: 1,
        appearancesWithDirectInteraction: Number(metric.interactionInvolved),
        eligibleClaimMovements: metric.claimOpportunityCount,
        successfulClaims: metric.successfulClaimCount,
      }),
    };
  });

  return {
    gameNumber: options.gameNumber,
    seed: state.config.seed,
    map: state.config.map ?? 'standard',
    engineVersion: state.engineVersion,
    rulebookCommit: state.rulebook.commit,
    playtestRuleset: state.playtestRuleset,
    commandCount: options.commandCount,
    ending,
    actionCounts: activity.actionCounts,
    strategicMonteCarlo: strategicMonteCarloDiagnostics(state),
    contestants,
    characters,
    eliminationMatrix: activity.eliminationMatrix,
  };
}
