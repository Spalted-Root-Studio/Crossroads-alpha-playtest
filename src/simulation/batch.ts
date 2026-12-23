import {
  ALL_CHARACTERS,
  BOT_STRATEGIES,
  CORE_CHARACTERS,
  ENGINE_VERSION,
  PLAYTEST_RULESET,
  RULEBOOK,
  STARTER_CHARACTERS,
  applyBotDecision,
  createGame,
  decisionPlayerIndex,
  legalCommands,
  seatForPlayer,
  shuffle,
  type BotStrategy,
  type GameConfig,
} from '../engine';
import {
  chooseBotCommand,
  resolveStrategicMonteCarloConfig,
  type StrategicMonteCarloDecisionProfile,
  type StrategicMonteCarloProfileSink,
  type StrategicMonteCarloConfigOverrides,
} from '../ai/bots';
import {
  ESTIMATED_SECONDS_PER_TURN,
  buildImpactSubscores,
  buildGameReport,
  type GameActionCounts,
  type GameReport,
  type GameReportEndReason,
  type GameReportStatus,
  type CharacterImpactSubscores,
  type EliminationMatrixReport,
  type StrategicMonteCarloReportDiagnostics,
  type ImpactSubscore,
  type ImpactSubscoreData,
  type ScoringImpactHeuristic,
} from './report';

export interface SimulationOptions {
  games: number;
  /** Number of games at the end of the batch that use the fixed Starter map. */
  starterGames?: number;
  players: number;
  seedStart: number;
  strategies: BotStrategy[];
  characterPool: 'coreOnly' | 'mixed';
  characterCount: number;
  /** Force Warrior into or out of each seeded roster instead of using the unrestricted random draft. */
  warriorRoster?: 'with' | 'without';
  stackSize: number;
  commandLimit: number;
  turnLimit: number;
  /** Omit to use the engine's seeded setup d20 roll. */
  barrierCount?: number;
  strategicMonteCarlo?: StrategicMonteCarloConfigOverrides;
}

export interface SimulationConfigReport extends Omit<SimulationOptions, 'barrierCount'> {
  barrierCount: number | null;
}

export interface HistogramBin {
  value: number;
  count: number;
}

export interface MetricHistogram {
  sampleCount: number;
  bins: HistogramBin[];
}

export interface CharacterTypeSummary {
  characterId: string;
  characterName: string;
  appearanceSamples: number;
  eligibleActivationAppearances: number;
  totalCreditedPoints: number;
  totalActivations: number;
  totalAbilityUses: number;
  totalEliminationsCaused: number;
  totalEliminationsSuffered: number;
  totalRestorations: number;
  totalRevivalsEnacted: number;
  totalMovementEvents: number;
  totalCardStackInteractions: number;
  totalBarrierInteractions: number;
  totalSuccessfulAbilityChecks: number;
  totalFailedAbilityChecks: number;
  totalInteractionEventParticipations: number;
  appearancesWithDirectInteraction: number;
  totalClaimOpportunityMovements: number;
  totalSuccessfulClaims: number;
  pointHistogram: MetricHistogram;
  activationHistogram: MetricHistogram;
  eliminationsCausedHistogram: MetricHistogram;
  eliminationsSufferedHistogram: MetricHistogram;
  restorationHistogram: MetricHistogram;
  revivalEnactedHistogram: MetricHistogram;
  movementHistogram: MetricHistogram;
  cardStackInteractionHistogram: MetricHistogram;
  barrierInteractionHistogram: MetricHistogram;
  successfulAbilityCheckHistogram: MetricHistogram;
  failedAbilityCheckHistogram: MetricHistogram;
  abilityUseHistogram: MetricHistogram;
  interactionEventParticipationHistogram: MetricHistogram;
  claimOpportunityHistogram: MetricHistogram;
  successfulClaimHistogram: MetricHistogram;
  scoringImpactHeuristic: ScoringImpactHeuristic;
  impactSubscores: ReturnType<typeof buildImpactSubscores>;
}

export interface ContestantSummary {
  playerIndex: number;
  seatNumber: number;
  name: string;
  strategy: BotStrategy;
  gameSamples: number;
  wins: number;
  sharedVictories: number;
  totalScore: number;
  averageScore: number;
  totalCardsClaimed: number;
  totalCompletedTurns: number;
  averageCompletedTurns: number;
  totalEstimatedTurnSeconds: number;
  averageEstimatedTurnSeconds: number;
}

export interface SimulationSummary {
  gameSamples: number;
  completedGames: number;
  unfinishedGames: number;
  endReasonCounts: Record<GameReportEndReason, number>;
  gameActionCounts: GameActionCountSummary;
  strategicMonteCarlo: StrategicMonteCarloReportDiagnostics;
  contestants: ContestantSummary[];
  characterTypes: CharacterTypeSummary[];
  eliminationMatrix: EliminationMatrixReport;
}

export interface PerGameCountSummary {
  total: number;
  perGame: MetricHistogram;
}

export interface GameActionCountSummary {
  skippedActions: PerGameCountSummary;
  shortRests: PerGameCountSummary;
  normalMovesForfeited: PerGameCountSummary;
  dashesTaken: PerGameCountSummary;
}

export interface SimulationBatchReport {
  format: 'crossroads-offline-simulation';
  schemaVersion: 7;
  engineVersion: string;
  rulebookCommit: string;
  playtestRuleset: typeof PLAYTEST_RULESET;
  turnTimeEstimate: {
    basis: 'completedTurnsTimesSecondsPerTurn';
    secondsPerTurn: typeof ESTIMATED_SECONDS_PER_TURN;
    measured: false;
  };
  config: SimulationConfigReport;
  seedRange: { from: number; to: number };
  games: GameReport[];
  summary: SimulationSummary;
}

export interface SimulationBatchProgress {
  gamesCompleted: number;
  gamesTotal: number;
}

export interface SimulationGameProgress {
  gameNumber: number;
  gamesTotal: number;
  seed: number;
}

export interface SimulationBatchCallbacks {
  onGameStart?: (progress: SimulationGameProgress) => void;
  onGameComplete?: (game: GameReport) => void;
}

