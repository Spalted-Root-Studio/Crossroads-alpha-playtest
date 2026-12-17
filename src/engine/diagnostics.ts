import type { StrategicMonteCarloDecisionDiagnostics } from './types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isIntegerCount(value: unknown, minimum = 0): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum;
}

export function isStrategicMonteCarloDecisionDiagnostics(
  value: unknown,
): value is StrategicMonteCarloDecisionDiagnostics {
  if (!isRecord(value) || !isRecord(value.candidateSources)) return false;
  const countFields = [
    'candidatesConsidered',
    'rolloutsPerCandidate',
    'completedRollouts',
    'truncatedRollouts',
    'observedWins',
    'observedLosses',
    'observedDraws',
    'selectedCandidateRank',
  ] as const;
  if (
    countFields.some((field) => !isIntegerCount(value[field], field === 'selectedCandidateRank' ? 1 : 0)) ||
    (value.preselectedCandidates !== undefined && !isIntegerCount(value.preselectedCandidates)) ||
    (value.decisionSource !== undefined &&
      !['monteCarlo', 'tacticalSearch', 'forcedAction', 'fallback', 'seededSetup'].includes(
        value.decisionSource as string,
      )) ||
    (value.observedWinRate !== null &&
      (typeof value.observedWinRate !== 'number' ||
        !Number.isFinite(value.observedWinRate) ||
        value.observedWinRate < 0 ||
        value.observedWinRate > 1)) ||
    (value.averageScoreDifferential !== null &&
      (typeof value.averageScoreDifferential !== 'number' || !Number.isFinite(value.averageScoreDifferential))) ||
    (value.averageFinalScore !== null &&
      (typeof value.averageFinalScore !== 'number' ||
        !Number.isFinite(value.averageFinalScore) ||
        value.averageFinalScore < 0)) ||
    (value.averageFinishingPosition !== null &&
      (typeof value.averageFinishingPosition !== 'number' ||
        !Number.isFinite(value.averageFinishingPosition) ||
        value.averageFinishingPosition < 1)) ||
    typeof value.averageEvaluatedUtility !== 'number' ||
    !Number.isFinite(value.averageEvaluatedUtility) ||
    value.averageEvaluatedUtility < 0 ||
    value.averageEvaluatedUtility > 1 ||
    typeof value.candidateSelectionReason !== 'string' ||
    typeof value.planAheadCommandMatched !== 'boolean'
  ) {
    return false;
  }
  const sources = value.candidateSources;
  return (
    ['tactical', 'immediateScore', 'defensive', 'positional', 'strategicallyDistinct'] as const
  ).every((name) => isIntegerCount(sources[name]));
}
