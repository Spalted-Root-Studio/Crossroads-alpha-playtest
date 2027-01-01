import { decisionPlayerIndex, legalCommands, seatForPlayer, type GameState } from '../engine';

export const ONBOARDING_KEY = 'crossroads.onboarding.v1';
export const BOT_EXPLANATION_MODES = ['guided', 'compact', 'off'] as const;
export const COMPACT_DURATIONS = [5000, 10000, 20000] as const;
export const TUTORIAL_IDS = ['placement', 'barriers', 'firstTurn', 'scoring', 'criticalSuccess', 'criticalFailure'] as const;
export type TutorialId = (typeof TUTORIAL_IDS)[number];
/** Layout regions that can stay emphasised while unrelated regions are greyed out. */
export const FOCUS_REGIONS = ['board', 'roster', 'prompt', 'controls', 'reference', 'dice', 'wells'] as const;
export type FocusRegion = (typeof FOCUS_REGIONS)[number];
export type BotExplanationMode = (typeof BOT_EXPLANATION_MODES)[number];

export interface OnboardingPreferences {
  enabled: boolean;
  seen: TutorialId[];
  botMode: BotExplanationMode;
  compactMs: (typeof COMPACT_DURATIONS)[number];
  /** Grey out unrelated regions while guidance or human setup is active. */
  focusDimming: boolean;
}

export const DEFAULT_ONBOARDING: OnboardingPreferences = {
  enabled: true,
  seen: [],
  botMode: 'guided',
  compactMs: 10000,
  focusDimming: true,
};

export function readOnboarding(saved: string | null): OnboardingPreferences {
  if (saved === null) return DEFAULT_ONBOARDING;
  const value: unknown = JSON.parse(saved);
  if (
    typeof value !== 'object' || value === null ||
    !('enabled' in value) || typeof value.enabled !== 'boolean' ||
    !('seen' in value) || !Array.isArray(value.seen) ||
    !('botMode' in value) || !('compactMs' in value)
  ) throw new Error('Unsupported onboarding preferences.');
  const { botMode, compactMs, seen } = value;
  const mode = BOT_EXPLANATION_MODES.find((option) => option === botMode);
  const duration = COMPACT_DURATIONS.find((option) => option === compactMs);
  if (!mode || !duration) throw new Error('Unsupported bot explanation preferences.');
  // Preferences saved before this option existed default to dimming on.
  const focusDimming = 'focusDimming' in value ? value.focusDimming : true;
  if (typeof focusDimming !== 'boolean') throw new Error('Unsupported focus dimming preference.');
  return {
    enabled: value.enabled,
    seen: TUTORIAL_IDS.filter((id) => seen.includes(id)),
    botMode: mode,
    compactMs: duration,
    focusDimming,
  };
}

const TUTORIAL_FOCUS: Record<TutorialId, FocusRegion[]> = {
  placement: ['board', 'roster', 'prompt', 'reference'],
  barriers: ['board', 'prompt', 'controls', 'dice'],
  firstTurn: ['board', 'roster', 'prompt', 'controls', 'reference'],
  scoring: ['board', 'roster', 'wells'],
  criticalSuccess: ['board', 'prompt', 'controls', 'dice'],
  criticalFailure: ['board', 'prompt', 'dice'],
};

export type FocusContext =
  | { tutorial: TutorialId }
  | { summary: { rolled: boolean; stacks: ReadonlySet<unknown> } }
  | { phase: GameState['phase']; humanDecision: boolean };

/** Regions relevant to the current guidance; an empty list means nothing is dimmed. */
export function focusRegions(context: FocusContext): FocusRegion[] {
  if ('tutorial' in context) return TUTORIAL_FOCUS[context.tutorial];
  if ('summary' in context) {
    return [
      'board',
      'roster',
      ...(context.summary.rolled ? ['dice' as const] : []),
      ...(context.summary.stacks.size ? ['wells' as const] : []),
    ];
  }
  if (!context.humanDecision) return [];
  if (context.phase === 'placeCharacters') return TUTORIAL_FOCUS.placement;
  if (context.phase === 'placeBarriers') return TUTORIAL_FOCUS.barriers;
  return [];
}

export function botExplanationMode(state: GameState, preferences: OnboardingPreferences): BotExplanationMode {
  return state.players.some((_, index) => seatForPlayer(state.config, index).controller === 'human')
    ? preferences.botMode
    : 'off';
}

