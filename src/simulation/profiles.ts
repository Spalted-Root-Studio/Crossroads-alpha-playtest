import type { SimulationBatchReport, SimulationOptions } from './batch';
import { resolveStrategicMonteCarloConfig } from '../ai/bots';

export interface BalanceValidationProfile {
  id: string;
  label: string;
  question: string;
  options: SimulationOptions;
}

const common: Omit<SimulationOptions, 'players' | 'strategies' | 'characterPool' | 'characterCount' | 'stackSize' | 'barrierCount'> = {
  games: 100,
  seedStart: 11000,
  commandLimit: 5000,
  turnLimit: 1000,
};

function profile(
  id: string,
  label: string,
  question: string,
  options: Omit<SimulationOptions, 'games' | 'seedStart' | 'commandLimit' | 'turnLimit'>,
): BalanceValidationProfile {
  const profileOptions: SimulationOptions = {
    ...common,
    ...options,
    strategies: [...options.strategies],
  };
  if (profileOptions.strategies.includes('strategicMonteCarlo')) {
    profileOptions.strategicMonteCarlo = resolveStrategicMonteCarloConfig(options.strategicMonteCarlo);
  }
  return {
    id,
    label,
    question,
    options: profileOptions,
  };
}

export const BALANCE_VALIDATION_PROFILES: readonly BalanceValidationProfile[] = [
  profile('core-2p-6-stack5-fixed0', 'Baseline', 'Core pool, two seats, six characters, five-card stacks, fixed zero barriers.', {
    players: 2,
    strategies: ['planAhead', 'planAhead'],
    characterPool: 'coreOnly',
    characterCount: 6,
    stackSize: 5,
    barrierCount: 0,
  }),
  profile('mixed-2p-6-stack5-fixed0', 'Mixed pool', 'Compare the mixed character pool with the baseline.', {
    players: 2,
    strategies: ['planAhead', 'planAhead'],
    characterPool: 'mixed',
    characterCount: 6,
    stackSize: 5,
    barrierCount: 0,
  }),
  profile('core-2p-8-stack5-fixed0', 'Eight-character roster', 'Compare eight selected characters with the baseline six.', {
    players: 2,
    strategies: ['planAhead', 'planAhead'],
    characterPool: 'coreOnly',
    characterCount: 8,
    stackSize: 5,
    barrierCount: 0,
  }),
  profile('core-4p-6-stack5-fixed0', 'Four seats', 'Compare four seats with the two-seat baseline.', {
    players: 4,
    strategies: ['planAhead', 'planAhead', 'planAhead', 'planAhead'],
    characterPool: 'coreOnly',
    characterCount: 6,
    stackSize: 5,
    barrierCount: 0,
  }),
  profile(
    'core-2p-6-stack5-fixed0-planAhead-vs-strategicMonteCarlo',
    'Plan ahead vs. Strategic Monte Carlo',
    'Compare Plan ahead in seat one against the Strategic Monte Carlo control in seat two.',
    {
      players: 2,
      strategies: ['planAhead', 'strategicMonteCarlo'],
      characterPool: 'coreOnly',
      characterCount: 6,
      stackSize: 5,
      barrierCount: 0,
      strategicMonteCarlo: {
        maxRolloutCommands: 500,
        maxRolloutTurns: 100,
      },
    },
  ),
  profile('core-2p-6-stack10-fixed0', 'Ten-card stacks', 'Compare ten-card stacks with the baseline five-card stacks.', {
    players: 2,
    strategies: ['planAhead', 'planAhead'],
    characterPool: 'coreOnly',
    characterCount: 6,
    stackSize: 10,
    barrierCount: 0,
  }),
  profile(
    'core-2p-6-stack5-seeded-barriers',
    'Seeded barriers',
    'Compare seeded barrier setup with the baseline fixed-zero setup.',
    {
      players: 2,
      strategies: ['planAhead', 'planAhead'],
      characterPool: 'coreOnly',
      characterCount: 6,
      stackSize: 5,
    },
  ),
  profile('core-6p-6-stack5-fixed0', 'Six players', 'Compare six seats with the two-seat baseline.', {
    players: 6,
    strategies: ['planAhead', 'planAhead', 'planAhead', 'planAhead', 'planAhead', 'planAhead'],
    characterPool: 'coreOnly',
    characterCount: 6,
    stackSize: 5,
    barrierCount: 0,
  }),
  profile('mixed-2p-12-stack5-fixed0', 'Twelve-character roster', 'Compare twelve mixed-pool characters with the six-character mixed-pool profile.', {
    players: 2,
    strategies: ['planAhead', 'planAhead'],
    characterPool: 'mixed',
    characterCount: 12,
    stackSize: 5,
    barrierCount: 0,
  }),
  profile('core-2p-6-stack15-fixed0', 'Fifteen-card stacks', 'Compare fifteen-card stacks with the baseline five-card stacks.', {
    players: 2,
    strategies: ['planAhead', 'planAhead'],
    characterPool: 'coreOnly',
    characterCount: 6,
    stackSize: 15,
    barrierCount: 0,
  }),
];

export const BASELINE_REGRESSION_PROFILES: readonly BalanceValidationProfile[] = [
  profile(
    'rulebook-fast-2p-6-heroes-stack5',
    'Fast Game',
    'Rulebook page 9: two players, six shared Heroes, five cards per stack; Mixed pool and seeded setup.',
    {
      players: 2,
      strategies: ['planAhead', 'planAhead'],
      characterPool: 'mixed',
      characterCount: 6,
      stackSize: 5,
    },
  ),
  profile(
    'rulebook-standard-4p-9-heroes-stack10',
    'Standard Game',
    'Rulebook page 9: four players, nine shared Heroes, ten cards per stack; Mixed pool and seeded setup.',
    {
      players: 4,
      strategies: ['planAhead', 'planAhead', 'planAhead', 'planAhead'],
      characterPool: 'mixed',
      characterCount: 9,
      stackSize: 10,
    },
  ),
  profile(
    'rulebook-epic-6p-12-heroes-stack15',
    'Epic Game',
    'Rulebook page 9: six players, twelve shared Heroes, fifteen cards per stack; Mixed pool and seeded setup.',
    {
      players: 6,
      strategies: ['planAhead', 'planAhead', 'planAhead', 'planAhead', 'planAhead', 'planAhead'],
      characterPool: 'mixed',
      characterCount: 12,
      stackSize: 15,
    },
  ),
].map((baselineProfile, index) => ({
  ...baselineProfile,
  options: {
    ...baselineProfile.options,
    games: 500,
    seedStart: 21000 + index * 500,
  },
}));

export type BalanceProfileSuite = 'balance' | 'baseline-regression';

export function profilesForSuite(suite: BalanceProfileSuite): readonly BalanceValidationProfile[] {
  return suite === 'baseline-regression' ? BASELINE_REGRESSION_PROFILES : BALANCE_VALIDATION_PROFILES;
}

export type BalanceProfileWorkerRequest = { type: 'start'; suite?: BalanceProfileSuite } | { type: 'cancel' };

export type BalanceProfileWorkerResponse =
  | {
      type: 'progress';
      profileId: string;
      profileIndex: number;
      profileCount: number;
      gamesCompleted: number;
      gamesTotal: number;
    }
  | { type: 'profile-complete'; profile: BalanceValidationProfile; report: SimulationBatchReport }
  | { type: 'complete' }
  | {
      type: 'cancelled';
      profileId: string;
      profileIndex: number;
      gamesCompleted: number;
      gamesTotal: number;
    }
  | { type: 'error'; message: string };