export interface SimulationBatchHooks {
  shouldCancel: () => boolean;
  onProgress: (progress: SimulationBatchProgress) => void;
}

const END_REASONS: GameReportEndReason[] = [
  'noCards',
  'noCharacters',
  'lastCharacter',
  'deadlock',
  'commandCap',
  'turnCap',
  'stuck',
];

function assertIntegerRange(value: number, minimum: number, maximum: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${label} must be an integer from ${minimum} to ${maximum}.`);
  }
}

export function validateSimulationOptions(options: SimulationOptions): SimulationOptions {
  assertIntegerRange(options.games, 1, 100_000, 'Games');
  if (options.starterGames !== undefined) {
    assertIntegerRange(options.starterGames, 0, options.games, 'Starter games');
  }
  assertIntegerRange(options.players, 2, 6, 'Players');
  if (!Number.isSafeInteger(options.seedStart) || !Number.isSafeInteger(options.seedStart + options.games - 1)) {
    throw new Error('Seed start and final seed must be safe integers.');
  }
  if (options.strategies.length !== options.players) {
    throw new Error('Provide exactly one bot strategy for each contestant.');
  }
  if (options.strategies.some((strategy) => !BOT_STRATEGIES.includes(strategy))) {
    throw new Error(`Strategies must be ${BOT_STRATEGIES.join(', ')}.`);
  }
  const maximumCharacters = options.characterPool === 'coreOnly' ? CORE_CHARACTERS.length : ALL_CHARACTERS.length;
  if (options.characterPool !== 'coreOnly' && options.characterPool !== 'mixed') {
    throw new Error('Character pool must be coreOnly or mixed.');
  }
  assertIntegerRange(options.characterCount, 6, maximumCharacters, `Characters in the ${options.characterPool} pool`);
  if (options.warriorRoster !== undefined && options.warriorRoster !== 'with' && options.warriorRoster !== 'without') {
    throw new Error('Warrior roster must be with or without.');
  }
  if (options.warriorRoster !== undefined) {
    const pool = options.characterPool === 'coreOnly' ? CORE_CHARACTERS : ALL_CHARACTERS;
    const hasWarrior = pool.some((character) => character.id === 'warrior');
    const availableCount = pool.length - Number(options.warriorRoster === 'without' && hasWarrior);
    if (options.warriorRoster === 'with' && !hasWarrior) {
      throw new Error(`The ${options.characterPool} pool does not include Warrior.`);
    }
    if (options.characterCount > availableCount) {
      throw new Error(`The ${options.characterPool} pool cannot provide ${options.characterCount} characters with Warrior ${options.warriorRoster}.`);
    }
  }
  assertIntegerRange(options.stackSize, 3, 15, 'Stack size');
  assertIntegerRange(options.commandLimit, 1, 1_000_000, 'Command limit');
  assertIntegerRange(options.turnLimit, 1, 100_000, 'Turn limit');
  if (options.barrierCount !== undefined) assertIntegerRange(options.barrierCount, 0, 20, 'Barrier count');
  return {
    ...options,
    strategies: [...options.strategies],
    ...(options.strategicMonteCarlo === undefined && !options.strategies.includes('strategicMonteCarlo')
      ? {}
      : { strategicMonteCarlo: resolveStrategicMonteCarloConfig(options.strategicMonteCarlo) }),
  };
}

function createConfig(options: SimulationOptions, seed: number, gameNumber: number): GameConfig {
  const characters = options.characterPool === 'coreOnly' ? [...CORE_CHARACTERS] : [...ALL_CHARACTERS];
  const players = Array.from({ length: options.players }, (_, index) => `Player ${index + 1}`);
  const seats = options.strategies.map((strategy) => ({ controller: 'bot' as const, strategy }));
  const starterGames = options.starterGames ?? 0;
  if (gameNumber > options.games - starterGames) {
    return {
      players,
      seats,
      map: 'starter',
      characters: [...STARTER_CHARACTERS],
      stackSize: options.stackSize,
      seed,
      ...(options.barrierCount === undefined ? {} : { barrierCount: options.barrierCount }),
    };
  }
  if (options.warriorRoster !== undefined) {
    const warrior = characters.find((character) => character.id === 'warrior');
    if (!warrior) throw new Error(`The ${options.characterPool} pool does not include Warrior.`);
    const nonWarriors = characters.filter((character) => character.id !== 'warrior');
    const rosterSeed = (seed ^ 0x9e3779b9) >>> 0;
    const [shuffledNonWarriors] = shuffle(nonWarriors, rosterSeed);
    const nonWarriorCount = options.characterCount - Number(options.warriorRoster === 'with');
    const roster = shuffledNonWarriors.slice(0, nonWarriorCount);
    if (options.warriorRoster === 'with') roster.push(warrior);
    return {
      players,
      seats,
      characters: roster,
      stackSize: options.stackSize,
      seed,
      characterPlacement: 'auto',
      ...(options.barrierCount === undefined ? {} : { barrierCount: options.barrierCount }),
    };
  }
  return {
    players,
    seats,
    characters,
    characterSelection: {
      mode: 'randomDraft',
      pool: options.characterPool,
      count: options.characterCount,
    },
    stackSize: options.stackSize,
    seed,
    characterPlacement: 'auto',
    ...(options.barrierCount === undefined ? {} : { barrierCount: options.barrierCount }),
  };
}

function runGame(
  config: GameConfig,
  options: SimulationOptions,
  gameNumber: number,
  profileSink?: StrategicMonteCarloProfileSink,
): GameReport {
  let state = createGame(config);
  let commandCount = 0;
  let status: GameReportStatus = 'completed';
  let limitReached: number | undefined;

  while (!state.result) {
    if (commandCount >= options.commandLimit) {
      status = 'commandCap';
      limitReached = options.commandLimit;
      break;
    }
    if (state.turn > options.turnLimit) {
      status = 'turnCap';
      limitReached = options.turnLimit;
      break;
    }

    const commands = legalCommands(state);
    if (commands.length === 0) {
      status = 'stuck';
      break;
    }
    const player = decisionPlayerIndex(state);
    const seat = seatForPlayer(config, player);
    if (seat.controller !== 'bot') {
      throw new Error(`Simulation seat ${player + 1} is not controlled by a bot.`);
    }
    const choice = chooseBotCommand(state, seat.strategy, options.strategicMonteCarlo, profileSink);
    const result = applyBotDecision(state, {
      type: 'botDecision',
      strategy: seat.strategy,
      rationale: choice.rationale,
      command: choice.command,
      ...(choice.strategicMonteCarloDiagnostics
        ? { strategicMonteCarloDiagnostics: choice.strategicMonteCarloDiagnostics }
        : {}),
    });
    state = result.state;
    commandCount++;
  }

  if (state.result) {
    status = 'completed';
    limitReached = undefined;
  }
  return buildGameReport(state, {
    gameNumber,
    status,
    commandCount,
    ...(limitReached === undefined ? {} : { limitReached }),
  });
}

function histogram(samples: number[]): MetricHistogram {
  const counts = new Map<number, number>();
  for (const sample of samples) counts.set(sample, (counts.get(sample) ?? 0) + 1);
  return {
    sampleCount: samples.length,
    bins: [...counts.entries()]
      .sort(([left], [right]) => left - right)
      .map(([value, count]) => ({ value, count })),
  };
}

export function buildSimulationSummary(games: GameReport[], options: SimulationOptions): SimulationSummary {
  const endReasonCounts = Object.fromEntries(END_REASONS.map((reason) => [reason, 0])) as Record<
    GameReportEndReason,
    number
  >;
  for (const game of games) endReasonCounts[game.ending.reason]++;
  const actionCountSummary = (key: keyof GameActionCounts): PerGameCountSummary => {
    const counts = games.map((game) => game.actionCounts[key]);
    return {
      total: counts.reduce((total, count) => total + count, 0),
      perGame: histogram(counts),
    };
  };
  const gameActionCounts: GameActionCountSummary = {
    skippedActions: actionCountSummary('skippedActions'),
    shortRests: actionCountSummary('shortRests'),
    normalMovesForfeited: actionCountSummary('normalMovesForfeited'),
    dashesTaken: actionCountSummary('dashesTaken'),
  };
  const monteCarloReports = games.map(({ strategicMonteCarlo }) => strategicMonteCarlo);
  const monteCarloSum = (select: (report: StrategicMonteCarloReportDiagnostics) => number) =>
    monteCarloReports.reduce((total, report) => total + select(report), 0);
  const monteCarloAverage = (
    select: (report: StrategicMonteCarloReportDiagnostics) => number | null,
    weight: (report: StrategicMonteCarloReportDiagnostics) => number,
  ): number | null => {
    let total = 0;
    let samples = 0;
    for (const report of monteCarloReports) {
      const value = select(report);
      const count = weight(report);
      if (value === null || count === 0) continue;
      total += value * count;
      samples += count;
    }
    return samples === 0 ? null : total / samples;
  };
  const rankCounts = new Map<number, number>();
  for (const report of monteCarloReports) {
    for (const { value, count } of report.selectedCandidateRanks) {
      rankCounts.set(value, (rankCounts.get(value) ?? 0) + count);
    }
  }
  const completedRollouts = monteCarloSum(({ completedRollouts: count }) => count);
  const truncatedRollouts = monteCarloSum(({ truncatedRollouts: count }) => count);
  const completedWins = monteCarloSum(({ completedWins: count }) => count);
  const completedLosses = monteCarloSum(({ completedLosses: count }) => count);
  const completedDraws = monteCarloSum(({ completedDraws: count }) => count);
  const observedRollouts = completedWins + completedLosses + completedDraws;
  const decisionSources: StrategicMonteCarloReportDiagnostics['decisionSources'] = {
    monteCarlo: monteCarloSum(({ decisionSources }) => decisionSources.monteCarlo),
    tacticalSearch: monteCarloSum(({ decisionSources }) => decisionSources.tacticalSearch),
    forcedAction: monteCarloSum(({ decisionSources }) => decisionSources.forcedAction),
    fallback: monteCarloSum(({ decisionSources }) => decisionSources.fallback),
    seededSetup: monteCarloSum(({ decisionSources }) => decisionSources.seededSetup),
    unclassified: monteCarloSum(({ decisionSources }) => decisionSources.unclassified),
  };
  const monteCarloOrFallback = decisionSources.monteCarlo + decisionSources.fallback;
  const strategicMonteCarlo: StrategicMonteCarloReportDiagnostics = {
    decisions: monteCarloSum(({ decisions }) => decisions),
    candidatesConsidered: monteCarloSum(({ candidatesConsidered }) => candidatesConsidered),
    completedRollouts,
    truncatedRollouts,
    completedWins,
    completedLosses,
    completedDraws,
    observedWinRate: observedRollouts === 0 ? null : (completedWins + completedDraws * 0.5) / observedRollouts,
    averageScoreDifferential: monteCarloAverage(
      ({ averageScoreDifferential }) => averageScoreDifferential,
      ({ completedRollouts: count }) => count,
    ),
    averageFinalScore: monteCarloAverage(
      ({ averageFinalScore }) => averageFinalScore,
      ({ completedRollouts: count }) => count,
    ),
    averageFinishingPosition: monteCarloAverage(
      ({ averageFinishingPosition }) => averageFinishingPosition,
      ({ completedRollouts: count }) => count,
    ),
    averageEvaluatedUtility: monteCarloAverage(
      ({ averageEvaluatedUtility }) => averageEvaluatedUtility,
      ({ completedRollouts: complete, truncatedRollouts: truncated }) => complete + truncated,
    ),
    selectedCandidateRanks: [...rankCounts.entries()]
      .sort(([left], [right]) => left - right)
      .map(([value, count]) => ({ value, count })),
    planAheadAgreements: monteCarloSum(({ planAheadAgreements }) => planAheadAgreements),
    planAheadDisagreements: monteCarloSum(({ planAheadDisagreements }) => planAheadDisagreements),
    decisionSources,
    fallbackRate:
      monteCarloOrFallback === 0
        ? null
        : decisionSources.fallback / monteCarloOrFallback,
    candidateSources: {
      tactical: monteCarloSum(({ candidateSources }) => candidateSources.tactical),
      immediateScore: monteCarloSum(({ candidateSources }) => candidateSources.immediateScore),
      defensive: monteCarloSum(({ candidateSources }) => candidateSources.defensive),
      positional: monteCarloSum(({ candidateSources }) => candidateSources.positional),
      strategicallyDistinct: monteCarloSum(({ candidateSources }) => candidateSources.strategicallyDistinct),
    },
  };

  const contestants = options.strategies.map((strategy, playerIndex): ContestantSummary => {
    const rows = games.map((game) => game.contestants[playerIndex]!);
    const totalScore = rows.reduce((total, player) => total + player.score, 0);
    const totalCardsClaimed = rows.reduce((total, player) => total + player.cardsClaimed, 0);
    const totalCompletedTurns = rows.reduce((total, player) => total + player.completedTurns, 0);
    const totalEstimatedTurnSeconds = rows.reduce((total, player) => total + player.estimatedTurnSeconds, 0);
    return {
      playerIndex,
      seatNumber: playerIndex + 1,
      name: rows[0]?.name ?? `Player ${playerIndex + 1}`,
      strategy,
      gameSamples: rows.length,
      wins: rows.filter((player) => player.winner).length,
      sharedVictories: rows.filter(
        (player, gameIndex) => player.winner && games[gameIndex]!.ending.winBasis === 'sharedVictory',
      ).length,
      totalScore,
      averageScore: rows.length === 0 ? 0 : totalScore / rows.length,
      totalCardsClaimed,
      totalCompletedTurns,
      averageCompletedTurns: rows.length === 0 ? 0 : totalCompletedTurns / rows.length,
      totalEstimatedTurnSeconds,
      averageEstimatedTurnSeconds: rows.length === 0 ? 0 : totalEstimatedTurnSeconds / rows.length,
    };
  });

  const characterPool = options.characterPool === 'coreOnly' ? CORE_CHARACTERS : ALL_CHARACTERS;
  const characters = new Map<
    string,
    {
      name: string;
      points: number[];
      activations: number[];
      eliminationsCaused: number[];
      eliminationsSuffered: number[];
      restorations: number[];
      revivalsEnacted: number[];
      movements: number[];
      cardStackInteractions: number[];
      barrierInteractions: number[];
      successfulAbilityChecks: number[];
      failedAbilityChecks: number[];
      abilityUses: number[];
      interactionParticipations: number[];
      interactionAppearances: number[];
      claimOpportunities: number[];
      successfulClaims: number[];
    }
  >(
    characterPool.map((character) => [
      character.id,
      {
        name: character.name,
        points: [],
        activations: [],
        eliminationsCaused: [],
        eliminationsSuffered: [],
        restorations: [],
        revivalsEnacted: [],
        movements: [],
        cardStackInteractions: [],
        barrierInteractions: [],
        successfulAbilityChecks: [],
        failedAbilityChecks: [],
        abilityUses: [],
        interactionParticipations: [],
        interactionAppearances: [],
        claimOpportunities: [],
        successfulClaims: [],
      },
    ]),
  );
  for (const game of games) {
    for (const character of game.characters) {
      const current = characters.get(character.characterId);
      if (!current) {
        throw new Error(`Character "${character.characterId}" is outside the configured simulation pool.`);
      }
      if (current.name !== character.characterName) {
        throw new Error(`Character "${character.characterId}" has inconsistent names across simulation games.`);
      }
      current.points.push(character.creditedPoints);
      current.activations.push(character.activationCount);
      current.eliminationsCaused.push(character.eliminationsCaused);
      current.eliminationsSuffered.push(character.eliminationsSuffered);
      current.restorations.push(character.restorationCount);
      current.revivalsEnacted.push(character.revivalsEnacted);
      current.movements.push(character.movementCount);
      current.cardStackInteractions.push(character.cardStackInteractionCount);
      current.barrierInteractions.push(character.barrierInteractionCount);
      current.successfulAbilityChecks.push(character.successfulAbilityCheckCount);
      current.failedAbilityChecks.push(character.failedAbilityCheckCount);
      current.abilityUses.push(character.abilityUseCount);
      current.interactionParticipations.push(character.interactionEventParticipationCount);
      current.interactionAppearances.push(Number(character.interactionInvolved));
      current.claimOpportunities.push(character.claimOpportunityCount);
      current.successfulClaims.push(character.successfulClaimCount);
    }
  }

  const characterTypes = [...characters.entries()]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([characterId, values]): CharacterTypeSummary => {
      const totalCreditedPoints = values.points.reduce((total, value) => total + value, 0);
      const totalActivations = values.activations.reduce((total, value) => total + value, 0);
      const totalAbilityUses = values.abilityUses.reduce((total, value) => total + value, 0);
      const totalEliminationsCaused = values.eliminationsCaused.reduce((total, value) => total + value, 0);
      const totalEliminationsSuffered = values.eliminationsSuffered.reduce((total, value) => total + value, 0);
      const totalRestorations = values.restorations.reduce((total, value) => total + value, 0);
      const totalRevivalsEnacted = values.revivalsEnacted.reduce((total, value) => total + value, 0);
      const totalMovementEvents = values.movements.reduce((total, value) => total + value, 0);
      const totalCardStackInteractions = values.cardStackInteractions.reduce((total, value) => total + value, 0);
      const totalBarrierInteractions = values.barrierInteractions.reduce((total, value) => total + value, 0);
      const totalSuccessfulAbilityChecks = values.successfulAbilityChecks.reduce((total, value) => total + value, 0);
      const totalFailedAbilityChecks = values.failedAbilityChecks.reduce((total, value) => total + value, 0);
      const totalInteractionEventParticipations = values.interactionParticipations.reduce((total, value) => total + value, 0);
      const appearancesWithDirectInteraction = values.interactionAppearances.reduce((total, value) => total + value, 0);
      const totalClaimOpportunityMovements = values.claimOpportunities.reduce((total, value) => total + value, 0);
      const totalSuccessfulClaims = values.successfulClaims.reduce((total, value) => total + value, 0);
      const activity: ImpactSubscoreData = {
        activations: totalActivations,
        eligibleActivationAppearances: values.points.length,
        abilityUses: totalAbilityUses,
        eliminationsCaused: totalEliminationsCaused,
        eliminationsSuffered: totalEliminationsSuffered,
        movementEvents: totalMovementEvents,
        appearances: values.points.length,
        appearancesWithDirectInteraction,
        eligibleClaimMovements: totalClaimOpportunityMovements,
        successfulClaims: totalSuccessfulClaims,
      };
      return {
        characterId,
        characterName: values.name,
        appearanceSamples: values.points.length,
        eligibleActivationAppearances: values.points.length,
        totalCreditedPoints,
        totalActivations,
        totalAbilityUses,
        totalEliminationsCaused,
        totalEliminationsSuffered,
        totalRestorations,
        totalRevivalsEnacted,
        totalMovementEvents,
        totalCardStackInteractions,
        totalBarrierInteractions,
        totalSuccessfulAbilityChecks,
        totalFailedAbilityChecks,
        totalInteractionEventParticipations,
        appearancesWithDirectInteraction,
        totalClaimOpportunityMovements,
        totalSuccessfulClaims,
        pointHistogram: histogram(values.points),
        activationHistogram: histogram(values.activations),
        eliminationsCausedHistogram: histogram(values.eliminationsCaused),
        eliminationsSufferedHistogram: histogram(values.eliminationsSuffered),
        restorationHistogram: histogram(values.restorations),
        revivalEnactedHistogram: histogram(values.revivalsEnacted),
        movementHistogram: histogram(values.movements),
        cardStackInteractionHistogram: histogram(values.cardStackInteractions),
        barrierInteractionHistogram: histogram(values.barrierInteractions),
        successfulAbilityCheckHistogram: histogram(values.successfulAbilityChecks),
        failedAbilityCheckHistogram: histogram(values.failedAbilityChecks),
        abilityUseHistogram: histogram(values.abilityUses),
        interactionEventParticipationHistogram: histogram(values.interactionParticipations),
        claimOpportunityHistogram: histogram(values.claimOpportunities),
        successfulClaimHistogram: histogram(values.successfulClaims),
        scoringImpactHeuristic: {
          metric: 'creditedPointsPerActivation',
          numerator: totalCreditedPoints,
          denominator: totalActivations,
          value: totalActivations === 0 ? null : totalCreditedPoints / totalActivations,
        },
        impactSubscores: buildImpactSubscores(activity),
      };
    });

  const tokenIds = characterPool.map((character) => character.id);
  const pairCounts = new Map(
    tokenIds.map((attackerId) => [
      attackerId,
      new Map(tokenIds.map((victimId) => [victimId, { appearancePairSamples: 0, eliminationCount: 0 }])),
    ]),
  );
  for (const game of games) {
    for (const cell of game.eliminationMatrix.cells) {
      const pair = pairCounts.get(cell.attackerCharacterId)?.get(cell.victimCharacterId);
      if (!pair) {
        throw new Error(
          `Elimination matrix pair "${cell.attackerCharacterId}" -> "${cell.victimCharacterId}" is outside the simulation pool.`,
        );
      }
      pair.appearancePairSamples += cell.appearancePairSamples;
      pair.eliminationCount += cell.eliminationCount;
    }
  }
  const eliminationMatrix: EliminationMatrixReport = {
    tokenIds,
    cells: tokenIds.flatMap((attackerCharacterId) =>
      tokenIds.map((victimCharacterId) => {
        const pair = pairCounts.get(attackerCharacterId)!.get(victimCharacterId)!;
        return {
          attackerCharacterId,
          victimCharacterId,
          appearancePairSamples: pair.appearancePairSamples,
          eliminationCount: pair.eliminationCount,
          eliminationsPer100AppearancePairs:
            pair.appearancePairSamples === 0 ? null : (100 * pair.eliminationCount) / pair.appearancePairSamples,
        };
      }),
    ),
  };

  return {
    gameSamples: games.length,
    completedGames: games.filter((game) => game.ending.completed).length,
    unfinishedGames: games.filter((game) => !game.ending.completed).length,
    endReasonCounts,
    gameActionCounts,
    strategicMonteCarlo,
    contestants,
    characterTypes,
    eliminationMatrix,
  };
}

function buildBatchReport(options: SimulationOptions, games: GameReport[]): SimulationBatchReport {
  const config: SimulationConfigReport = {
    ...options,
    strategies: [...options.strategies],
    barrierCount: options.barrierCount ?? null,
  };
  return {
    format: 'crossroads-offline-simulation',
    schemaVersion: 7,
    engineVersion: ENGINE_VERSION,
    rulebookCommit: RULEBOOK.commit,
    playtestRuleset: PLAYTEST_RULESET,
    turnTimeEstimate: {
      basis: 'completedTurnsTimesSecondsPerTurn',
      secondsPerTurn: ESTIMATED_SECONDS_PER_TURN,
      measured: false,
    },
    config,
    seedRange: { from: options.seedStart, to: options.seedStart + options.games - 1 },
    games,
    summary: buildSimulationSummary(games, options),
  };
}

export function assembleSimulationBatchReport(
  input: SimulationOptions,
  gameReports: GameReport[],
): SimulationBatchReport {
  const options = validateSimulationOptions(input);
  if (gameReports.length !== options.games) {
    throw new Error(`Cannot assemble simulation report: expected ${options.games} game reports, received ${gameReports.length}.`);
  }
  const reportsBySeed = new Map<number, GameReport>();
  for (const report of gameReports) {
    if (reportsBySeed.has(report.seed)) {
      throw new Error(`Cannot assemble simulation report: duplicate game seed ${report.seed}.`);
    }
    reportsBySeed.set(report.seed, report);
  }
  const orderedReports = Array.from({ length: options.games }, (_, index) => {
    const seed = options.seedStart + index;
    const report = reportsBySeed.get(seed);
    if (!report) throw new Error(`Cannot assemble simulation report: missing game report for seed ${seed}.`);
    return { ...report, gameNumber: index + 1 };
  });
  return buildBatchReport(options, orderedReports);
}

export function assemblePartialSimulationBatchReport(
  input: SimulationOptions,
  gameReports: GameReport[],
): SimulationBatchReport {
  const options = validateSimulationOptions(input);
  const reportsBySeed = new Map<number, GameReport>();
  const finalSeed = options.seedStart + options.games - 1;
  for (const report of gameReports) {
    if (!Number.isSafeInteger(report.seed) || report.seed < options.seedStart || report.seed > finalSeed) {
      throw new Error(`Cannot assemble partial simulation report: seed ${report.seed} is outside the configured range.`);
    }
    if (reportsBySeed.has(report.seed)) {
      throw new Error(`Cannot assemble partial simulation report: duplicate game seed ${report.seed}.`);
    }
    reportsBySeed.set(report.seed, report);
  }
  const orderedReports = [...reportsBySeed.values()]
    .sort((left, right) => left.seed - right.seed)
    .map((report) => ({ ...report, gameNumber: report.seed - options.seedStart + 1 }));
  return buildBatchReport(options, orderedReports);
}

function runGames(
  options: SimulationOptions,
  profileSink?: (profile: StrategicMonteCarloDecisionProfile) => void,
  callbacks: SimulationBatchCallbacks = {},
  games?: GameReport[],
): void {
  for (let index = 0; index < options.games; index++) {
    const seed = options.seedStart + index;
    const gameNumber = index + 1;
    callbacks.onGameStart?.({ gameNumber, gamesTotal: options.games, seed });
    const game = runGame(createConfig(options, seed, gameNumber), options, gameNumber, profileSink);
    games?.push(game);
    callbacks.onGameComplete?.(game);
  }
}

export function runSimulationGames(
  input: SimulationOptions,
  profileSink?: (profile: StrategicMonteCarloDecisionProfile) => void,
  callbacks: SimulationBatchCallbacks = {},
): void {
  runGames(validateSimulationOptions(input), profileSink, callbacks);
}

export function runSimulationBatch(
  input: SimulationOptions,
  profileSink?: (profile: StrategicMonteCarloDecisionProfile) => void,
  callbacks: SimulationBatchCallbacks = {},
): SimulationBatchReport {
  const options = validateSimulationOptions(input);
  const games: GameReport[] = [];
  runGames(options, profileSink, callbacks, games);
  return buildBatchReport(options, games);
}

export async function runSimulationBatchAsync(
  input: SimulationOptions,
  hooks: SimulationBatchHooks,
): Promise<SimulationBatchReport | null> {
  const options = validateSimulationOptions(input);
  const games: GameReport[] = [];
  for (let index = 0; index < options.games; index++) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    if (hooks.shouldCancel()) return null;
    const seed = options.seedStart + index;
    games.push(runGame(createConfig(options, seed, index + 1), options, index + 1));
    hooks.onProgress({ gamesCompleted: index + 1, gamesTotal: options.games });
  }
  return buildBatchReport(options, games);
}

function strategyLabel(strategy: BotStrategy): string {
  switch (strategy) {
    case 'hybrid':
      return 'Hybrid';
    case 'pointFocused':
      return 'Point-focused';
    case 'obstructionFocused':
      return 'Obstruction-focused';
    case 'planAhead':
      return 'Plan ahead';
    case 'strategicMonteCarlo':
      return 'Strategic Monte Carlo';
  }
}

function histogramLabel(histogramData: MetricHistogram): string {
  return histogramData.bins.map(({ value, count }) => `${value}=${count}`).join(', ') || 'no samples';
}

function estimateLabel(seconds: number): string {
  return `~${seconds} sec estimated at ${ESTIMATED_SECONDS_PER_TURN} sec/turn`;
}

function subscoreLabel(subscore: ImpactSubscore): string {
  const value = subscore.value === null ? 'not rated' : subscore.value.toFixed(2);
  return `${value} (${subscore.numerator}/${subscore.denominator}; ${subscore.scale})`;
}

function impactSubscoresLabel(subscores: CharacterImpactSubscores): string {
  return [
    `brutality ${subscoreLabel(subscores.brutality)}`,
    `interactivity ${subscoreLabel(subscores.interactivity)}`,
    `mobility ${subscoreLabel(subscores.mobility)}`,
    `claim tendency ${subscoreLabel(subscores.claimTendency)}`,
    `observed elimination-target rate ${subscoreLabel(subscores.observedEliminationTargetRate)}`,
    `activation preference ${subscoreLabel(subscores.activationPreference)}`,
    `claim conversion ${subscoreLabel(subscores.claimConversion)}`,
    `activity ${subscoreLabel(subscores.activity)}`,
    `movement steps/activation ${subscoreLabel(subscores.movementStepsPerActivation)}`,
  ].join('; ');
}

function eliminationMatrixLines(matrix: EliminationMatrixReport, indent: string): string[] {
  const lines = [
    `${indent}Elimination matrix (rows = attacker; cell = eliminations / games both tokens appeared):`,
  ];
  for (const attackerId of matrix.tokenIds) {
    const cells = matrix.cells.filter((cell) => cell.attackerCharacterId === attackerId);
    lines.push(
      `${indent}  ${attackerId} -> ${cells
        .map((cell) => {
          const rate =
            cell.eliminationsPer100AppearancePairs === null
              ? 'not rated'
              : `${cell.eliminationsPer100AppearancePairs.toFixed(1)} per 100`;
          return `${cell.victimCharacterId}=${cell.eliminationCount}/${cell.appearancePairSamples} (${rate})`;
        })
        .join(', ')}`,
    );
  }
  return lines;
}

export function formatTerminalSummary(report: SimulationBatchReport): string {
  const { config, games, summary } = report;
  const reasonCounts = END_REASONS.filter((reason) => summary.endReasonCounts[reason] > 0)
    .map((reason) => `${reason}=${summary.endReasonCounts[reason]}`)
    .join(', ');
  const barrierDescription =
    config.barrierCount === null ? 'seeded setup d20' : `${config.barrierCount} setup barriers`;
  const warriorRosterDescription =
    config.warriorRoster === 'with' ? 'Warrior included' : config.warriorRoster === 'without' ? 'Warrior excluded' : null;
  const lines = [
    'Crossroads offline simulation',
    `Games: ${summary.gameSamples}; completed: ${summary.completedGames}; unfinished/capped: ${summary.unfinishedGames}`,
    `Contestants: ${config.players}; seeds: ${report.seedRange.from}–${report.seedRange.to}; strategies: ${config.strategies.map(strategyLabel).join(' vs ')}`,
    `Maps: ${config.games - (config.starterGames ?? 0)} standard 9×9, ${config.starterGames ?? 0} Starter 7×7`,
    `Roster: ${config.characterPool}, ${config.characterCount} selected${warriorRosterDescription ? `, ${warriorRosterDescription}` : ''}; stack size: ${config.stackSize}; barriers: ${barrierDescription}`,
    `Limits per game: ${config.commandLimit} commands, ${config.turnLimit} turns; engine ${report.engineVersion}; ruleset ${report.playtestRuleset.id}@${report.playtestRuleset.version}; amendments ${report.playtestRuleset.amendments.map(({ id }) => id).join(', ')}; rulebook ${report.rulebookCommit}`,
    `End reasons: ${reasonCounts || 'none'}`,
  ];
  if (config.strategicMonteCarlo) {
    const budget = config.strategicMonteCarlo;
    lines.push(
      `Strategic Monte Carlo budget: ${budget.candidateCount} candidates × ${budget.rollouts} rollouts; ${budget.rolloutPolicy}; caps ${budget.maxRolloutCommands} commands/${budget.maxRolloutTurns} turns; weights win=${budget.winWeight}, score-diff=${budget.scoreDifferentialWeight}, final-score=${budget.finalScoreWeight}, rank=${budget.finishingPositionWeight}, tactical=${budget.tacticalWeight}, position=${budget.positionalWeight}`,
    );
  }
  lines.push('Per-game outcomes:');

  for (const game of games) {
    lines.push(
      `  #${game.gameNumber} seed ${game.seed}: ${game.ending.reason} — ${game.ending.outcomeDetail}`,
    );
    for (const contestant of game.contestants) {
      lines.push(
        `    ${contestant.name}: ${contestant.score} points, ${contestant.cardsClaimed} cards, ${contestant.completedTurns} completed turns, ${estimateLabel(contestant.estimatedTurnSeconds)}`,
      );
    }
    lines.push('    Token activity (raw event counts; each selected token is one appearance sample):');
    for (const character of game.characters) {
      lines.push(
        `      ${character.characterName}: ${character.creditedPoints} points, ${character.activationCount} activations, ${character.abilityUseCount} Action ability uses, ${character.eliminationsCaused} eliminations caused, ${character.eliminationsSuffered} suffered, ${character.restorationCount} restorations received, ${character.revivalsEnacted} Revive/Undeath returns enacted, ${character.movementCount} movement events, ${character.cardStackInteractionCount} card-stack interactions, ${character.barrierInteractionCount} barrier interactions, ability checks ${character.successfulAbilityCheckCount}:${character.failedAbilityCheckCount} (success:failure), ${character.interactionEventParticipationCount} direct-interaction event participations, ${character.successfulClaimCount}/${character.claimOpportunityCount} successful claims/eligible movements`,
      );
      lines.push(`        ${impactSubscoresLabel(character.impactSubscores)}`);
    }
    lines.push(
      `    Action/movement counts: ${game.actionCounts.skippedActions} skipped Actions, ${game.actionCounts.shortRests} Short Rests, ${game.actionCounts.normalMovesForfeited} normal Move forfeits, ${game.actionCounts.dashesTaken} Dashes taken`,
    );
    lines.push(...eliminationMatrixLines(game.eliminationMatrix, '    '));
  }

  lines.push('Contestant totals (sample denominator = games):');
  for (const contestant of summary.contestants) {
    lines.push(
      `  ${contestant.name} (${strategyLabel(contestant.strategy)}): wins ${contestant.wins}, shared ${contestant.sharedVictories}, avg score ${contestant.averageScore.toFixed(2)}, avg completed turns ${contestant.averageCompletedTurns.toFixed(2)}, avg ${estimateLabel(contestant.averageEstimatedTurnSeconds)}`,
    );
  }

  lines.push('Character type totals and histograms (samples = selected appearances; zero-count bins retained):');
  for (const character of summary.characterTypes) {
    const impact = character.scoringImpactHeuristic.value;
    const impactText =
      impact === null
        ? 'not rated (0 activations)'
        : `${impact.toFixed(2)} points/activation (${character.scoringImpactHeuristic.numerator}/${character.scoringImpactHeuristic.denominator})`;
    lines.push(
      `  ${character.characterName}: appearances ${character.appearanceSamples}; points ${character.totalCreditedPoints}, n=${character.pointHistogram.sampleCount} [${histogramLabel(character.pointHistogram)}]; activations ${character.totalActivations}, n=${character.activationHistogram.sampleCount} [${histogramLabel(character.activationHistogram)}]`,
    );
    lines.push(
      `    eliminations caused ${character.totalEliminationsCaused}, n=${character.eliminationsCausedHistogram.sampleCount} [${histogramLabel(character.eliminationsCausedHistogram)}]; suffered ${character.totalEliminationsSuffered}, n=${character.eliminationsSufferedHistogram.sampleCount} [${histogramLabel(character.eliminationsSufferedHistogram)}]; restorations ${character.totalRestorations}, n=${character.restorationHistogram.sampleCount} [${histogramLabel(character.restorationHistogram)}]; movement events ${character.totalMovementEvents}, n=${character.movementHistogram.sampleCount} [${histogramLabel(character.movementHistogram)}]`,
    );
    lines.push(
      `    Revive/Undeath returns enacted ${character.totalRevivalsEnacted}, n=${character.revivalEnactedHistogram.sampleCount} [${histogramLabel(character.revivalEnactedHistogram)}]; card-stack interactions ${character.totalCardStackInteractions}, n=${character.cardStackInteractionHistogram.sampleCount} [${histogramLabel(character.cardStackInteractionHistogram)}]; barrier interactions ${character.totalBarrierInteractions}, n=${character.barrierInteractionHistogram.sampleCount} [${histogramLabel(character.barrierInteractionHistogram)}]`,
    );
    lines.push(
      `    ability checks success:failure ${character.totalSuccessfulAbilityChecks}:${character.totalFailedAbilityChecks}; successful n=${character.successfulAbilityCheckHistogram.sampleCount} [${histogramLabel(character.successfulAbilityCheckHistogram)}], failed n=${character.failedAbilityCheckHistogram.sampleCount} [${histogramLabel(character.failedAbilityCheckHistogram)}]`,
    );
    lines.push(
      `    interaction event participations ${character.totalInteractionEventParticipations}, n=${character.interactionEventParticipationHistogram.sampleCount} [${histogramLabel(character.interactionEventParticipationHistogram)}]; appearances with interaction ${character.appearancesWithDirectInteraction}/${character.appearanceSamples}; eligible claim movements ${character.totalClaimOpportunityMovements}, n=${character.claimOpportunityHistogram.sampleCount} [${histogramLabel(character.claimOpportunityHistogram)}]; successful claims ${character.totalSuccessfulClaims}, n=${character.successfulClaimHistogram.sampleCount} [${histogramLabel(character.successfulClaimHistogram)}]; scoring-impact heuristic ${impactText}`,
    );
    lines.push(`    ${impactSubscoresLabel(character.impactSubscores)}`);
  }
  lines.push(...eliminationMatrixLines(summary.eliminationMatrix, '  '));
  if (summary.strategicMonteCarlo.decisions > 0) {
    const diagnostics = summary.strategicMonteCarlo;
    lines.push(
      `Strategic Monte Carlo diagnostics: ${diagnostics.decisions} decisions; candidates considered ${diagnostics.candidatesConsidered}; rollouts completed/truncated ${diagnostics.completedRollouts}/${diagnostics.truncatedRollouts}; observed wins/losses/draws ${diagnostics.completedWins}/${diagnostics.completedLosses}/${diagnostics.completedDraws}; observed win rate ${diagnostics.observedWinRate === null ? 'not rated' : `${(diagnostics.observedWinRate * 100).toFixed(1)}%`}; Plan Ahead agreed/differed ${diagnostics.planAheadAgreements}/${diagnostics.planAheadDisagreements}`,
    );
    const sources = diagnostics.decisionSources;
    lines.push(
      `  Decision sources: Monte Carlo ${sources.monteCarlo}, tactical search ${sources.tacticalSearch}, forced ${sources.forcedAction}, fallback ${sources.fallback}, setup ${sources.seededSetup}, unclassified ${sources.unclassified}; fallback rate ${diagnostics.fallbackRate === null ? 'not rated' : `${(diagnostics.fallbackRate * 100).toFixed(1)}%`}`,
    );
    lines.push(
      `  Average completed score differential ${diagnostics.averageScoreDifferential === null ? 'not rated' : diagnostics.averageScoreDifferential.toFixed(2)}; average evaluated utility ${diagnostics.averageEvaluatedUtility === null ? 'not rated' : diagnostics.averageEvaluatedUtility.toFixed(3)}; selected candidate ranks ${histogramLabel({ sampleCount: diagnostics.selectedCandidateRanks.reduce((sum, item) => sum + item.count, 0), bins: diagnostics.selectedCandidateRanks })}`,
    );
    lines.push(
      `  Candidate source selections: tactical ${diagnostics.candidateSources.tactical}, immediate score ${diagnostics.candidateSources.immediateScore}, defensive ${diagnostics.candidateSources.defensive}, positional ${diagnostics.candidateSources.positional}, strategically distinct ${diagnostics.candidateSources.strategicallyDistinct}`,
    );
  }
  lines.push('Game action counts (total; per-game histograms):');
  for (const [label, counts] of [
    ['Skipped Actions', summary.gameActionCounts.skippedActions],
    ['Short Rests', summary.gameActionCounts.shortRests],
    ['Normal Move forfeits', summary.gameActionCounts.normalMovesForfeited],
    ['Dashes taken', summary.gameActionCounts.dashesTaken],
  ] as const) {
    lines.push(`  ${label}: ${counts.total}; n=${counts.perGame.sampleCount} [${histogramLabel(counts.perGame)}]`);
  }
  lines.push(
    'Subscore formulas: brutality=100*eliminationsCaused/activations; interactivity=100*appearancesWithInteraction/appearances; mobility=100*movementEvents/appearances; claimTendency=100*successfulClaims/eligibleClaimMovements; observedEliminationTargetRate=100*eliminationsSuffered/appearances; activationPreference=activations/eligibleActivationAppearances; claimConversion=successfulClaims/activations; activity=abilityUses/activations; movementStepsPerActivation=movementEvents/activations.',
  );
  lines.push(
    'Subscores are descriptive heuristics only. Check each displayed numerator/denominator and scale; zero denominators are not rated.',
  );
  lines.push(
    'Interactivity counts direct character-target Action checks and attributed eliminations; a game appearance counts once in its rate even if there are multiple events.',
  );
  lines.push(
    'Mobility counts completed movement events (one per token per finishMovement call, not per board segment); restorations count only Restore-stage events, not Revive/Undeath returns.',
  );
  lines.push(
    'Card-stack interactions count Deceive, Destroy, and Merchant Trade/Bargain reveals once per action; claims are excluded. Barrier interactions count Reshape placements and removals. Ability-check ratios include Action and Dash checks, with natural 20 as success and natural 1 as failure.',
  );
  lines.push(
    'Activation preference counts activations per selected appearance (each selected Hero is eligible at game start). Claim conversion counts scored Claim/Trade events per activation. Activity counts Action ability attempts per activation; Dash checks, Short Rest and no-Action choices are excluded. Movement steps count each completed movement event once, not each board segment.',
  );
  lines.push(
    'Skipped Actions count noAction choices; Short Rests count shortRest choices; normal Move forfeits count completed activations without a normal Move command (incomplete capped activations are excluded); Dashes taken count Dash check attempts, successful or failed, excluding forfeited Dash choices.',
  );
  lines.push(
    'Claim tendency divides scored Claim/Trade events by movements that start elsewhere and end on a non-empty stack. The observed elimination-target rate is past eliminations suffered per 100 appearances, not a prediction.',
  );
  lines.push(
    `Estimates use completed turns × ${ESTIMATED_SECONDS_PER_TURN} sec; they are not measured. Impact is credited points / activations, not objective character strength.`,
  );
  return `${lines.join('\n')}\n`;
}