/** Call only for a new live game or after applying a live command, never for history navigation. */
export function liveTutorials(
  state: GameState,
  preferences: OnboardingPreferences,
  previous?: GameState,
): TutorialId[] {
  if (!preferences.enabled) return [];
  const fresh = state.log.slice(previous?.log.length ?? state.log.length);
  const human = (player: number) => seatForPlayer(state.config, player).controller === 'human';
  const candidates: TutorialId[] = [];
  if (fresh.some((event) => event.type === 'check' && event.data?.roll === 20 &&
      (event.data.checkName === 'Action' || event.data.checkName === 'Dash') && human(event.player))) {
    candidates.push('criticalSuccess');
  }
  if (fresh.some((event) => event.type === 'rollback' && human(event.player))) candidates.push('criticalFailure');
  if (!preferences.seen.includes('scoring') && state.phase !== 'gameOver' &&
      fresh.some((event) => event.type === 'turnComplete' && human(event.player)) &&
      !previous?.log.some((event) => event.type === 'turnComplete' && human(event.player))) {
    candidates.push('scoring');
  }
  if (state.phase !== 'gameOver' && human(decisionPlayerIndex(state))) {
    if (state.phase === 'placeCharacters') candidates.push('placement');
    if (state.phase === 'placeBarriers') candidates.push('barriers');
    if (!preferences.seen.includes('firstTurn') && (state.phase === 'turn' || state.phase === 'restore')) {
      // A Restore-only turn is still the first playable turn if there was no activation available.
      const enteredTurn = !previous || previous.turn !== state.turn;
      const alreadyPlayed = previous && previous.turn > 0 &&
        (human(decisionPlayerIndex(previous)) ||
          previous.log.some((event) => (event.type === 'activate' || event.type === 'restore' || event.type === 'skipRestore') && human(event.player)));
      if (enteredTurn && !alreadyPlayed) candidates.push('firstTurn');
    }
  }
  return candidates.filter((id) => !preferences.seen.includes(id));
}

interface Lesson {
  title: string;
  button: string;
  paragraphs: string[];
}

export function tutorialContent(id: TutorialId, state?: GameState, automatic = false): Lesson {
  switch (id) {
    case 'placement':
      return {
        title: 'Welcome to Crossroads!',
        button: "Let's place a hero",
        paragraphs: [
          'Every hero is shared. Every choice is yours.',
          "First, let's prepare the board. Select a hero, then choose a highlighted perimeter intersection. Players take turns placing heroes until everyone is on the board.",
        ],
      };
    case 'barriers': {
      const setup = state?.phase === 'placeBarriers' ? state : undefined;
      const count = setup
        ? `This game: ${setup.barrierCap} barriers in the setup roll. ${setup.barriers.length} placed, ${setup.barriersToPlace} remaining.`
        : state?.log.some((event) => event.type === 'barrierRoll')
          ? `This game: ${state.barrierCap} barriers in the original setup roll.`
          : '';
      return {
        title: 'Shape the Battlefield',
        button: "Let's place barriers",
        paragraphs: [
          'The heroes are ready. The setup d20 determines how many barriers can be placed.',
          ...(count ? [count] : []),
          'Take turns placing barriers across highlighted routes. A barrier blocks movement along that connection. During setup, each treasure site must still be reachable from at least one placed hero.',
        ],
      };
    }
    case 'firstTurn':
      return {
        title: 'Your Heroes, Your Choices',
        button: "Let's play!",
        paragraphs: [
          'Choose any available Ready hero from the shared pool. Move along a connected route, and choose an Action (try a special ability), Dash (roll a d20 for extra movement), or Short Rest (stay Ready).',
          "You can Move before or after your choice, subject to your hero's rules. Normally your hero becomes Exhausted afterwards.",
          'Finally, restore an eligible Exhausted hero, if there is one. A successful Hero Action check makes Restore optional.',
        ],
      };
    case 'scoring':
      return {
        title: 'The Race Is On!',
        button: 'Continue playing',
        paragraphs: [
          'Move onto treasure sites to claim face-up cards and score points. View the scoreboard under Stats. Your opponents can activate the same hero on a later turn.',
          'The coin purse marks the Last Claimant, the hero that most recently scored. That hero cannot claim in a later activation until a different hero successfully claims.',
          'The game normally ends when the treasure stacks are empty. Eliminations can also end it under the remaining-hero rules. Highest score wins; ties go to the most cards claimed, then victory is shared.',
        ],
      };
    case 'criticalSuccess': {
      const bonus = state && automatic
        ? legalCommands(state).some((command) => command.type === 'bonusMove' && command.to !== null)
          ? 'Choose a bonus destination or decline. The move may let you claim treasure.'
          : state.pendingTrade && state.activation?.critical
            ? 'Finish the card choice first. If a bonus destination is available afterwards, you may take it or decline.'
            : 'There is no bonus move to choose right now.'
        : 'If there is a legal destination, you may take a bonus normal Move or decline it. The move may let you claim treasure.';
      return {
        title: 'Critical Success!',
        button: 'Excellent! Continue',
        paragraphs: [
          `${automatic ? 'Your hero rolled a natural 20! ' : ''}A natural 20 always succeeds, regardless of difficulty, and skips normal Exhaustion.`,
          bonus,
        ],
      };
    }
    case 'criticalFailure':
      return {
        title: 'Critical Failure!',
        button: 'Understood',
        paragraphs: [
          `${automatic ? 'Your hero rolled a natural 1! ' : ''}A natural 1 always fails, regardless of modifiers.`,
          'The game intentionally reverses this activation, including movement, claims and other effects. Your hero returns to its starting position and becomes Exhausted. The turn then follows the normal Restore rules.',
        ],
      };
  }
}
