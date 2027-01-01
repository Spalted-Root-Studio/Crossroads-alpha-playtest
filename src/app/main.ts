import {
  ALL_CHARACTERS,
  boardSizeForMap,
  ACTION_REFERENCE,
  BOT_STRATEGIES,
  CORE_CHARACTERS,
  STARTER_CHARACTERS,
  decisionPlayerIndex,
  dashDifficultyClass,
  ENGINE_VERSION,
  PASSIVE_REFERENCE,
  PLAYTEST_RULESET,
  RULEBOOK,
  legalCommands,
  matchGroupIndexForPlayer,
  matchGroups,
  matchStandings,
  restReservationOwner,
  seatForPlayer,
  segEnds,
  positionsForSize,
  segmentsForSize,
  xy,
  type BoardMap,
  type BotStrategy,
  type Card,
  type CharacterStatus,
  type Command,
  type GameConfig,
  type GameState,
  type HistoryCommand,
  type LogEntry,
  type Pos,
  type PlayerSeat,
} from '../engine';
import { cardView } from './card-view';
import { cardWellViews, stackNameForIndex } from './card-wells';
import {
  BOT_EXPLANATION_MODES,
  COMPACT_DURATIONS,
  DEFAULT_ONBOARDING,
  ONBOARDING_KEY,
  TUTORIAL_IDS,
  botExplanationMode,
  focusRegions,
  liveTutorials,
  readOnboarding,
  tutorialContent,
  type OnboardingPreferences,
  type TutorialId,
} from './onboarding';
import { completedBotTurns, type BotTurnSummary } from './bot-turn-summary';
import {
  BOARD_EDGE_STROKE_WIDTH,
  BOARD_INTERSECTION_RADIUS,
  BOARD_INTERSECTION_STROKE_WIDTH,
  boardCoordinate,
  trimBoardEdgeToIntersectionMarkers,
} from './board-geometry';
import { heroReferenceForId, type HeroArchetype, type HeroReference } from './hero-reference';
import {
  blockedPositionTokenMarkup,
  carvedWoodTextureMarkup,
  characterTokenArt,
  COIN_PURSE_BADGE_ART,
  DIGITAL_BOARD_TOKEN_SCALE,
  DIGITAL_STACK_MARKER_RADIUS,
  LAST_CLAIMANT_TOOLTIP,
  lastClaimantBoardBadgeMarkup,
  stackCrestMarkup,
  wardRingMarkup,
} from './token-art';
import { buildGameReport } from '../simulation/report';
import {
  profilesForSuite,
  type BalanceProfileSuite,
  type BalanceProfileWorkerRequest,
  type BalanceProfileWorkerResponse,
  type BalanceValidationProfile,
} from '../simulation/profiles';
import type { SimulationBatchReport } from '../simulation/batch';
import {
  applyCommand,
  commandHistorySteps,
  deserializeReplay,
  redoSession,
  seekSession,
  serializeReplay,
  stepBot,
  startSession,
  undoSession,
  type GameSession,
} from './session';
import {
  isDicePresentationPreference,
  isD20Finish,
  diceEventIdentity,
  latestDiceResult,
  needsDice3dRenderer,
  resolveDicePresentation,
  type DicePresentation,
  type DicePresentationPreference,
  type DiceResult,
  type D20Finish,
} from './dice-presentation';
import type { DiceTrayRenderer } from './dice3d';
import './styles.css';
import './hero-reference.css';
import './onboarding.css';

type BoardCommandType = 'move' | 'dash' | 'bonusMove';
type BoardMode = BoardCommandType | 'action';
type ActionCommand = Extract<Command, { type: 'action' }>;
type LearningPanelName = 'tutorial' | 'rules' | 'stats' | 'report' | 'replay' | 'history' | 'balance' | 'baseline-regression' | 'settings';
const TOOLBAR_MENU_TOGGLE_IDS: Record<LearningPanelName, string> = {
  tutorial: 'toolbar-learn',
  rules: 'toolbar-learn',
  stats: 'toolbar-stats',
  report: 'toolbar-stats',
  replay: 'toolbar-game',
  history: 'toolbar-stats',
  balance: 'toolbar-test',
  'baseline-regression': 'toolbar-test',
  settings: 'toolbar-game',
};

function toolbarMenuToggleSelector(panel: LearningPanelName): string {
  return `#${TOOLBAR_MENU_TOGGLE_IDS[panel]}`;
}

function generateSetupSeed(): number {
  const seed = new Uint32Array(1);
  window.crypto.getRandomValues(seed);
  if (seed[0] === undefined) throw new Error('A random setup seed could not be generated.');
  return seed[0];
}

const DEFAULT_PLAYER_COUNT = 2;
const SETUP_PRESETS = {
  fast: { characterCount: 6, stackSize: 5, map: 'standard' },
  standard: { characterCount: 9, stackSize: 10, map: 'standard' },
  epic: { characterCount: 12, stackSize: 15, map: 'standard' },
  starter: { characterCount: 4, stackSize: 5, map: 'starter' },
} as const;
type SetupPreset = keyof typeof SETUP_PRESETS;

function isSetupPreset(value: string): value is SetupPreset {
  return Object.hasOwn(SETUP_PRESETS, value);
}

const BOT_SPEED_OPTIONS = [
  { value: 120, label: 'Fast (120 ms)' },
  { value: 400, label: 'Normal (400 ms)' },
  { value: 900, label: 'Slow (900 ms)' },
] as const;
type BotSpeedMs = (typeof BOT_SPEED_OPTIONS)[number]['value'];

type CharacterDefinition = GameConfig['characters'][number];
interface DisplayPreferences {
  textSize: 'standard' | 'large';
  reducedMotion: boolean;
  showStacksAndBarriers: boolean;
  botSpeedMs: BotSpeedMs;
  dicePresentation: DicePresentationPreference;
  d20Finish: D20Finish;
}
type BalanceProfileRunPhase = 'idle' | 'running' | 'cancelling' | 'cancelled' | 'complete' | 'error';
interface CompletedBalanceProfile {
  profile: BalanceValidationProfile;
  report: SimulationBatchReport;
}
interface BalanceProfileRunState {
  suite: BalanceProfileSuite;
  phase: BalanceProfileRunPhase;
  completed: CompletedBalanceProfile[];
  activeProfileId: string | null;
  profileIndex: number;
  gamesCompleted: number;
  gamesTotal: number;
  error: string | null;
  exportMessage: string | null;
  exportedProfileCount: number;
}
type ActionTypeChoice = 'conceal' | 'pilfer' | 'ward' | 'block' | 'inspire' | 'encore';
type BoardSelection =
  | { kind: 'command'; command: Command; label: string; style: 'placement' | 'movement' | 'target' }
  | { kind: 'action-character'; characterId: string; label: string; style: 'target' }
  | { kind: 'copy-character'; characterId: string; label: string; style: 'target' }
  | { kind: 'pilfer-source-stack'; stackPos: Pos; label: string; style: 'target' };

const STORAGE_KEY = 'crossroads.hot-seat.replay.v1';
const DISPLAY_PREFERENCES_KEY = 'crossroads.display-preferences.v1';
const BOARD_FOCUS = '[data-board-pos][tabindex="0"], [data-board-seg][tabindex="0"], [data-inspect-character][tabindex="0"], .board-viewport';
const BOARD_CHOICE_FOCUS = '[data-board-pos][tabindex="0"], [data-board-seg][tabindex="0"], [data-inspect-character][tabindex="0"]';
const FOCUS_IDENTITY_ATTRIBUTES = [
  'data-command-index',
  'data-ui-action',
  'data-board-pos',
  'data-board-seg',
  'data-inspect-character',
  'data-history-cursor',
  'data-learning-action',
  'data-board-mode',
  'data-action-type',
] as const;
const DEFAULT_DISPLAY_PREFERENCES: DisplayPreferences = {
  textSize: 'standard',
  reducedMotion: false,
  showStacksAndBarriers: false,
  botSpeedMs: 120,
  dicePresentation: 'static3d',
  d20Finish: 'brass',
};
let setupSeed = String(generateSetupSeed());
const CHARACTER_ABBREVIATIONS: Record<string, string> = {
  warrior: 'Wr',
  druid: 'Dr',
  bard: 'Ba',
  cleric: 'Cl',
  rogue: 'Ro',
  ranger: 'Ra',
  sorcerer: 'So',
  merchant: 'Me',
  sentinel: 'Se',
  assassin: 'As',
  paladin: 'Pa',
  warlock: 'Wl',
  necromancer: 'Ne',
  shapeshifter: 'Sh',
  monk: 'Mo',
};
const KNOWN_CHARACTER_IDS = new Set(ALL_CHARACTERS.map(({ id }) => id));

const app = document.querySelector<HTMLElement>('#app');
if (!app) throw new Error('The application root is missing.');
const reducedMotionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
const gameAnnouncement = document.createElement('div');
gameAnnouncement.id = 'game-announcements';
gameAnnouncement.className = 'm8-visually-hidden';
gameAnnouncement.setAttribute('role', 'status');
gameAnnouncement.setAttribute('aria-label', 'Game state and latest update');
gameAnnouncement.setAttribute('aria-live', 'polite');
gameAnnouncement.setAttribute('aria-atomic', 'true');
document.body.append(gameAnnouncement);
const guidanceDialog = document.createElement('dialog');
guidanceDialog.className = 'council-note guidance-dialog';
guidanceDialog.setAttribute('aria-labelledby', 'guidance-title');
document.body.append(guidanceDialog);
const diceAnnouncement = document.createElement('div');
diceAnnouncement.id = 'dice-announcements';
diceAnnouncement.className = 'm8-visually-hidden';
diceAnnouncement.setAttribute('role', 'status');
diceAnnouncement.setAttribute('aria-label', 'Latest dice result');
diceAnnouncement.setAttribute('aria-live', 'polite');
diceAnnouncement.setAttribute('aria-atomic', 'true');
document.body.append(diceAnnouncement);

let session: GameSession | null = null;
let commandIds = new Map<number, Command>();
let nextCommandId = 0;
let commandsForRender: Command[] = [];
let selectedPlacementCharacterId = '';
let selectedBoardMode: BoardMode = 'move';
let selectedActionCharacterId: string | null = null;
let selectedActionType: ActionTypeChoice | null = null;
let selectedCopyCharacterId: string | null = null;
let selectedPilferSourceStackPos: Pos | null = null;
let inspectedCharacterId: string | null = null;
let pointerPreviewCharacterId: string | null = null;
let focusPreviewCharacterId: string | null = null;
let lastPointerPosition: { x: number; y: number } | null = null;
let boardActivatedCharacterId: string | null = null;
let manualRollValue = '10';
let boardPositionsForRender = new Map<Pos, BoardSelection>();
let boardSegmentsForRender = new Map<string, Extract<BoardSelection, { kind: 'command' }>>();
let feedback: { kind: 'status' | 'error'; text: string } | null = null;
let autoplayBots = false;
let botTimer: number | null = null;
type GuidanceNote = { tutorial: TutorialId; automatic: boolean } | { summary: BotTurnSummary };
let onboarding = DEFAULT_ONBOARDING;
let guidanceQueue: GuidanceNote[] = [];
let guidanceNote: GuidanceNote | undefined;
let guidanceReturnFocus: Element | null = null;
let browsingHistory = false;
let compactSummary: BotTurnSummary | undefined;
let compactExpanded = false;
let compactTimer: number | undefined;
let activeLearningPanel: LearningPanelName | null = null;
let lastAnnouncedGameState = '';
let displayPreferences: DisplayPreferences = { ...DEFAULT_DISPLAY_PREFERENCES };
let diceSessionIdentity = 0;
let diceBranchIdentity = 0;
let diceEventIdentities = new Map<number, string>();
let diceAnimationRequest: string | null = null;
let diceHistoryNavigation = false;
let lastAnnouncedDiceEventId: string | null = null;
let diceRenderer: DiceTrayRenderer | null = null;
let diceRendererLoading: Promise<void> | null = null;
let diceRendererUnavailable = false;
let profileWorker: Worker | null = null;
let balanceProfileRun: BalanceProfileRunState = {
  suite: 'balance',
  phase: 'idle',
  completed: [],
  activeProfileId: null,
  profileIndex: 0,
  gamesCompleted: 0,
  gamesTotal: 0,
  error: null,
  exportMessage: null,
  exportedProfileCount: 0,
};

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function isBotSpeed(value: unknown): value is BotSpeedMs {
  return BOT_SPEED_OPTIONS.some((option) => option.value === value);
}

function loadDisplayPreferences(): DisplayPreferences {
  const saved = window.localStorage.getItem(DISPLAY_PREFERENCES_KEY);
  if (saved === null) return { ...DEFAULT_DISPLAY_PREFERENCES };
  let value: unknown;
  try {
    value = JSON.parse(saved);
  } catch {
    throw new Error('Saved display preferences are not valid JSON.');
  }
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    !('textSize' in value) ||
    (value.textSize !== 'standard' && value.textSize !== 'large') ||
    !('reducedMotion' in value) ||
    typeof value.reducedMotion !== 'boolean'
  ) {
    throw new Error('Saved display preferences have an unsupported format.');
  }
  const showStacksAndBarriers = 'showStacksAndBarriers' in value
    ? value.showStacksAndBarriers
    : DEFAULT_DISPLAY_PREFERENCES.showStacksAndBarriers;
  const botSpeedMs = 'botSpeedMs' in value ? value.botSpeedMs : DEFAULT_DISPLAY_PREFERENCES.botSpeedMs;
  const dicePresentation = 'dicePresentation' in value
    ? value.dicePresentation
    : DEFAULT_DISPLAY_PREFERENCES.dicePresentation;
  const d20Finish = 'd20Finish' in value
    ? value.d20Finish
    : DEFAULT_DISPLAY_PREFERENCES.d20Finish;
  if (
    typeof showStacksAndBarriers !== 'boolean' ||
    !isBotSpeed(botSpeedMs) ||
    !isDicePresentationPreference(dicePresentation) ||
    !isD20Finish(d20Finish)
  ) {
    throw new Error('Saved display preferences have an unsupported format.');
  }
  return {
    textSize: value.textSize,
    reducedMotion: value.reducedMotion,
    showStacksAndBarriers,
    botSpeedMs,
    dicePresentation,
    d20Finish,
  };
}

function applyDisplayPreferences(): void {
  document.documentElement.dataset.textSize = displayPreferences.textSize;
  document.documentElement.dataset.reducedMotion = String(displayPreferences.reducedMotion);
}

function updateDisplayPreferences(next: DisplayPreferences, focus: string): void {
  try {
    window.localStorage.setItem(DISPLAY_PREFERENCES_KEY, JSON.stringify(next));
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Browser storage is unavailable.';
    setFeedback('error', `Display preferences could not be saved locally: ${message}`);
    render({ focus: '#feedback' });
    return;
  }
  displayPreferences = next;
  feedback = null;
  applyDisplayPreferences();
  render({ focus });
}

function currentDiceResult(): DiceResult | null {
  if (!session) return null;
  const result = latestDiceResult(session.state.log, diceSessionIdentity);
  if (!result) return null;
  return { ...result, eventId: diceEventIdentities.get(result.eventIndex) ?? result.eventId };
}

function currentDicePresentation(): DicePresentation {
  const seats = session?.config.seats ??
    session?.config.players.map(() => ({ controller: 'human' as const })) ??
    [];
  const replayNavigation =
    diceHistoryNavigation || activeLearningPanel === 'replay' || activeLearningPanel === 'history';
  return resolveDicePresentation(
    displayPreferences.dicePresentation,
    seats,
    displayPreferences.reducedMotion || reducedMotionPreference.matches,
    replayNavigation,
  );
}

function disposeDiceRenderer(): void {
  diceRenderer?.dispose();
  diceRenderer = null;
}

function failDiceRenderer(): void {
  disposeDiceRenderer();
  diceRendererUnavailable = true;
  diceAnimationRequest = null;
  for (const visual of app!.querySelectorAll<HTMLElement>('.dice-visual-3d')) {
    delete visual.dataset.rendererReady;
  }
}

function syncDiceRenderer(): void {
  const presentation = currentDicePresentation();
  const result = currentDiceResult();
  const stage = app!.querySelector<HTMLElement>('[data-dice3d-stage]');
  if (!needsDice3dRenderer(presentation) || !result?.roll || !stage) {
    diceAnimationRequest = null;
    disposeDiceRenderer();
    return;
  }

  const showResult = (renderer: DiceTrayRenderer): void => {
    const currentStage = app!.querySelector<HTMLElement>('[data-dice3d-stage]');
    const currentResult = currentDiceResult();
    const currentPresentation = currentDicePresentation();
    if (!currentStage || !currentResult?.roll || !needsDice3dRenderer(currentPresentation)) {
      disposeDiceRenderer();
      return;
    }
    const animate =
      currentPresentation === 'animated3d' &&
      diceAnimationRequest === currentResult.eventId;
    const settleImmediately = currentPresentation !== 'animated3d';
    if (currentPresentation !== 'animated3d' && diceAnimationRequest === currentResult.eventId) {
      diceAnimationRequest = null;
    }
    try {
      renderer.mount(currentStage);
      renderer.setFinish(displayPreferences.d20Finish);
      currentStage.parentElement?.setAttribute('data-renderer-ready', 'true');
      renderer.showResult(currentResult.roll, currentResult.eventId, animate, settleImmediately);
      if (animate && diceAnimationRequest === currentResult.eventId) diceAnimationRequest = null;
    } catch {
      failDiceRenderer();
    }
  };

  if (diceRenderer) {
    showResult(diceRenderer);
    return;
  }
  if (diceRendererUnavailable || diceRendererLoading) return;

  diceRendererLoading = import('./dice3d')
    .then(({ DiceTrayRenderer: Renderer }) => {
      diceRendererLoading = null;
      const currentStage = app!.querySelector<HTMLElement>('[data-dice3d-stage]');
      if (
        !currentStage ||
        !currentDiceResult()?.roll ||
        !needsDice3dRenderer(currentDicePresentation())
      ) {
        return;
      }
      diceRenderer = new Renderer(displayPreferences.d20Finish);
      showResult(diceRenderer);
    })
    .catch(() => {
      diceRendererLoading = null;
      failDiceRenderer();
    });
}

function announceDiceResult(result: DiceResult | null): void {
  const eventId = result?.eventId ?? null;
  if (eventId === lastAnnouncedDiceEventId) return;
  lastAnnouncedDiceEventId = eventId;
  diceAnnouncement.textContent = result
    ? `Dice result${result.roll === null ? '' : ` ${result.roll}`}. ${result.description}`
    : '';
}

function prepareDiceCommand(): {
  previousEventId: string | null;
  previousLogLength: number;
  branching: boolean;
} {
  const previousEventId = currentDiceResult()?.eventId ?? null;
  const previousLogLength = session?.state.log.length ?? 0;
  const branching = Boolean(session && session.cursor < session.commands.length);
  return { previousEventId, previousLogLength, branching };
}

function noteNewDiceEvent(
  previousEventId: string | null,
  previousLogLength: number,
  branching: boolean,
): void {
  if (branching) {
    diceBranchIdentity++;
    for (const eventIndex of diceEventIdentities.keys()) {
      if (eventIndex >= previousLogLength) diceEventIdentities.delete(eventIndex);
    }
  }
  const rawResult = session ? latestDiceResult(session.state.log, diceSessionIdentity) : null;
  if (rawResult && rawResult.eventIndex >= previousLogLength && diceBranchIdentity > 0) {
    diceEventIdentities.set(
      rawResult.eventIndex,
      diceEventIdentity(diceSessionIdentity, rawResult.eventIndex, diceBranchIdentity),
    );
  }
  const result = currentDiceResult();
  if (result && result.eventId !== previousEventId) diceAnimationRequest = result.eventId;
}

function coordinateLabel(position: Pos, map: BoardMap = session?.config.map ?? 'standard'): string {
  return boardCoordinate(position, map);
}

function segmentLabel(segment: string, map: BoardMap = session?.config.map ?? 'standard'): string {
  const [a, b] = segEnds(segment);
  return `${coordinateLabel(a, map)}–${coordinateLabel(b, map)}`;
}

function boardPoint(position: Pos, size: number): [number, number] {
  const [x, y] = xy(position, size);
  const pitch = 800 / (size - 1);
  return [50 + x * pitch, 50 + y * pitch];
}

function segmentPoint(
  segment: string,
  fraction: number,
  size = boardSizeForMap(session?.config.map ?? 'standard'),
): [number, number] {
  const [a, b] = segEnds(segment);
  const [ax, ay] = xy(a, size);
  const [bx, by] = xy(b, size);
  const pitch = 800 / (size - 1);
  return [50 + (ax + (bx - ax) * fraction) * pitch, 50 + (ay + (by - ay) * fraction) * pitch];
}

function characterName(state: GameState, id: string): string {
  return state.config.characters.find((character) => character.id === id)?.name ?? id;
}

function actionDisplayName(id: string): string {
  return ACTION_REFERENCE[id]?.name ?? id;
}

function renderCardFace(card: Card): string {
  const view = cardView(card);
  return `<span class="playing-card card-${view.color}" role="img" aria-label="${escapeHtml(view.accessible)}">
    <span class="playing-card-rank">${escapeHtml(view.rank)}</span>
    <span class="playing-card-suit" aria-hidden="true">${view.symbol}</span>
    <span class="playing-card-points">${view.points} pt</span>
  </span>`;
}

function playerName(state: GameState, index: number): string {
  return state.players[index]?.name ?? `Player ${index + 1}`;
}

function botStrategyName(strategy: BotStrategy): string {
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

function playerLabel(state: GameState, index: number): string {
  const seat = seatForPlayer(state.config, index);
  const name = seat.controller === 'bot'
    ? `${playerName(state, index)} (${botStrategyName(seat.strategy)} bot)`
    : `${playerName(state, index)} (human)`;
  if (state.config.matchMode !== 'teams') return name;
  const group = matchGroups(state.config)[matchGroupIndexForPlayer(state.config, index)]!;
  return `${group.label} · ${name}`;
}

function promptPlayerLabel(state: GameState, index: number): string {
  if (state.config.matchMode !== 'teams') return playerName(state, index);
  const group = matchGroups(state.config)[matchGroupIndexForPlayer(state.config, index)]!;
  return `${group.label} · ${playerName(state, index)}`;
}

function isBotStrategy(value: string): value is BotStrategy {
  return (BOT_STRATEGIES as readonly string[]).includes(value);
}

function hasBotSeats(config: GameConfig): boolean {
  return config.seats?.some((seat) => seat.controller === 'bot') ?? false;
}

function registerCommand(command: Command): number {
  const id = nextCommandId++;
  commandIds.set(id, command);
  return id;
}

function commandButton(command: Command, label: string, extraClass = ''): string {
  const id = registerCommand(command);
  return `<button type="button" class="command-button ${extraClass}" data-command-index="${id}">${escapeHtml(label)}</button>`;
}

function actionCommandLabel(state: GameState, command: Extract<Command, { type: 'action' }>): string {
  const actorId = state.activation?.characterId ?? '';
  const actionId = state.config.characters.find((character) => character.id === actorId)?.action ?? '';
  const actionName = actionId ? actionDisplayName(actionId) : 'Action';
  const target = command.target;
  const copiedTarget =
    actionId === 'shift' &&
    typeof target.copiedTarget === 'object' &&
    target.copiedTarget !== null &&
    !Array.isArray(target.copiedTarget)
      ? (target.copiedTarget as Record<string, unknown>)
      : target;
  const targetId = typeof copiedTarget.characterId === 'string' ? copiedTarget.characterId : null;
  const destination = typeof copiedTarget.to === 'number' ? coordinateLabel(copiedTarget.to) : null;
  const stack = typeof copiedTarget.stackPos === 'number' ? coordinateLabel(copiedTarget.stackPos) : null;
  const sourceStack = typeof copiedTarget.fromStackPos === 'number' ? coordinateLabel(copiedTarget.fromStackPos) : null;
  const destinationStack = typeof copiedTarget.toStackPos === 'number' ? coordinateLabel(copiedTarget.toStackPos) : null;
  const segment = typeof copiedTarget.seg === 'string' ? segmentLabel(copiedTarget.seg) : null;

  switch (actionId) {
    case 'attack':
      return `${actionName}: ${characterName(state, targetId ?? 'character')}`;
    case 'reshape':
      return `${target.operation === 'place' ? 'Place' : 'Remove'} barrier ${segment ?? ''}`.trim();
    case 'inspire':
      return `${state.characters[targetId ?? '']?.status === 'exhausted' ? 'Encore' : 'Inspire'} ${characterName(state, targetId ?? 'character')} to ${destination ?? ''}`.trim();
    case 'revive':
      return `Revive ${characterName(state, targetId ?? 'character')} at ${destination ?? ''}`.trim();
    case 'deceive':
      return copiedTarget.operation === 'pilfer'
        ? `Pilfer top card from ${sourceStack ?? 'stack'} to ${destinationStack ?? 'stack'}`
        : `Conceal top card at ${stack ?? ''}`.trim();
    case 'teleport':
      return `Teleport: swap with ${characterName(state, targetId ?? 'character')} only`;
    case 'ward':
      return copiedTarget.operation === 'block'
        ? `Block intersection ${destination ?? ''}`.trim()
        : `Ward position ${destination ?? ''}`.trim();
    case 'kill':
      return `Kill: ${characterName(state, targetId ?? 'character')}`;
    case 'destroy':
      return `Destroy: discard top card at ${stack ?? ''}`.trim();
    case 'undeath':
      return `Undeath: return ${characterName(state, targetId ?? 'character')} to ${destination ?? ''}`.trim();
    case 'shift': {
      const sourceId = typeof target.copyCharacterId === 'string' ? target.copyCharacterId : 'character';
      const sourceAction = state.config.characters.find((character) => character.id === sourceId)?.action;
      const copiedName =
        sourceAction === 'inspire' && state.characters[targetId ?? '']?.status === 'exhausted'
          ? 'Encore'
          : sourceAction === 'ward' && copiedTarget.operation === 'block'
            ? 'Block'
            : sourceAction === 'ward'
              ? 'Ward'
          : sourceAction
            ? actionDisplayName(sourceAction)
            : 'Action';
      let detail = '';
      if (targetId) detail = destination ? `${characterName(state, targetId)} to ${destination}` : characterName(state, targetId);
      else if (sourceAction === 'ward' && copiedTarget.operation === 'block') detail = `intersection ${destination ?? ''}`.trim();
      else if (destination) detail = `to ${destination}`;
      else if (sourceStack && destinationStack) detail = `pilfer from ${sourceStack} to ${destinationStack}`;
      else if (stack) detail = `at ${stack}`;
      else if (segment) detail = `barrier ${segment}`;
      return `Shift: copy ${characterName(state, sourceId)}’s ${copiedName}${detail ? ` — ${detail}` : ''}`;
    }
    default: {
      const details = Object.entries(copiedTarget)
        .map(([key, value]) => `${key}: ${String(value)}`)
        .join(', ');
      return details ? `${actionName} (${details})` : actionName;
    }
  }
}

function commandLabel(state: GameState, command: Command): string {
  switch (command.type) {
    case 'selectCharacter':
      return `Select ${characterName(state, command.characterId)} for the shared pool`;
    case 'placeCharacter':
      return `Place ${characterName(state, command.characterId)} at ${coordinateLabel(command.pos)}`;
    case 'placeBarrier':
      return `Place barrier ${segmentLabel(command.seg)}`;
    case 'activate':
      return `Activate ${characterName(state, command.characterId)}`;
    case 'move':
      return `Move to ${coordinateLabel(command.to)}`;
    case 'dash': {
      if (command.to === null) return 'Forfeit Dash';
      const characterId = state.activation?.characterId;
      const dc = characterId ? dashDifficultyClass(state, characterId) : 10;
      return `Dash to ${coordinateLabel(command.to)} · DC ${dc}`;
    }
    case 'shortRest':
      return 'Short Rest';
    case 'noAction':
      return 'Take no Action';
    case 'action':
      return actionCommandLabel(state, command);
    case 'merchantReveal':
      return `Reveal top ${command.count} ${command.count === 1 ? 'card' : 'cards'}`;
    case 'merchantBargainStart':
      return 'Choose Bargain (reveal up to two cards)';
    case 'merchantTrade': {
      const cards = state.pendingTrade?.step === 'select' ? state.pendingTrade.cards : [];
      const kept = cards[command.keepIndex];
      const returned = command.returnOrder.map((index) => cards[index]).filter((card) => card !== undefined);
      if (!kept) return 'Complete Merchant Trade';
      const keptView = cardView(kept);
      const order = returned.length ? `; return ${returned.map((card) => cardView(card).label).join(', ')} top-to-bottom` : '';
      return `Keep ${keptView.label} (${keptView.points} points)${order}`;
    }
    case 'merchantBargain': {
      const cards = state.pendingTrade?.step === 'select' ? state.pendingTrade.cards : [];
      const kept = cards[command.keepIndex];
      if (!kept) return 'Complete Merchant Bargain';
      const keptView = cardView(kept);
      const discarded = cards.filter((_, index) => index !== command.keepIndex).map((card) => cardView(card).label);
      return `Score ${keptView.label} (${keptView.points} points)${discarded.length ? `; discard ${discarded.join(', ')}` : ''}`;
    }
    case 'bonusMove':
      return command.to === null ? 'Decline bonus move' : `Bonus move to ${coordinateLabel(command.to)}`;
    case 'endActivation':
      return 'End activation';
    case 'restore':
      return `Restore ${characterName(state, command.characterId)}`;
    case 'skipRestore':
      return 'Skip Restore';
  }
}

function historyCommandLabel(state: GameState, historyCommand: HistoryCommand): string {
  if (historyCommand.type !== 'botDecision') return commandLabel(state, historyCommand);
  return `${botStrategyName(historyCommand.strategy)} bot · ${commandLabel(state, historyCommand.command)}`;
}

function boardModes(commands: Command[]): BoardMode[] {
  const order: BoardMode[] = ['move', 'action', 'dash', 'bonusMove'];
  return order.filter((type) =>
    commands.some(
      (command) =>
        (type === 'action' && command.type === 'action') ||
        (command.type === type && 'to' in command && command.to !== null),
    ),
  );
}

function actionName(state: GameState): string {
  const actorId = state.activation?.characterId;
  const actionId = state.config.characters.find((character) => character.id === actorId)?.action;
  return actionId ? actionDisplayName(actionId) : 'Action';
}

function actionCommands(commands: Command[]): ActionCommand[] {
  return commands.filter((command): command is ActionCommand => command.type === 'action');
}

function actionTypeOptions(state: GameState): { value: ActionTypeChoice; label: string }[] {
  const actorId = state.activation?.characterId;
  let actionId = state.config.characters.find((character) => character.id === actorId)?.action;
  if (actionId === 'shift') {
    if (selectedCopyCharacterId === null) return [];
    actionId = state.config.characters.find((character) => character.id === selectedCopyCharacterId)?.action;
  }
  switch (actionId) {
    case 'deceive':
      return [
        { value: 'conceal', label: 'Conceal' },
        { value: 'pilfer', label: 'Pilfer' },
      ];
    case 'ward':
      return [
        { value: 'ward', label: 'Ward' },
        { value: 'block', label: 'Block' },
      ];
    case 'inspire':
      return [
        { value: 'inspire', label: 'Inspire' },
        { value: 'encore', label: 'Encore' },
      ];
    default:
      return [];
  }
}

function actionTypeForCommand(state: GameState, command: ActionCommand): ActionTypeChoice | null {
  const actorId = state.activation?.characterId;
  let actionId = state.config.characters.find((character) => character.id === actorId)?.action;
  let target: Record<string, unknown> = command.target;
  if (actionId === 'shift') {
    const sourceId =
      typeof command.target.copyCharacterId === 'string' ? command.target.copyCharacterId : selectedCopyCharacterId;
    actionId = sourceId
      ? state.config.characters.find((character) => character.id === sourceId)?.action
      : undefined;
    const copiedTarget = command.target.copiedTarget;
    if (typeof copiedTarget === 'object' && copiedTarget !== null && !Array.isArray(copiedTarget)) {
      target = copiedTarget as Record<string, unknown>;
    }
  }
  if (actionId === 'deceive') return target.operation === 'pilfer' ? 'pilfer' : 'conceal';
  if (actionId === 'ward') return target.operation === 'block' ? 'block' : 'ward';
  if (actionId === 'inspire') {
    const targetId = typeof target.characterId === 'string' ? target.characterId : null;
    return targetId && state.characters[targetId]?.status === 'exhausted' ? 'encore' : 'inspire';
  }
  return null;
}

function effectiveActionTarget(state: GameState, command: ActionCommand): Record<string, unknown> {
  const activeAction = state.config.characters.find((character) => character.id === state.activation?.characterId)?.action;
  const copiedTarget = command.target.copiedTarget;
  return activeAction === 'shift' &&
    typeof copiedTarget === 'object' &&
    copiedTarget !== null &&
    !Array.isArray(copiedTarget)
    ? copiedTarget as Record<string, unknown>
    : command.target;
}

function legalActionTypeOptions(
  state: GameState,
  commands: Command[],
): Array<{ value: ActionTypeChoice; label: string; enabled: boolean }> {
  const actions = actionCommands(commands);
  return actionTypeOptions(state).map((option) => ({
    ...option,
    enabled: actions.some((command) => actionTypeForCommand(state, command) === option.value),
  }));
}

function isActionTypeChoice(value: string): value is ActionTypeChoice {
  return ['conceal', 'pilfer', 'ward', 'block', 'inspire', 'encore'].includes(value);
}

function prepareBoardSelections(state: GameState, commands: Command[]): void {
  boardPositionsForRender = new Map();
  boardSegmentsForRender = new Map();

  if (state.phase === 'placeCharacters') {
    const ids = commands.flatMap((command) => (command.type === 'placeCharacter' ? [command.characterId] : []));
    if (!ids.includes(selectedPlacementCharacterId)) selectedPlacementCharacterId = ids[0] ?? '';
    for (const command of commands) {
      if (command.type === 'placeCharacter' && command.characterId === selectedPlacementCharacterId) {
        boardPositionsForRender.set(command.pos, {
          kind: 'command', command, label: commandLabel(state, command), style: 'placement',
        });
      }
    }
    return;
  }

  if (state.phase === 'placeBarriers') {
    for (const command of commands) {
      if (command.type === 'placeBarrier') {
        boardSegmentsForRender.set(command.seg, {
          kind: 'command', command, label: commandLabel(state, command), style: 'placement',
        });
      }
    }
    return;
  }

  if (state.phase === 'turn' || state.phase === 'restore') {
    for (const command of commands) {
      if (command.type !== 'activate' && command.type !== 'restore') continue;
      const position = state.characters[command.characterId]?.pos;
      if (position === null || position === undefined) continue;
      boardPositionsForRender.set(position, {
        kind: 'command',
        command,
        label: `${commandLabel(state, command)} at ${coordinateLabel(position)}`,
        style: 'target',
      });
    }
    return;
  }

  if (state.phase !== 'activation') return;
  const modes = boardModes(commands);
  if (!modes.includes(selectedBoardMode)) {
    selectedBoardMode = modes[0] ?? 'move';
    selectedActionCharacterId = null;
    selectedActionType = null;
    selectedPilferSourceStackPos = null;
  }
  if (selectedBoardMode !== 'action') {
    selectedActionType = null;
    selectedPilferSourceStackPos = null;
    for (const command of commands) {
      if (command.type === selectedBoardMode && 'to' in command && command.to !== null) {
        boardPositionsForRender.set(command.to, {
          kind: 'command', command, label: commandLabel(state, command), style: 'movement',
        });
      }
    }
    return;
  }

  let actions = actionCommands(commands);
  const actionTypes = legalActionTypeOptions(state, commands);
  if (actionTypes.length > 0) {
    if (selectedActionType && !actionTypes.some((option) => option.value === selectedActionType && option.enabled)) {
      selectedActionType = null;
      selectedPilferSourceStackPos = null;
    }
    if (selectedActionType === null) return;
    actions = actions.filter((command) => actionTypeForCommand(state, command) === selectedActionType);
  } else {
    selectedActionType = null;
    selectedPilferSourceStackPos = null;
  }

  if (selectedActionType === 'pilfer') {
    const pilferTargets = actions.filter(
      (command) => {
        const target = effectiveActionTarget(state, command);
        return (
          target.operation === 'pilfer' &&
          typeof target.fromStackPos === 'number' &&
          typeof target.toStackPos === 'number'
        );
      },
    );
    if (
      selectedPilferSourceStackPos !== null &&
      !pilferTargets.some((command) => command.target.fromStackPos === selectedPilferSourceStackPos)
    ) {
      selectedPilferSourceStackPos = null;
    }
    if (selectedPilferSourceStackPos === null) {
      const sourcePositions = [
        ...new Set(pilferTargets.map((command) => Number(effectiveActionTarget(state, command).fromStackPos))),
      ];
      for (const sourcePos of sourcePositions) {
        const stackIndex = state.stacks.findIndex((stack) => stack.pos === sourcePos);
        const stackName = stackNameForIndex(stackIndex, state.config.map);
        boardPositionsForRender.set(sourcePos, {
          kind: 'pilfer-source-stack',
          stackPos: sourcePos,
          label: `Choose ${stackName} at ${coordinateLabel(sourcePos)} as Pilfer source`,
          style: 'target',
        });
      }
      return;
    }
    for (const command of pilferTargets) {
      const target = effectiveActionTarget(state, command);
      if (target.fromStackPos !== selectedPilferSourceStackPos) continue;
      const destination = Number(target.toStackPos);
      boardPositionsForRender.set(destination, {
        kind: 'command',
        command,
        label: commandLabel(state, command),
        style: 'target',
      });
    }
    return;
  }
  selectedPilferSourceStackPos = null;

  const copyIds = [
    ...new Set(
      actions.flatMap((command) =>
        typeof command.target.copyCharacterId === 'string' ? [command.target.copyCharacterId] : [],
      ),
    ),
  ];
  if (copyIds.length > 0) {
    if (selectedCopyCharacterId && !copyIds.includes(selectedCopyCharacterId)) selectedCopyCharacterId = null;
    if (selectedCopyCharacterId === null) {
      for (const id of copyIds) {
        const position = state.characters[id]?.pos;
        if (position === null || position === undefined) continue;
        boardPositionsForRender.set(position, {
          kind: 'copy-character',
          characterId: id,
          label: `Choose ${characterName(state, id)} to copy for Shift`,
          style: 'target',
        });
      }
      return;
    }
    for (const command of actions) {
      if (command.target.copyCharacterId !== selectedCopyCharacterId) continue;
      const copiedTarget = effectiveActionTarget(state, command);
      if (typeof copiedTarget.characterId === 'string') {
        const targetId = copiedTarget.characterId;
        const position = state.characters[targetId]?.pos;
        if (typeof copiedTarget.to === 'number') {
          if (selectedActionCharacterId === null) {
            if (position === null || position === undefined) continue;
            boardPositionsForRender.set(position, {
              kind: 'action-character',
              characterId: targetId,
              label: `${actionName(state)}: select ${characterName(state, targetId)} at ${coordinateLabel(position)}`,
              style: 'target',
            });
          } else if (targetId === selectedActionCharacterId) {
            boardPositionsForRender.set(copiedTarget.to, {
              kind: 'command',
              command,
              label: commandLabel(state, command),
              style: 'target',
            });
          }
          continue;
        }
        if (position === null || position === undefined) continue;
        boardPositionsForRender.set(position, {
          kind: 'command',
          command,
          label: commandLabel(state, command),
          style: 'target',
        });
        continue;
      }
      if (typeof copiedTarget.to === 'number') {
        boardPositionsForRender.set(copiedTarget.to, {
          kind: 'command',
          command,
          label: commandLabel(state, command),
          style: 'target',
        });
      } else if (typeof copiedTarget.seg === 'string') {
        boardSegmentsForRender.set(copiedTarget.seg, {
          kind: 'command',
          command,
          label: commandLabel(state, command),
          style: 'target',
        });
      } else if (typeof copiedTarget.stackPos === 'number') {
        boardPositionsForRender.set(copiedTarget.stackPos, {
          kind: 'command',
          command,
          label: commandLabel(state, command),
          style: 'target',
        });
      }
    }
    return;
  }
  selectedCopyCharacterId = null;
  if (
    selectedActionCharacterId &&
    !actions.some((command) => command.target.characterId === selectedActionCharacterId)
  ) {
    selectedActionCharacterId = null;
  }
  const byCharacter = new Map<string, ActionCommand[]>();
  for (const command of actions) {
    const target = command.target;
    if (typeof target.characterId === 'string') {
      const choices = byCharacter.get(target.characterId) ?? [];
      choices.push(command);
      byCharacter.set(target.characterId, choices);
    } else if (selectedActionCharacterId === null && typeof target.seg === 'string') {
      boardSegmentsForRender.set(target.seg, {
        kind: 'command', command, label: commandLabel(state, command), style: 'target',
      });
    } else if (selectedActionCharacterId === null && typeof target.stackPos === 'number') {
      boardPositionsForRender.set(target.stackPos, {
        kind: 'command', command, label: commandLabel(state, command), style: 'target',
      });
    } else if (selectedActionCharacterId === null && typeof target.to === 'number') {
      boardPositionsForRender.set(target.to, {
        kind: 'command', command, label: commandLabel(state, command), style: 'target',
      });
    }
  }

  if (selectedActionCharacterId !== null) {
    for (const command of byCharacter.get(selectedActionCharacterId) ?? []) {
      if (typeof command.target.to === 'number') {
        boardPositionsForRender.set(command.target.to, {
          kind: 'command', command, label: commandLabel(state, command), style: 'target',
        });
      }
    }
    return;
  }

  for (const [id, choices] of byCharacter) {
    const position = state.characters[id]?.pos;
    if (position === null || position === undefined) continue;
    if (choices.some((command) => typeof command.target.to === 'number')) {
      boardPositionsForRender.set(position, {
        kind: 'action-character',
        characterId: id,
        label: `${actionName(state)}: select ${characterName(state, id)} at ${coordinateLabel(position)}`,
        style: 'target',
      });
    } else if (choices.length === 1) {
      const command = choices[0]!;
      boardPositionsForRender.set(position, {
        kind: 'command', command, label: commandLabel(state, command), style: 'target',
      });
    }
  }
}

function renderBoard(state: GameState): string {
  const map = state.config.map ?? 'standard';
  const size = boardSizeForMap(map);
  const positions = positionsForSize(size);
  const stacksByPosition = new Map(state.stacks.map((stack, index) => [stack.pos, { stack, index }]));
  const barriersBySegment = new Map(state.barriers.map((barrier) => [barrier.seg, barrier]));
  const firstPosition = boardPositionsForRender.keys().next().value;
  const firstSegment = boardPositionsForRender.size === 0 ? boardSegmentsForRender.keys().next().value : undefined;
  const firstInspection =
    boardPositionsForRender.size === 0 && boardSegmentsForRender.size === 0
      ? state.characterOrder.find((id) => {
          const character = state.characters[id];
          return character !== undefined && character.pos !== null;
        })
      : undefined;
  const gridLines = segmentsForSize(size).map((segment) => {
    const [a, b] = segEnds(segment);
    const [ax, ay] = boardPoint(a, size);
    const [bx, by] = boardPoint(b, size);
    const edge = trimBoardEdgeToIntersectionMarkers(ax, ay, bx, by);
    return `<line class="board-edge" data-seg="${escapeHtml(segment)}" x1="${edge.x1}" y1="${edge.y1}" x2="${edge.x2}" y2="${edge.y2}" stroke-width="${BOARD_EDGE_STROKE_WIDTH}" />`;
  }).join('');
  const barrierLines = [...barriersBySegment.entries()]
    .map(([segment]) => {
      const [x1, y1] = segmentPoint(segment, 1 / 6, size);
      const [x2, y2] = segmentPoint(segment, 5 / 6, size);
      return `<line class="barrier-line" data-seg="${escapeHtml(segment)}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" aria-label="barrier ${escapeHtml(segmentLabel(segment, map))}" />`;
    })
    .join('');
  const segmentTargets = [...boardSegmentsForRender.entries()]
    .map(([segment, selection]) => {
      const [x1, y1] = segmentPoint(segment, 1 / 6, size);
      const [x2, y2] = segmentPoint(segment, 5 / 6, size);
      const [hitX1, hitY1] = segmentPoint(segment, 1 / 3, size);
      const [hitX2, hitY2] = segmentPoint(segment, 2 / 3, size);
      return `<g class="segment-target segment-choice-${selection.style}" data-board-seg="${escapeHtml(segment)}" role="button" tabindex="${segment === firstSegment ? 0 : -1}" aria-label="${escapeHtml(selection.label)}">
        <title>${escapeHtml(selection.label)}</title>
        <line class="segment-marker" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" />
        <circle class="segment-hit-area" cx="${hitX1}" cy="${hitY1}" r="16" />
        <circle class="segment-hit-area" cx="${hitX2}" cy="${hitY2}" r="16" />
      </g>`;
    })
    .join('');
  const wardMarkers = [...new Set(state.wards.map((ward) => ward.position))]
    .map((position) => {
        const [x, y] = boardPoint(position, size);
        const creators = state.wards
          .filter((ward) => ward.position === position)
          .map((ward) => characterName(state, ward.creatorId));
        const label = `Ward at ${coordinateLabel(position, map)}, created by ${creators.join(' and ')}`;
        return `<g class="ward-marker" data-render-key="ward-${position}" role="img" aria-label="${escapeHtml(label)}">
          <title>${escapeHtml(label)}</title>
          ${wardRingMarkup(x, y)}
        </g>`;
      })
    .join('');
  const blockedPositionMarkers = [...new Set(state.blockedPositions.map((blocked) => blocked.position))]
      .map((position) => {
        const [x, y] = boardPoint(position, size);
        const creators = state.blockedPositions
          .filter((blocked) => blocked.position === position)
          .map((blocked) => characterName(state, blocked.creatorId));
        const label = `Blocked intersection at ${coordinateLabel(position, map)}, created by ${creators.join(' and ')}; it blocks Hero movement and line of sight`;
        return `<g class="blocked-position-marker" data-render-key="blocked-${position}" role="img" aria-label="${escapeHtml(label)}">
          <title>${escapeHtml(label)}</title>
          ${blockedPositionTokenMarkup(x, y)}
        </g>`;
      })
      .join('');

  const pitch = 800 / (size - 1);
  const coordinateLabels = Array.from({ length: size }, (_, i) => {
    const offset = 50 + i * pitch;
    return `<text class="coordinate-label" x="${offset}" y="24">${String.fromCharCode(65 + i)}</text><text class="coordinate-label" x="22" y="${offset + 5}">${i + 1}</text>`;
  }).join('');
  const nodeDots = positions.map((position) => {
    const [x, y] = boardPoint(position, size);
    return `<circle class="node-dot" cx="${x}" cy="${y}" r="${BOARD_INTERSECTION_RADIUS}" stroke-width="${BOARD_INTERSECTION_STROKE_WIDTH}" />`;
  }).join('');
  const nodes = positions.map((position) => {
    const [x, y] = boardPoint(position, size);
    const selection = boardPositionsForRender.get(position);
    if (!selection) return '';
    const characterId = state.characterOrder.find((id) => state.characters[id]?.pos === position);
    return `<g class="board-node interactive-node" data-board-pos="${position}" role="button" tabindex="${position === firstPosition ? 0 : -1}" aria-label="${escapeHtml(selection.label)}">
      ${characterId ? `<title>${escapeHtml(characterName(state, characterId))}</title>` : ''}
      <circle class="board-hit-area" cx="${x}" cy="${y}" r="35" />
      <circle class="destination-marker ${selection.style}-marker" cx="${x}" cy="${y}" r="${selection.style === 'target' ? 31 : 23}" />
    </g>`;
  }).join('');

  const stackMarkers = [...stacksByPosition.entries()]
    .map(([position, { stack, index }]) => {
      const [x, y] = boardPoint(position, size);
      const name = stackNameForIndex(index, map);
      const count = stack.cards.length;
      const top = stack.cards.at(-1);
      const view = top ? cardView(top) : null;
      const description = `${name} stack at ${coordinateLabel(position, map)}, ${count} ${count === 1 ? 'card' : 'cards'}${view ? `; top ${view.accessible}` : ''}`;
      const face = view
        ? `<g class="stack-card card-${view.color}" data-stack-pos="${position}" role="img" aria-label="${escapeHtml(`${name} top: ${view.accessible}`)}">
            <rect class="stack-card-frame" x="${x + 30}" y="${y - 62}" width="46" height="60" rx="5" />
            <text class="stack-card-rank" x="${x + 35}" y="${y - 43}">${escapeHtml(view.rank)}</text>
            <text class="stack-card-suit" x="${x + 53}" y="${y - 23}">${view.symbol}</text>
            <text class="stack-card-points" x="${x + 53}" y="${y - 7}">${view.points} pt</text>
          </g>`
        : '';
      return `<g class="stack-marker" data-stack-pos="${position}" role="img" aria-label="${escapeHtml(description)}">
        <g class="stack-token-art" transform="translate(${x} ${y}) scale(${DIGITAL_BOARD_TOKEN_SCALE}) translate(${-x} ${-y})">
          <circle class="stack-ring" cx="${x}" cy="${y}" r="${DIGITAL_STACK_MARKER_RADIUS}" />
          <circle class="stack-ring-metal" cx="${x}" cy="${y}" r="${DIGITAL_STACK_MARKER_RADIUS}" />
          <circle class="piece-outline" cx="${x}" cy="${y}" r="${DIGITAL_STACK_MARKER_RADIUS + 2}" />
          ${stackCrestMarkup(name, x, y)}
          <circle class="stack-count-dot" cx="${x - 25}" cy="${y - 25}" r="12" />
          <text class="stack-count" x="${x - 25}" y="${y - 21}">${count}</text>
        </g>
        ${face}
      </g>`;
    })
    .join('');

  const characterMarkers = state.characterOrder
    .map((id) => {
      const character = state.characters[id]!;
      if (character.pos === null) return '';
      const [x, y] = boardPoint(character.pos, size);
      const name = characterName(state, id);
      const status = character.status;
      const label = `View ${name} details, ${status}, at ${coordinateLabel(character.pos, map)}`;
      const lastClaimant = state.lastClaimingCharacterId === id;
      const claimantDescriptionId = `last-claimant-board-tooltip-${id}`;
      const art = characterTokenArt(name, status);
      const woodTexture = art ? carvedWoodTextureMarkup(name, x - 22, y - 22, 44, `board-${id}`, status) : '';
      const tokenArtwork = art
        ? `<circle class="character-token-backdrop" cx="${x}" cy="${y}" r="22" fill="${art.fill}" />
          ${woodTexture}
          <svg class="character-token-art" x="${x - 22}" y="${y - 22}" width="44" height="44" viewBox="${art.viewBox}" aria-hidden="true">
            <image href="${escapeHtml(art.href)}" x="0" y="0" width="161" height="133" preserveAspectRatio="none" filter="url(#${art.filterId})" />
          </svg>
          <circle class="hero-token-rim" cx="${x}" cy="${y}" r="21" style="stroke: ${art.rim}" />
          <circle class="piece-outline" cx="${x}" cy="${y}" r="22" />`
        : `<circle class="character-disc" cx="${x}" cy="${y}" r="22" />
          ${woodTexture}
          <text class="character-abbreviation" x="${x}" y="${y + 5}">${escapeHtml(CHARACTER_ABBREVIATIONS[id] ?? name.slice(0, 2))}</text>`;
      return `<g class="character-token-wrapper token-${escapeHtml(id)} status-${status} ${inspectedCharacterId === id ? 'is-inspected' : ''}" transform="translate(${x} ${y}) scale(${DIGITAL_BOARD_TOKEN_SCALE}) translate(${-x} ${-y})">
        <title>${escapeHtml(name)}</title>
        ${tokenArtwork}
        ${lastClaimant ? lastClaimantBoardBadgeMarkup(x, y) : ''}
        <circle class="character-token" data-inspect-character="${escapeHtml(id)}" role="button" tabindex="${id === firstInspection ? 0 : -1}" aria-label="${escapeHtml(label)}" ${lastClaimant ? `aria-describedby="${claimantDescriptionId}"` : ''} aria-pressed="${inspectedCharacterId === id}" cx="${x}" cy="${y}" r="22">
          ${lastClaimant ? `<title id="${claimantDescriptionId}">${escapeHtml(LAST_CLAIMANT_TOOLTIP)}</title>` : ''}
        </circle>
      </g>`;
    })
    .join('');

  const finalCoordinate = `${String.fromCharCode(64 + size)}${size}`;
  const claimantPosition = state.lastClaimingCharacterId ? state.characters[state.lastClaimingCharacterId]?.pos : null;
  const highlighted = guidanceNote && 'summary' in guidanceNote
    ? new Set([...guidanceNote.summary.positions, ...guidanceNote.summary.stacks])
    : guidanceNote && 'tutorial' in guidanceNote && guidanceNote.tutorial === 'scoring'
      ? new Set([...state.stacks.map(({ pos }) => pos), ...(claimantPosition == null ? [] : [claimantPosition])])
      : [];
  return `<svg class="board-svg" viewBox="0 0 900 900" role="group" aria-label="Crossroads ${size} by ${size} game board. Use arrow keys to browse legal choices.">
    <title>Crossroads game board. Coordinates run from A1 to ${finalCoordinate}.</title>
    <rect class="board-background" x="20" y="20" width="860" height="860" rx="18" />
    <g class="coordinate-label-layer" aria-hidden="true">${coordinateLabels}</g>
    <g class="edge-layer">${gridLines}</g>
    <g class="node-dot-layer" aria-hidden="true">${nodeDots}</g>
    <g class="barrier-layer">${barrierLines}</g>
    <g class="stack-layer">${stackMarkers}</g>
    <g class="blocked-position-layer">${blockedPositionMarkers}</g>
    <g class="character-layer">${characterMarkers}</g>
    <g class="ward-layer">${wardMarkers}</g>
    <g class="council-board-marks" aria-hidden="true">${[...highlighted].map((position) => {
      const [x, y] = boardPoint(position, size);
      return `<circle cx="${x}" cy="${y}" r="36" />`;
    }).join('')}</g>
    <g class="node-layer">${nodes}</g>
    <g class="segment-target-layer">${segmentTargets}</g>
  </svg>`;
}

function promptFor(state: GameState): { title: string; detail: string } {
  switch (state.phase) {
    case 'selectCharacters': {
      const selection = state.config.characterSelection;
      return {
        title: `${promptPlayerLabel(state, state.selectionPlayer)}: select Heroes`,
        detail: `${state.characterOrder.length} of ${selection?.count ?? 0} selected. Choose a legal Hero.`,
      };
    }
    case 'placeCharacters': {
      const characterId =
        state.characterOrder.find((id) => id === selectedPlacementCharacterId && state.characters[id]?.pos === null) ??
        state.characterOrder.find((id) => state.characters[id]?.pos === null);
      return {
        title: `${promptPlayerLabel(state, state.setupPlayer)}: place Heroes`,
        detail: `Place ${characterId ? characterName(state, characterId) : 'a Hero'} at a highlighted perimeter point, or choose another hero from the roster.`,
      };
    }
    case 'placeBarriers':
      return {
        title: `${promptPlayerLabel(state, state.setupPlayer)}: place a barrier`,
        detail: `${state.barriersToPlace} remain. Choose a highlighted segment.`,
      };
    case 'turn':
      return {
        title: `Waiting for ${promptPlayerLabel(state, state.currentPlayer)}`,
        detail: 'Choose a ready Hero to activate.',
      };
    case 'activation': {
      const characterId = state.activation?.characterId ?? '';
      const name = characterName(state, characterId);
      const detail = boardInstruction(state, commandsForRender);
      return { title: `${promptPlayerLabel(state, state.currentPlayer)}: ${name} active`, detail };
    }
    case 'trade': {
      const merchantId = state.pendingTrade?.merchantId ?? 'merchant';
      const merchantPassives = state.config.characters.find((character) => character.id === merchantId)?.passives ?? [];
      const hasTrade = merchantPassives.includes('trade');
      const hasBargain = merchantPassives.includes('bargain');
      const detail =
        state.pendingTrade?.step === 'select'
          ? state.pendingTrade.mode === 'bargain'
            ? 'Choose a card to score; discard the other.'
            : 'Choose a card to score and order the returns.'
          : hasTrade && hasBargain
            ? 'Choose Trade or Bargain.'
            : hasBargain
              ? 'Choose Bargain.'
              : 'Choose how many cards to reveal for Trade.';
      return { title: `${promptPlayerLabel(state, state.currentPlayer)}: ${characterName(state, merchantId)} trade`, detail };
    }
    case 'restore':
      return {
        title: `Waiting for ${promptPlayerLabel(state, state.currentPlayer)}: Restore`,
        detail: commandsForRender.some((command) => command.type === 'skipRestore')
          ? 'Choose an eligible Exhausted hero to restore, or skip Restore.'
          : 'Restore is mandatory: choose an eligible Exhausted hero.',
      };
    case 'gameOver':
      return { title: 'Game over', detail: 'Review the final result.' };
  }
}

function currentGameInteractionFocus(): string {
  return session ? gameInteractionFocusSelector(session.state) : '#setup-title';
}

function renderSetup(): string {
  const playerInputs = Array.from({ length: 6 }, (_, index) => {
    const number = index + 1;
    const active = number <= DEFAULT_PLAYER_COUNT;
    const disabled = active ? '' : 'disabled';
    const hidden = active ? '' : 'hidden';
    return `<div class="player-seat-config" data-player-seat="${number}" ${hidden}>
      <label class="player-name-field" for="player-${number}">
        <span>Player ${number}</span>
        <input id="player-${number}" name="player-${number}" type="text" maxlength="32" value="Player ${number}" ${disabled} />
      </label>
      <label class="seat-field" for="player-${number}-control">
        <span>Seat ${number} controller</span>
        <select id="player-${number}-control" name="player-${number}-control" ${disabled}>
          <option value="human" selected>Human</option>
          <option value="bot">Bot</option>
        </select>
      </label>
      <label class="seat-field bot-strategy-field" for="player-${number}-strategy" hidden>
        <span>Seat ${number} bot strategy</span>
        <select id="player-${number}-strategy" name="player-${number}-strategy" disabled>
          <option value="hybrid" selected>Townsfolk</option>
          <option value="planAhead">Mystic</option>
          <option value="strategicMonteCarlo">Strategist</option>
        </select>
      </label>
    </div>`;
  }).join('');

  return `<main class="setup-page">
    <section class="setup-card" aria-labelledby="setup-title">
      <div class="eyebrow">Local hot-seat playtest</div>
      <h2 id="setup-title" tabindex="-1">Set up a Crossroads game</h2>
      <p class="setup-intro">Assign each seat as human or bot, and choose a strategy independently for every bot.</p>
      <form id="setup-form">
        <input id="setup-map" name="map" type="hidden" value="standard" />
        <div class="setup-grid">
          <fieldset class="setup-section">
            <legend>Players</legend>
            <label class="field-label" for="player-count">Number of players</label>
            <select id="player-count" name="playerCount">
              ${[2, 3, 4, 5, 6].map((count) => `<option value="${count}" ${count === 2 ? 'selected' : ''}>${count}</option>`).join('')}
            </select>
            <label class="field-label" for="match-mode">Match mode</label>
            <select id="match-mode" name="matchMode">
              <option value="freeForAll" selected>Free-for-all</option>
              <option value="teams" disabled>Teams (4 or 6 players)</option>
            </select>
            <p class="field-hint" id="team-mode-hint" hidden>Team A is players 1, 3, 5; Team B is players 2, 4, 6. Seats alternate turns (A1, B1, A2, B2, and A3, B3 with six players). Coordinate freely; each player plays normally and a team combines its card claims into one score.</p>
            <div class="player-fields">${playerInputs}</div>
            <p class="field-hint">Mixed games pause at human seats and resume bot play automatically.</p>
          </fieldset>
          <fieldset class="setup-section">
            <legend>Game settings</legend>
            <label class="field-label" for="stack-size">Cards per stack</label>
            <input id="stack-size" name="stackSize" type="number" min="3" max="15" step="1" value="5" required />
            <label class="field-label" for="seed">Seed</label>
            <input id="seed" name="seed" type="number" min="0" step="1" value="${escapeHtml(setupSeed)}" required />
            <label class="check-row" for="manual-dice">
              <input id="manual-dice" name="manualDice" type="checkbox" />
              <span>Enter physical d20 results manually</span>
            </label>
            <p class="field-hint">Otherwise checks use the reproducible seeded d20. Setup barriers are rolled by the engine.</p>
          </fieldset>
        </div>
        <fieldset class="setup-section roster-section">
          <legend>Character selection</legend>
          <div class="setup-presets" role="group" aria-label="Quick game presets">
            <button type="button" class="setup-preset-button" id="setup-preset-fast" data-setup-preset="fast" aria-pressed="false">
              <strong>Fast</strong><span>6 Heroes · 5 cards per stack</span>
            </button>
            <button type="button" class="setup-preset-button" id="setup-preset-standard" data-setup-preset="standard" aria-pressed="false">
              <strong>Standard</strong><span>9 Heroes · 10 cards per stack</span>
            </button>
            <button type="button" class="setup-preset-button" id="setup-preset-epic" data-setup-preset="epic" aria-pressed="false">
              <strong>Epic</strong><span>12 Heroes · 15 cards per stack</span>
            </button>
            <button type="button" class="setup-preset-button" id="setup-preset-starter" data-setup-preset="starter" aria-pressed="false">
              <strong>Starter</strong><span>4 fixed Heroes · 5 cards in one Tree stack</span>
            </button>
          </div>
          <p class="field-hint" id="setup-preset-hint">The Starter preset fixes Warrior, Druid, Ranger and Merchant on the 7×7 map with one Tree stack. Fast, Standard and Epic use the Mixed Hero roster.</p>
          <div class="setup-grid selection-grid">
            <label class="selection-field" for="selection-mode">
              <span class="field-label">Selection method</span>
              <select id="selection-mode" name="selectionMode">
                <option value="randomDraft" selected>Random Draft</option>
                <option value="playerSelection">Player Selection</option>
              </select>
            </label>
            <label class="selection-field" for="character-pool">
              <span class="field-label">Character pool</span>
              <select id="character-pool" name="characterPool">
                <option value="coreOnly" selected>Core-only (10 characters)</option>
                <option value="mixed">Mixed core and advanced (15 characters)</option>
              </select>
            </label>
            <label class="selection-field" for="character-count">
              <span class="field-label">Characters in the shared pool</span>
              <input id="character-count" name="characterCount" type="number" min="6" max="10" step="1" value="8" required />
            </label>
          </div>
          <p class="field-hint" id="selection-method-hint">Choose 6–10 characters from the core pool or 6–12 from the mixed pool. Random Draft uses the game seed; Player Selection presents each legal pick as an engine command.</p>
          <p class="field-hint" id="character-roster-list">Core: ${CORE_CHARACTERS.map((character) => escapeHtml(character.name)).join(', ')}. Advanced: ${ALL_CHARACTERS.filter((character) => !CORE_CHARACTERS.some((core) => core.id === character.id)).map((character) => escapeHtml(character.name)).join(', ')}.</p>
        </fieldset>
        <button type="submit" class="primary-button">Begin game setup</button>
      </form>
    </section>
  </main>`;
}

function renderSelectionControls(state: GameState, commands: Command[]): string {
  const selection = state.config.characterSelection;
  const legal = commands.filter(
    (command): command is Extract<Command, { type: 'selectCharacter' }> => command.type === 'selectCharacter',
  );
  return `<div class="control-stack">
    <p class="progress-label">Characters selected: ${state.characterOrder.length} / ${selection?.count ?? 0}</p>
    <p class="field-hint">Players select in turn order. Choose only from the legal options supplied by the engine.</p>
    <p class="field-hint">${legal.length} legal picks are shown above.</p>
  </div>`;
}

function renderBarrierControls(state: GameState, commands: Command[]): string {
  const legal = commands.filter((command): command is Extract<Command, { type: 'placeBarrier' }> => command.type === 'placeBarrier');
  if (legal.length === 0) {
    return '<p class="empty-note">No legal barrier placements remain. The engine will advance when setup is complete.</p>';
  }
  return `<div class="control-stack">
    <p class="progress-label">Barrier cap: ${state.barrierCap} · placed: ${state.barriers.length}</p>
    <p class="field-hint">${legal.length} legal segments are highlighted on the board. Choose a segment away from a crossing; crossing diagonals are separate.</p>
  </div>`;
}

function renderTradeDetails(state: GameState): string {
  const pendingTrade = state.pendingTrade;
  if (pendingTrade?.step !== 'select' || pendingTrade.cards.length === 0) return '';
  const isBargain = pendingTrade.mode === 'bargain';
  return `<section class="choice-group">
    <h4>Revealed cards</h4>
    <ul class="revealed-cards">${pendingTrade.cards.map((card) => `<li>${renderCardFace(card)}</li>`).join('')}</ul>
    <p>${isBargain ? 'Choose one to score; the other card is discarded.' : 'Choose one to keep. Returned cards are ordered from top to bottom.'}</p>
  </section>`;
}

function renderPhaseControls(state: GameState, commands: Command[]): string {
  switch (state.phase) {
    case 'selectCharacters':
      return renderSelectionControls(state, commands);
    case 'placeCharacters':
      return '';
    case 'placeBarriers':
      return renderBarrierControls(state, commands);
    case 'turn':
      return '';
    case 'activation':
      return '';
    case 'trade':
      return renderTradeDetails(state);
    case 'restore':
      return '';
    case 'gameOver':
      return '';
  }
}

function renderControlChoice(command: Command | undefined, label: string, botTurn: boolean, extraClass: string): string {
  return command && !botTurn
    ? commandButton(command, label, extraClass)
    : `<button type="button" class="command-button ${extraClass}" disabled aria-disabled="true">${escapeHtml(label)}</button>`;
}

function renderModeControl(
  commands: Command[],
  mode: BoardMode,
  label: string,
  accessibleLabel: string,
  botTurn: boolean,
  extraClass: string,
): string {
  const enabled = !botTurn && boardModes(commands).includes(mode);
  const selected = enabled && selectedBoardMode === mode;
  return `<button type="button" class="command-button ${extraClass} ${selected ? 'is-selected' : ''}" data-board-mode="${mode}" aria-label="${escapeHtml(accessibleLabel)}" aria-pressed="${selected}" ${enabled ? '' : 'disabled aria-disabled="true"'}>${escapeHtml(label)}</button>`;
}

function renderCoreControls(state: GameState, commands: Command[], botTurn: boolean): string {
  const commandChoice = (type: Command['type'], label: string) =>
    renderControlChoice(
      commands.find((candidate) => candidate.type === type),
      label,
      botTurn,
      'core-control-button',
    );
  return `<div class="core-control-row" role="group" aria-label="Core controls">
    ${renderModeControl(commands, 'move', 'Move', 'Choose Move on board', botTurn, 'core-control-button')}
    ${renderModeControl(commands, 'action', 'Action', `Choose ${actionName(state)} on board`, botTurn, 'core-control-button')}
    ${renderModeControl(commands, 'dash', 'Dash', 'Choose Dash on board', botTurn, 'core-control-button')}
    ${commandChoice('shortRest', 'Short Rest')}
    ${commandChoice('skipRestore', 'Skip Restore')}
  </div>`;
}

function renderTradeControls(state: GameState, commands: Command[], botTurn: boolean): string[] {
  const revealCommands = commands.filter(
    (command): command is Extract<Command, { type: 'merchantReveal' }> => command.type === 'merchantReveal',
  );
  const bargainCommand = commands.find((command) => command.type === 'merchantBargainStart');
  if (revealCommands.length || bargainCommand || state.pendingTrade?.step !== 'select') {
    const merchantId = state.pendingTrade?.merchantId ?? 'merchant';
    const passives = state.config.characters.find((character) => character.id === merchantId)?.passives ?? [];
    const hasTrade = passives.includes('trade') || revealCommands.length > 0;
    const hasBargain = passives.includes('bargain') || bargainCommand !== undefined;
    return [
      ...(hasTrade
        ? [1, 2, 3].map((count) =>
            renderControlChoice(
              revealCommands.find((candidate) => candidate.count === count),
              `Reveal top ${count} ${count === 1 ? 'card' : 'cards'}`,
              botTurn,
              'situational-control-button',
            ),
          )
        : []),
      ...(hasBargain
        ? [renderControlChoice(bargainCommand, 'Bargain', botTurn, 'situational-control-button')]
        : []),
    ];
  }
  const tradeCommands = commands.filter(
    (command): command is Extract<Command, { type: 'merchantTrade' }> => command.type === 'merchantTrade',
  );
  const bargainCommands = commands.filter(
    (command): command is Extract<Command, { type: 'merchantBargain' }> => command.type === 'merchantBargain',
  );
  const choices = state.pendingTrade?.mode === 'bargain' ? bargainCommands : tradeCommands;
  return choices.map((command) =>
    renderControlChoice(command, commandLabel(state, command), botTurn, 'situational-control-button'),
  );
}

function renderActionTypeControls(state: GameState, commands: Command[], botTurn: boolean): string[] {
  if (selectedBoardMode !== 'action') return [];
  return legalActionTypeOptions(state, commands).map((option) => {
    const enabled = option.enabled && !botTurn;
    const selected = selectedActionType === option.value;
    return `<button type="button" class="command-button situational-control-button ${selected ? 'is-selected' : ''}" data-action-type="${option.value}" aria-pressed="${selected}" ${enabled ? '' : 'disabled aria-disabled="true"'}>${escapeHtml(option.label)}</button>`;
  });
}

function renderLegalHeroTargetSummary(state: GameState, commands: Command[]): string {
  if (selectedBoardMode !== 'action') return '';
  if (selectedActionCharacterId !== null) {
    return `<p class="legal-hero-target-summary">Target: ${escapeHtml(characterName(state, selectedActionCharacterId))}; choose a highlighted destination.</p>`;
  }
  const actions = actionCommands(commands).filter(
    (command) =>
      (selectedActionType === null || actionTypeForCommand(state, command) === selectedActionType) &&
      (selectedCopyCharacterId === null || command.target.copyCharacterId === selectedCopyCharacterId),
  );
  const actionId = state.config.characters.find((character) => character.id === state.activation?.characterId)?.action;
  const heroIds = actionId === 'shift' && selectedCopyCharacterId === null
    ? actions.flatMap((command) =>
        typeof command.target.copyCharacterId === 'string' ? [command.target.copyCharacterId] : [],
      )
    : actions.flatMap((command) => {
        const target = actionId === 'shift' ? command.target.copiedTarget : command.target;
        if (typeof target !== 'object' || target === null || Array.isArray(target)) return [];
        const heroId = (target as Record<string, unknown>).characterId;
        return typeof heroId === 'string' ? [heroId] : [];
      });
  const uniqueIds = [...new Set(heroIds)];
  if (uniqueIds.length === 0) return '';
  const names = uniqueIds.map((id) => characterName(state, id));
  const offBoard = uniqueIds.some((id) => state.characters[id]?.pos === null);
  const label = actionId === 'shift' && selectedCopyCharacterId === null ? 'Legal source Heroes' : 'Legal Heroes';
  return `<p class="legal-hero-target-summary">${escapeHtml(`${label}: ${names.join(', ')}${offBoard ? ' (off-board targets are chosen from the roster)' : ''}.`)}</p>`;
}

function renderSituationalControls(state: GameState, commands: Command[], botTurn: boolean): string {
  const choices: string[] = [];
  if (state.phase === 'selectCharacters') {
    const selections = commands.filter(
      (command): command is Extract<Command, { type: 'selectCharacter' }> => command.type === 'selectCharacter',
    );
    choices.push(
      ...selections.map((command) =>
        renderControlChoice(command, commandLabel(state, command), botTurn, 'situational-control-button'),
      ),
    );
  } else if (state.phase === 'activation') {
    const commandChoice = (
      type: Command['type'],
      label: string,
      matches: (candidate: Command) => boolean = () => true,
    ) =>
      renderControlChoice(
        commands.find((candidate) => candidate.type === type && matches(candidate)),
        label,
        botTurn,
        'situational-control-button',
      );
    if (state.activation?.bonusMovePending) {
      choices.push(renderModeControl(commands, 'bonusMove', 'Bonus move', 'Choose bonus move on board', botTurn, 'situational-control-button'));
      choices.push(commandChoice('bonusMove', 'Decline bonus move', (candidate) => candidate.type === 'bonusMove' && candidate.to === null));
    } else if (state.activation?.choice === null) {
      choices.push(commandChoice('noAction', 'Take no Action'));
      choices.push(commandChoice('endActivation', 'End activation'));
      if (commands.some((candidate) => candidate.type === 'dash')) {
        choices.push(commandChoice('dash', 'Forfeit Dash', (candidate) => candidate.type === 'dash' && candidate.to === null));
      }
      choices.push(...renderActionTypeControls(state, commands, botTurn));
      if (
        !botTurn &&
        state.config.manualDice &&
        commands.some((candidate) => candidate.type === 'action' || (candidate.type === 'dash' && candidate.to !== null))
      ) {
        choices.push(`<label class="situational-dice-field" for="manual-roll">Physical d20 result<input id="manual-roll" type="number" min="1" max="20" step="1" value="${escapeHtml(manualRollValue)}" inputmode="numeric" /></label>`);
      }
      const legalHeroes = renderLegalHeroTargetSummary(state, commands);
      if (legalHeroes) choices.push(legalHeroes);
    } else {
      choices.push(commandChoice('endActivation', 'End activation'));
    }
  } else if (state.phase === 'trade') {
    choices.push(...renderTradeControls(state, commands, botTurn));
  }
  return choices.length
    ? `<div class="situational-control-row" role="group" aria-label="Situational choices">${choices.join('')}</div>`
    : '';
}

function renderPersistentControls(state: GameState, commands: Command[], botTurn: boolean): string {
  if (state.phase === 'gameOver') return renderFinalScoreSheet(state);
  return `<div class="persistent-controls">
    ${renderCoreControls(state, commands, botTurn)}
    ${renderSituationalControls(state, commands, botTurn)}
  </div>`;
}

function renderPromptDetail(state: GameState): string {
  const prompt = promptFor(state);
  const setupStage =
    state.phase === 'selectCharacters' ||
    state.phase === 'placeCharacters' ||
    state.phase === 'placeBarriers';
  const stageLabel =
    state.phase === 'placeCharacters'
      ? 'Place Heroes'
      : state.phase === 'placeBarriers'
        ? 'Place Barriers'
        : state.phase;
  const titleClass = setupStage ? ' class="sr-only"' : '';
  return `<section class="turn-prompt">
    <div class="eyebrow">${state.phase === 'gameOver' ? 'Final result' : `Turn ${state.turn || 'Setup'} · ${escapeHtml(stageLabel)}`}</div>
    <h2 id="turn-prompt"${titleClass}>${escapeHtml(prompt.title)}</h2>
    <p id="turn-instruction">${escapeHtml(
      state.phase !== 'gameOver' && seatForPlayer(state.config, decisionPlayerIndex(state)).controller === 'bot'
        ? 'The bot is choosing from its legal options.'
        : prompt.detail,
    )}</p>
    ${state.provisionalEnd ? '<p class="provisional-warning">The final card has been claimed; the engine is waiting for the pending Action.</p>' : ''}
    ${botControlsMarkup(state)}
  </section>`;
}

function gameInteractionFocusSelector(state: GameState): string {
  if (
    state.phase !== 'gameOver' &&
    seatForPlayer(state.config, decisionPlayerIndex(state)).controller === 'bot'
  ) {
    return '.bot-playback-controls .toolbar-button:not(:disabled)';
  }
  switch (state.phase) {
    case 'selectCharacters':
    case 'activation':
    case 'trade':
      return '#phase-controls .command-button:not(:disabled)';
    case 'placeCharacters':
    case 'placeBarriers':
    case 'turn':
    case 'restore':
      return BOARD_CHOICE_FOCUS;
    case 'gameOver':
      return '#toolbar-game';
  }
}

function renderScores(state: GameState, headingId = 'scores-title', headingClass = ''): string {
  const isTeamMatch = state.config.matchMode === 'teams';
  const currentGroup = isTeamMatch ? matchGroupIndexForPlayer(state.config, state.currentPlayer) : -1;
  const winnerIndices = new Set(state.phase === 'gameOver' ? state.result?.winners ?? [] : []);
  const headingClassAttribute = headingClass ? ` class="${headingClass}"` : '';
  const winnerMarker = (winner: boolean) =>
    winner ? '<span class="score-winner-marker">Winner</span>' : '';
  const drawCaption =
    state.phase === 'gameOver' && state.result?.winners.length === 0
      ? '<caption class="score-result-caption">Draw</caption>'
      : '';
  const rows = isTeamMatch
    ? matchStandings(state.config, state.players).map((standing) => {
        const members = standing.playerIndices.map((index) => state.players[index]!.name).join(' & ');
        const winner = standing.playerIndices.some((index) => winnerIndices.has(index));
        const active =
          state.phase !== 'placeCharacters' &&
          state.phase !== 'placeBarriers' &&
          state.phase !== 'gameOver' &&
          standing.index === currentGroup;
        return `<tr class="${active ? 'current-player' : ''}">
          <th scope="row">${escapeHtml(`${standing.label} (${members})`)}${winnerMarker(winner)}${active ? '<span class="sr-only">, current team</span>' : ''}</th>
          <td>${standing.score}</td><td>${standing.cards}</td>
        </tr>`;
      }).join('')
    : state.players
        .map(
          (player, index) =>
            `<tr class="${state.phase !== 'placeCharacters' && state.phase !== 'placeBarriers' && state.phase !== 'gameOver' && state.currentPlayer === index ? 'current-player' : ''}">
            <th scope="row">${escapeHtml(playerLabel(state, index))}${winnerMarker(winnerIndices.has(index))}${state.phase !== 'placeCharacters' && state.phase !== 'placeBarriers' && state.phase !== 'gameOver' && state.currentPlayer === index ? '<span class="sr-only">, current player</span>' : ''}</th>
              <td>${player.score}</td><td>${player.claimed.length}</td>
            </tr>`,
        )
        .join('');
  return `<section class="card score-card" aria-labelledby="${headingId}">
    <h3 id="${headingId}"${headingClassAttribute}>Scores</h3>
    <div class="table-scroll"><table>
      ${drawCaption}
      <thead><tr><th>${isTeamMatch ? 'Team' : 'Player'}</th><th>Points</th><th>Cards</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
  </section>`;
}

function renderFinalScoreSheet(state: GameState): string {
  if (!state.result) throw new Error('A completed game must include its authoritative result.');
  return `<section class="final-score-sheet" aria-label="Final score sheet">
    ${renderScores(state, 'final-score-table-title', 'sr-only')}
  </section>`;
}

function actionCheckLabel(definition: CharacterDefinition): string {
  if (!definition.action) return 'Passive only';
  if (definition.dc === undefined) return definition.action === 'shift' ? 'Variable DC' : 'No Check';
  return `DC ${definition.dc}`;
}

function renderHeroTokenBadge(name: string, instanceId: string, status: CharacterStatus = 'ready'): string {
  const art = characterTokenArt(name, status);
  if (!art) throw new Error(`Missing canonical wooden token art for "${name}".`);
  const woodTexture = carvedWoodTextureMarkup(name, 2, 2, 40, instanceId, status);
  return `<svg class="hero-token-badge status-${status}" viewBox="0 0 44 44" aria-hidden="true">
    <circle cx="22" cy="22" r="20" fill="${art.fill}" />
    ${woodTexture}
    <svg x="0" y="0" width="44" height="44" viewBox="${escapeHtml(art.viewBox)}" aria-hidden="true">
      <image href="${escapeHtml(art.href)}" x="0" y="0" width="161" height="133" preserveAspectRatio="none" filter="url(#${escapeHtml(art.filterId)})" />
    </svg>
    <circle class="hero-token-rim" cx="22" cy="22" r="19" style="stroke: ${art.rim}" />
    <circle class="piece-outline" cx="22" cy="22" r="20" />
  </svg>`;
}

function renderHeroArchetypes(reference: HeroReference): string {
  if (reference.archetype) {
    return `<span class="hero-pennant hero-pennant-${reference.archetype.toLowerCase()}">
      ${escapeHtml(reference.archetype)}
    </span>`;
  }

  const archetypes = reference.archetypes;

  if (!archetypes?.length) {
    throw new Error(`Missing archetype presentation for "${reference.name}".`);
  }

  return `<span
    class="hero-pennant-combined"
    role="img"
    aria-label="${escapeHtml(archetypes.join(', '))}"
    title="${escapeHtml(archetypes.join(', '))}"
  >
    ${archetypes.map((archetype) => `
      <span class="hero-archetype-segment hero-archetype-${archetype.toLowerCase()}" aria-hidden="true">
        ${escapeHtml(archetype.charAt(0))}
      </span>
    `).join('')}
  </span>`;
}

function restReservationDescription(state: GameState, characterId: string): string | null {
  const owner = restReservationOwner(state, characterId);
  return owner === undefined ? null : `Reserved for ${playerLabel(state, owner)} on their next turn`;
}

function renderCharacterStatus(state: GameState): string {
  return `<section class="card status-card hero-roster-card" aria-labelledby="characters-title">
    <h3 id="characters-title">Shared Heroes</h3>
    <ul class="hero-roster-list">${state.characterOrder
      .map((id) => {
        const character = state.characters[id]!;
        const definition = state.config.characters.find((candidate) => candidate.id === id);
        if (!definition) throw new Error(`Missing configured Hero "${id}" in the shared roster.`);
        const reference = heroReferenceForId(id);
        const reservationDescription = restReservationDescription(state, id);
        const reserved = character.status === 'ready' && reservationDescription !== null;
        const status = reserved ? 'RESERVED' : character.status.toUpperCase();
        const actionLabel = definition.action
          ? `Action ${actionCheckLabel(definition)}`
          : `Passive ${reference.ability}`;
        const dashDc = dashDifficultyClass(state, id);
        const reservedClass = reserved ? ' is-reserved' : '';
        const lastClaimant = state.lastClaimingCharacterId === id;
        const placing = state.phase === 'placeCharacters' && id === selectedPlacementCharacterId;
        const claimantDescriptionId = `last-claimant-roster-tooltip-${id}`;
        return `<li class="hero-roster-item status-${character.status}${reservedClass} hero-tier-${reference.tier.toLowerCase()}">
          <button
            type="button"
            class="hero-roster-select${placing ? ' placement-hero' : ''}"
            id="hero-roster-${escapeHtml(id)}"
            data-inspect-character="${escapeHtml(id)}"
            aria-pressed="${state.phase === 'placeCharacters' ? placing : inspectedCharacterId === id}"
            ${lastClaimant ? `title="${escapeHtml(LAST_CLAIMANT_TOOLTIP)}" aria-describedby="${claimantDescriptionId}"` : ''}
            aria-label="Select ${escapeHtml(reference.name)}${state.phase === 'placeCharacters' && character.pos === null ? ' for placement' : ''}, ${escapeHtml(reference.tier)}. ${escapeHtml(actionLabel)}. Dash DC ${dashDc}. Status ${status}.${reservationDescription ? ` ${escapeHtml(reservationDescription)}.` : ''}"
          >
            <span class="hero-roster-token">${renderHeroTokenBadge(reference.name, `roster-${id}`, character.status)}</span>
            <span class="hero-roster-copy">
              <span class="hero-roster-name">${escapeHtml(reference.name)}${lastClaimant ? `<span class="last-claimant-roster-badge" aria-hidden="true"><img src="${COIN_PURSE_BADGE_ART}" alt="" /></span>` : ''}</span>
              <span class="hero-roster-check">${escapeHtml(actionLabel)}</span>
              <span class="hero-roster-check">Dash DC ${dashDc}</span>
              <span class="hero-status-label" aria-label="Status: ${status}" ${reservationDescription ? `title="${escapeHtml(reservationDescription)}"` : ''}>${status}</span>
            </span>
            ${lastClaimant ? `<span class="m8-visually-hidden" id="${claimantDescriptionId}">${escapeHtml(LAST_CLAIMANT_TOOLTIP)}</span>` : ''}
          </button>
        </li>`;
      })
      .join('')}</ul>
  </section>`;
}

function referenceCharacterIds(state: GameState): string[] {
  const configuredCharacters: unknown = state.config?.characters;
  if (!Array.isArray(configuredCharacters)) return [];
  const configuredIds = configuredCharacters.flatMap((character: unknown) => {
    if (
      typeof character !== 'object' ||
      character === null ||
      !('id' in character) ||
      typeof character.id !== 'string' ||
      !KNOWN_CHARACTER_IDS.has(character.id) ||
      !('name' in character) ||
      typeof character.name !== 'string'
    ) {
      return [];
    }
    return [character.id];
  });

  const rosterOrder: unknown = state.characterOrder;
  if (!Array.isArray(rosterOrder)) return [];
  const orderedIds = rosterOrder.filter(
    (id: unknown): id is string => typeof id === 'string' && configuredIds.includes(id),
  );
  if (orderedIds.length > 0) return orderedIds;
  return rosterOrder.length === 0 ? configuredIds : [];
}

function isReferenceCharacterAvailable(state: GameState, id: string | null): id is string {
  return id !== null && referenceCharacterIds(state).includes(id);
}

function firstReferenceCharacterId(state: GameState): string | null {
  return referenceCharacterIds(state)[0] ?? null;
}

function activeReferenceCharacterId(state: GameState): string | null {
  const availableIds = referenceCharacterIds(state);
  return (
    [pointerPreviewCharacterId, focusPreviewCharacterId, inspectedCharacterId].find(
      (id): id is string => id !== null && availableIds.includes(id),
    ) ??
    availableIds[0] ??
    null
  );
}

function heroIdFromTarget(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) return null;
  const heroId = target.closest('[data-inspect-character]')?.getAttribute('data-inspect-character');
  return heroId && session && isReferenceCharacterAvailable(session.state, heroId) ? heroId : null;
}

function heroIdUnderPointer(x: number, y: number): string | null {
  const target = document.elementFromPoint(x, y);
  const directlyInspectedId = heroIdFromTarget(target);
  if (directlyInspectedId) return directlyInspectedId;
  if (!(target instanceof Element) || !target.closest('.board-svg')) return null;

  for (const wrapper of app!.querySelectorAll<SVGGElement>('.character-token-wrapper')) {
    const token = wrapper.querySelector<SVGCircleElement>('.character-token-backdrop, .character-disc');
    const inspection = wrapper.querySelector<SVGCircleElement>('[data-inspect-character]');
    if (!token || !inspection) throw new Error('Missing Hero board-token geometry.');
    const bounds = token.getBoundingClientRect();
    const distance = Math.hypot(x - (bounds.left + bounds.width / 2), y - (bounds.top + bounds.height / 2));
    if (distance > Math.min(bounds.width, bounds.height) / 2) continue;
    return heroIdFromTarget(inspection);
  }
  return null;
}

function setPointerHeroPreview(x: number, y: number): void {
  lastPointerPosition = { x, y };
  const characterId = heroIdUnderPointer(x, y);
  if (characterId === pointerPreviewCharacterId) return;
  pointerPreviewCharacterId = characterId;
  updateHeroReferencePreview();
}

function renderCharacterInfo(state: GameState, characterId: string | null = inspectedCharacterId): string {
  if (!isReferenceCharacterAvailable(state, characterId)) {
    return `<section class="card character-info-card" id="character-info" tabindex="-1" aria-live="polite">
      <h3>Hero notebook</h3><p>Select a Hero from the shared roster to view its reference card.</p>
    </section>`;
  }
  const reference = heroReferenceForId(characterId);
  const character = state.characters?.[characterId];
  const position = character?.pos === null || character?.pos === undefined ? 'not on board' : coordinateLabel(character.pos);
  const status = character?.status ?? 'unknown';
  const reservationDescription = restReservationDescription(state, characterId);
  const reserved = character?.status === 'ready' && reservationDescription !== null;
  const statusLabel = reserved ? 'RESERVED' : status.toUpperCase();
  const statusClass = character ? ` status-${character.status}${reserved ? ' is-reserved' : ''}` : '';
  const reservationAnnouncement = reservationDescription
    ? `<span class="m8-visually-hidden">${escapeHtml(reservationDescription)}</span>`
    : '';
  const lastClaimant = state.lastClaimingCharacterId === characterId;
  return `<section class="card character-info-card hero-notebook-card hero-tier-${reference.tier.toLowerCase()}${statusClass}" id="character-info" data-reference-character="${escapeHtml(characterId)}" aria-labelledby="character-info-title" aria-live="polite" aria-atomic="true">
    <div class="hero-notebook-heading">
      <div class="hero-portrait-frame">
        <img class="hero-portrait" src="${escapeHtml(reference.portraitUrl)}" alt="${escapeHtml(`${reference.name} pencil portrait`)}" />
        ${renderHeroTokenBadge(reference.name, `reference-${characterId}`, character?.status ?? 'ready')}
      </div>

      <div class="hero-notebook-identity">
        <div class="eyebrow">Hero reference</div>
        <h3 id="character-info-title">${escapeHtml(reference.name)}</h3>

        ${lastClaimant ? `<span class="selected-hero-last-claimant" role="img" aria-label="${escapeHtml(LAST_CLAIMANT_TOOLTIP)}" title="${escapeHtml(LAST_CLAIMANT_TOOLTIP)}"><img src="${COIN_PURSE_BADGE_ART}" alt="" aria-hidden="true" /><span aria-hidden="true">LAST CLAIMANT</span></span>` : ''}

        <div class="hero-identity-badges">
          <span class="hero-tier-label">${escapeHtml(reference.tier)}</span>
          ${renderHeroArchetypes(reference)}
        </div>
      </div>
    </div>

    <div class="hero-ability-heading">
      <span class="hero-ability-kind">${escapeHtml(reference.kind)}</span>
      <strong>${escapeHtml(reference.ability)}</strong>
      <span class="hero-printed-dc">${escapeHtml(reference.dc)}</span>
    </div>

    <p class="hero-rules-reminder">${escapeHtml(reference.reminder)}</p>

    <p class="hero-live-state">
      <span class="hero-status-label"
        aria-label="Status: ${escapeHtml(statusLabel)}"
        ${reservationDescription ? `title="${escapeHtml(reservationDescription)}"` : ''}>
        ${escapeHtml(statusLabel)}
      </span>
      ${reservationAnnouncement} · ${escapeHtml(position)}
    </p>
  </section>`;
}

const RENDER_KEY_ATTRIBUTES = [
  'id',
  'data-player-seat',
  'data-board-pos',
  'data-board-seg',
  'data-inspect-character',
  'data-stack-pos',
  'data-history-cursor',
  'data-render-key',
  'data-learning-action',
  'data-ui-action',
  'data-board-mode',
  'data-action-type',
  'data-setup-preset',
  'data-wood-crop',
  'data-dice3d-stage',
  'aria-labelledby',
] as const;
const RENDER_KEY_CLASSES = [
  'app-shell',
  'material-definitions',
  'app-header',
  'app-footer',
  'brand',
  'toolbar',
  'setup-page',
  'setup-card',
  'board-column',
  'board-card',
  'board-viewport',
  'board-svg',
  'coordinate-label-layer',
  'edge-layer',
  'node-dot-layer',
  'barrier-layer',
  'stack-layer',
  'blocked-position-layer',
  'character-layer',
  'ward-layer',
  'node-layer',
  'segment-target-layer',
  'roster-column',
  'inspector-column',
  'card-wells-column',
  'turn-controls-panel',
  'turn-prompt',
  'controls-card',
  'hero-roster-card',
  'card-wells',
  'card-well-list',
  'card-well-face',
  'dice-tray',
  'pieces-card',
  'character-info-card',
  'hero-notebook-card',
  'learning-panel',
  'feedback',
  'balance-profile-panel',
] as const;

function renderNodeKey(node: Node): string | null {
  if (!(node instanceof Element)) return null;
  for (const attribute of RENDER_KEY_ATTRIBUTES) {
    const value = node.getAttribute(attribute);
    if (value !== null) return `${node.namespaceURI}:${node.localName}:${attribute}:${value}`;
  }
  if (node.classList.contains('character-token-wrapper')) {
    const tokenClass = [...node.classList].find((className) => className.startsWith('token-'));
    if (tokenClass) return `character-token:${tokenClass}`;
  }
  if (node.classList.contains('hero-roster-item')) {
    const characterId = node.querySelector<HTMLElement>('[data-inspect-character]')?.dataset.inspectCharacter;
    if (characterId) return `hero-roster:${characterId}`;
  }
  if (node.classList.contains('history-step')) {
    const cursor = node.querySelector<HTMLElement>('[data-history-cursor]')?.dataset.historyCursor;
    if (cursor !== undefined) return `history-step:${cursor}`;
  }
  const stableClass = RENDER_KEY_CLASSES.find((className) => node.classList.contains(className));
  return stableClass ? `class:${stableClass}` : null;
}

function canReuseRenderNode(current: Node, desired: Node): boolean {
  if (current.nodeType !== desired.nodeType) return false;
  if (current instanceof Element && desired instanceof Element) {
    return current.namespaceURI === desired.namespaceURI && current.localName === desired.localName;
  }
  return true;
}

function updateRenderAttributes(current: Element, desired: Element): void {
  for (const attribute of Array.from(current.attributes)) {
    if (!desired.hasAttribute(attribute.name)) current.removeAttribute(attribute.name);
  }
  for (const attribute of Array.from(desired.attributes)) {
    if (current.getAttribute(attribute.name) !== attribute.value) {
      current.setAttribute(attribute.name, attribute.value);
    }
  }
}

function updateRenderControlState(current: Element, desired: Element): void {
  if (current instanceof HTMLInputElement && desired instanceof HTMLInputElement) {
    if (current.value !== desired.value) current.value = desired.value;
    if (current.checked !== desired.checked) current.checked = desired.checked;
  } else if (current instanceof HTMLTextAreaElement && desired instanceof HTMLTextAreaElement) {
    if (current.value !== desired.value) current.value = desired.value;
  } else if (current instanceof HTMLSelectElement && desired instanceof HTMLSelectElement) {
    if (current.value !== desired.value) current.value = desired.value;
  }
}

function reconcileRenderNode(current: Node, desired: Node): void {
  if (!canReuseRenderNode(current, desired)) {
    throw new Error('Cannot reconcile incompatible render nodes.');
  }
  if (current instanceof Element && desired instanceof Element) {
    updateRenderAttributes(current, desired);
    if (!current.hasAttribute('data-render-preserve-children')) {
      reconcileRenderChildren(current, desired);
    }
    updateRenderControlState(current, desired);
    return;
  }
  if (current.nodeValue !== desired.nodeValue) current.nodeValue = desired.nodeValue;
}

function reconcileRenderChildren(currentParent: Node, desiredParent: Node): void {
  const currentChildren = Array.from(currentParent.childNodes);
  const desiredChildren = Array.from(desiredParent.childNodes);
  const used = new Set<Node>();
  const nextChildren: Node[] = [];

  desiredChildren.forEach((desired, index) => {
    const desiredKey = renderNodeKey(desired);
    let current: Node | undefined;
    if (desiredKey !== null) {
      current = currentChildren.find(
        (candidate) =>
          !used.has(candidate) &&
          renderNodeKey(candidate) === desiredKey &&
          canReuseRenderNode(candidate, desired),
      );
    } else {
      const atIndex = currentChildren[index];
      if (
        atIndex &&
        !used.has(atIndex) &&
        renderNodeKey(atIndex) === null &&
        canReuseRenderNode(atIndex, desired)
      ) {
        current = atIndex;
      } else {
        current = currentChildren.find(
          (candidate) =>
            !used.has(candidate) &&
            renderNodeKey(candidate) === null &&
            canReuseRenderNode(candidate, desired),
        );
      }
    }

    if (!current) {
      nextChildren.push(desired.cloneNode(true));
      return;
    }
    used.add(current);
    reconcileRenderNode(current, desired);
    nextChildren.push(current);
  });

  for (const child of currentChildren) {
    if (!used.has(child)) currentParent.removeChild(child);
  }
  let reference = currentParent.firstChild;
  for (const child of nextChildren) {
    if (child === reference) {
      reference = reference.nextSibling;
    } else {
      currentParent.insertBefore(child, reference);
    }
  }
}

function updateHeroReferencePreview(): void {
  if (!session) return;
  const panel = app!.querySelector<HTMLElement>('#character-info');
  if (!panel) return;
  const characterId = activeReferenceCharacterId(session.state);
  if (panel.dataset.referenceCharacter === characterId) return;
  const template = document.createElement('template');
  template.innerHTML = renderCharacterInfo(session.state, characterId);
  const nextPanel = template.content.firstElementChild;
  if (!nextPanel) throw new Error('The Hero reference preview could not be rendered.');
  reconcileRenderNode(panel, nextPanel);
}

function syncFocusHeroPreview(): void {
  const characterId = heroIdFromTarget(document.activeElement);
  if (characterId === focusPreviewCharacterId) return;
  focusPreviewCharacterId = characterId;
  updateHeroReferencePreview();
}

function syncPointerHeroPreview(): void {
  if (!lastPointerPosition) return;
  const characterId = heroIdUnderPointer(lastPointerPosition.x, lastPointerPosition.y);
  if (characterId === pointerPreviewCharacterId) return;
  pointerPreviewCharacterId = characterId;
  updateHeroReferencePreview();
}

function renderDiceTray(state: GameState): string {
  const rawResult = latestDiceResult(state.log, diceSessionIdentity);
  const latest = rawResult
    ? { ...rawResult, eventId: diceEventIdentities.get(rawResult.eventIndex) ?? rawResult.eventId }
    : null;
  const presentation = currentDicePresentation();
  const rollText = latest?.roll ?? '—';
  const use3d = Boolean(latest?.roll && needsDice3dRenderer(presentation));
  const visual = latest
    ? `<div class="dice-visual ${use3d ? 'dice-visual-3d' : 'dice-visual-simple'}" ${use3d ? 'data-dice-visual' : ''}>
        <div class="dice-tray-die" aria-hidden="true">${rollText}</div>
        ${use3d
          ? `<div class="dice-3d-stage" data-dice3d-stage data-render-preserve-children data-event-id="${escapeHtml(latest.eventId)}" aria-hidden="true"></div>`
          : ''}
      </div>`
    : '';
  const result = latest
    ? `<div class="dice-tray-result">
        ${visual}
        <div class="dice-tray-outcome">
          <strong>${escapeHtml(latest.description)}</strong>
        </div>
      </div>`
    : '<p class="dice-tray-empty">No roll yet</p>';

  return `<section class="card dice-tray" data-presentation="${presentation}" data-d20-finish="${displayPreferences.d20Finish}" aria-label="Dice tray">
    <div class="dice-tray-content">
      ${result}
    </div>
  </section>`;
}

function renderStacksAndBarriers(state: GameState): string {
  return `<section class="card pieces-card" aria-labelledby="pieces-title">
    <h3 id="pieces-title">Stacks &amp; barriers</h3>
    <ul class="stack-status-list">${state.stacks
      .map((stack, index) => {
        const top = stack.cards.at(-1);
        const view = top ? cardView(top) : null;
        return `<li><strong>${escapeHtml(stackNameForIndex(index, state.config.map))}</strong><span>${coordinateLabel(stack.pos, state.config.map)} · ${stack.cards.length} ${stack.cards.length === 1 ? 'card' : 'cards'}${view ? ` · top <span class="card-${view.color}">${view.label}</span> (${view.points} pt)` : ''}</span></li>`;
      })
      .join('')}</ul>
    <p class="barrier-summary">${state.barriers.length} / 20 barriers · setup roll ${state.barrierCap}</p>
    <p class="ward-summary">${state.wards.length
      ? state.wards
          .map((ward) => `${coordinateLabel(ward.position)} until ${characterName(state, ward.creatorId)} next activates`)
          .join(' · ')
      : 'No active Ward'}</p>
    <p class="block-summary">${state.blockedPositions.length
      ? state.blockedPositions
          .map((blocked) => `${coordinateLabel(blocked.position)} until ${characterName(state, blocked.creatorId)} next activates`)
          .join(' · ')
      : 'No active Block'}</p>
    <div class="legend" aria-label="Board legend">
      <span><i class="legend-dot legal"></i>Legal destination</span>
      <span><i class="legend-dot target"></i>Legal Action target</span>
      <span><i class="legend-barrier"></i>Barrier</span>
      <span><i class="legend-ward"></i>Ward</span>
      <span><i class="legend-block"></i>Blocked intersection</span>
    </div>
  </section>`;
}

function renderCardWells(state: GameState): string {
  const wells = cardWellViews(state.stacks, state.config.map);
  return `<section class="card card-wells" aria-label="Card wells">
    <div class="card-well-list">${wells
      .map((well, index) => {
        const { position } = well;
        const marked = position !== undefined && guidanceNote && ('summary' in guidanceNote
          ? guidanceNote.summary.stacks.has(position)
          : guidanceNote.tutorial === 'scoring');
        return `<section class="card-well${marked ? ' council-emphasis' : ''}" aria-labelledby="card-well-title-${index}">
          <div class="card-well-heading">
            <span class="card-well-crest" aria-hidden="true">${stackCrestMarkup(well.name, 20, 20)}</span>
            <h4 id="card-well-title-${index}">${escapeHtml(well.name)}</h4>
          </div>
          <div class="card-well-face">
            ${well.topCard ? renderCardFace(well.topCard) : '<span class="card-well-empty">No cards</span>'}
          </div>
          <p class="card-well-count">${well.count} ${well.count === 1 ? 'card' : 'cards'}</p>
        </section>`;
      })
      .join('')}</div>
  </section>`;
}

function renderResult(state: GameState, idPrefix = ''): string {
  if (!state.result) return '';
  const report = buildGameReport(state, {
    gameNumber: 1,
    status: 'completed',
    commandCount: session?.cursor ?? 0,
  });
  const winners = report.contestants.filter((contestant) => contestant.winner);
  const winningGroups = state.config.matchMode === 'teams'
    ? matchStandings(state.config, state.players).filter((standing) =>
        standing.playerIndices.some((index) => state.result!.winners.includes(index)),
      )
    : [];
  const headline = state.config.matchMode === 'teams'
    ? report.ending.winBasis === 'sharedVictory'
      ? `Shared victory: ${winningGroups.map((standing) => standing.label).join(' & ')}`
      : `${winningGroups[0]?.label ?? 'No team'} wins`
    : report.ending.winBasis === 'sharedVictory'
      ? `Shared victory: ${winners.map((winner) => winner.name).join(' & ')}`
      : `${winners[0]?.name ?? 'No winner'} wins`;
  const contestantRows = state.config.matchMode === 'teams'
    ? matchStandings(state.config, state.players).map((standing) => {
        const members = standing.playerIndices.map((index) => report.contestants[index]!);
        const completedTurns = members.reduce((total, contestant) => total + contestant.completedTurns, 0);
        return `<tr><th scope="row">${escapeHtml(`${standing.label} (${members.map((member) => member.name).join(' & ')})`)}</th><td>${standing.score}</td><td>${standing.cards}</td><td>${completedTurns}</td><td>~${completedTurns * 30} sec</td></tr>`;
      }).join('')
    : report.contestants
        .map(
          (contestant) =>
            `<tr><th scope="row">${escapeHtml(contestant.name)}</th><td>${contestant.score}</td><td>${contestant.cardsClaimed}</td><td>${contestant.completedTurns}</td><td>~${contestant.estimatedTurnSeconds} sec</td></tr>`,
        )
        .join('');
  const characterRows = report.characters
    .map((character) => {
      const impact = character.scoringImpactHeuristic.value;
      const impactLabel =
        impact === null ? 'Not rated (0 activations)' : `${impact.toFixed(2)} points / activation`;
      const subscores = [
        ['Brutality', character.impactSubscores.brutality],
        ['Interactivity', character.impactSubscores.interactivity],
        ['Mobility', character.impactSubscores.mobility],
        ['Claim tendency', character.impactSubscores.claimTendency],
        ['Observed target rate', character.impactSubscores.observedEliminationTargetRate],
        ['Activation preference', character.impactSubscores.activationPreference],
        ['Claim conversion', character.impactSubscores.claimConversion],
        ['Activity', character.impactSubscores.activity],
        ['Movement steps / activation', character.impactSubscores.movementStepsPerActivation],
      ]
        .map(
          ([label, subscore]) => {
            if (typeof label !== 'string' || typeof subscore !== 'object' || subscore === null) {
              throw new Error('The game report contains an invalid impact subscore.');
            }
            const value = subscore.value === null ? 'not rated' : subscore.value.toFixed(2);
            return `<li><strong>${escapeHtml(label)}</strong>: ${value} (${subscore.numerator}/${subscore.denominator}; ${escapeHtml(subscore.scale)})</li>`;
          },
        )
        .join('');
      return `<tr>
        <th scope="row">${escapeHtml(character.characterName)}</th>
        <td>${character.creditedPoints}</td>
        <td>${character.activationCount}</td>
        <td>${character.abilityUseCount}</td>
        <td>${character.eliminationsCaused}</td>
        <td>${character.eliminationsSuffered}</td>
        <td>${character.restorationCount}</td>
        <td>${character.revivalsEnacted}</td>
        <td>${character.movementCount}</td>
        <td>${character.cardStackInteractionCount}</td>
        <td>${character.barrierInteractionCount}</td>
        <td>${character.successfulAbilityCheckCount}:${character.failedAbilityCheckCount}</td>
        <td>${character.interactionEventParticipationCount}</td>
        <td>${character.successfulClaimCount} / ${character.claimOpportunityCount}</td>
        <td>${impactLabel}</td>
        <td><ul class="impact-subscore-list">${subscores}</ul></td>
      </tr>`;
    })
    .join('');
  const matrixTokenIds = report.eliminationMatrix.tokenIds;
  const matrixHeaders = matrixTokenIds
    .map((id) => `<th scope="col">${escapeHtml(characterName(state, id))}</th>`)
    .join('');
  const matrixRows = matrixTokenIds
    .map((attackerId) => {
      const cells = matrixTokenIds
        .map((victimId) => {
          const cell = report.eliminationMatrix.cells.find(
            (candidate) =>
              candidate.attackerCharacterId === attackerId && candidate.victimCharacterId === victimId,
          );
          if (!cell) throw new Error(`The elimination matrix is missing ${attackerId} -> ${victimId}.`);
          return `<td>${cell.eliminationCount} / ${cell.appearancePairSamples}</td>`;
        })
        .join('');
      return `<tr><th scope="row">${escapeHtml(characterName(state, attackerId))}</th>${cells}</tr>`;
    })
    .join('');
  return `<section class="result-card" aria-labelledby="${idPrefix}result-title">
    <div class="eyebrow">Game complete</div>
    <h3 id="${idPrefix}result-title">${escapeHtml(headline)}</h3>
    <p>${escapeHtml(report.ending.reasonDescription)}</p>
    <p class="game-report-outcome">${escapeHtml(report.ending.outcomeDetail)}</p>
    <h4>Contestant turns and estimated time</h4>
    <div class="table-scroll"><table class="game-report-table">
      <thead><tr><th>${state.config.matchMode === 'teams' ? 'Team' : 'Contestant'}</th><th>Score</th><th>Cards</th><th>Completed turns</th><th>Estimated time</th></tr></thead>
      <tbody>${contestantRows}</tbody>
    </table></div>
    <h4>Action and movement counts</h4>
    <div class="table-scroll"><table class="game-report-table">
      <thead><tr><th>Skipped Actions</th><th>Short Rests</th><th>Normal Move forfeits</th><th>Dashes taken</th></tr></thead>
      <tbody><tr><td>${report.actionCounts.skippedActions}</td><td>${report.actionCounts.shortRests}</td><td>${report.actionCounts.normalMovesForfeited}</td><td>${report.actionCounts.dashesTaken}</td></tr></tbody>
    </table></div>
    <h4>Character contributions</h4>
    <p class="game-report-note">Each listed token is one selected appearance sample. Subscores show numerator/denominator and scale; zero denominators are not rated. Ability checks show success:failure.</p>
    <div class="table-scroll"><table class="game-report-table character-report-table">
      <thead><tr><th>Character</th><th>Credited points</th><th>Activations</th><th>Action ability uses</th><th>Elims caused</th><th>Elims suffered</th><th>Restorations received</th><th>Revive/Undeath returns enacted</th><th>Movement events</th><th>Card-stack interactions</th><th>Barrier interactions</th><th>Ability checks (success:failure)</th><th>Interaction events</th><th>Claims / eligible moves</th><th>Scoring impact heuristic</th><th>Descriptive impact subscores</th></tr></thead>
      <tbody>${characterRows}</tbody>
    </table></div>
    <details class="elimination-matrix-details">
      <summary>Attacker-to-victim elimination matrix (rows are attackers)</summary>
      <div class="table-scroll"><table class="game-report-table elimination-matrix-table">
        <caption>Elimination count / game appearances in which both token types were selected</caption>
        <thead><tr><th>Attacker</th>${matrixHeaders}</tr></thead>
        <tbody>${matrixRows}</tbody>
      </table></div>
    </details>
    <p class="game-report-note">Estimated time is completed turns × 30 seconds; it is not measured. Activation preference uses selected appearances as eligible at game start. Claim conversion is scored Claim/Trade events per activation. Activity counts Action ability attempts per activation, excluding Dash, Short Rest, and no-Action choices. Movement steps count each completed movement event once, not each board segment. Normal Move forfeits count completed activations without a normal Move command; Dashes taken count attempts, including failed checks but excluding forfeits. Restorations received count Restore-stage events; Revive/Undeath returns are attributed to the acting Hero. Card-stack interactions count Deceive, Destroy, and Merchant Trade/Bargain reveals once per action; claims are excluded. Barrier interactions count Reshape placements and removals. Ability-check ratios include Action and Dash checks; natural 20 succeeds and natural 1 fails. Interactivity counts direct character-target Action checks and attributed eliminations. The observed elimination-target rate describes past outcomes, not prediction. Scoring impact is credited points ÷ activations; these heuristics are not objective character strength.</p>
  </section>`;
}

function boardInstruction(state: GameState, commands: Command[]): string {
  if (commands.some((command) => command.type === 'bonusMove')) {
    return 'Critical success! Choose a highlighted bonus destination or decline the move.';
  }
  if (!boardModes(commands).includes(selectedBoardMode)) {
    if (commands.some((command) => command.type === 'endActivation')) return 'End the activation in Game controls.';
    return 'Choose an available option in Game controls.';
  }
  if (selectedBoardMode === 'move') {
    return 'Choose a highlighted destination, or another available option in Game controls.';
  }
  if (selectedBoardMode === 'dash') {
    const characterId = state.activation?.characterId ?? '';
    const character = state.config.characters.find((candidate) => candidate.id === characterId);
    const dc = dashDifficultyClass(state, characterId);
    const stride = character?.passives?.includes('stride') ? '; Stride can enhance only Dash' : '';
    return `Choose a highlighted Dash destination, then roll a d20 against DC ${dc}${stride}. You can also forfeit Dash.`;
  }
  const actionTypes = legalActionTypeOptions(state, commands);
  if (selectedBoardMode === 'action' && actionTypes.length > 0 && selectedActionType === null) {
    return `Choose ${actionTypes.map((option) => option.label).join(' or ')} in the controls, then select a highlighted board choice.`;
  }
  if (selectedActionType === 'pilfer') {
    return selectedPilferSourceStackPos === null
      ? 'Select a highlighted stack as the Pilfer source.'
      : 'Select a highlighted destination stack for Pilfer.';
  }
  if (actionName(state) === 'Shift' && selectedCopyCharacterId === null) {
    return 'Select a highlighted in-play character whose Action Shift can copy.';
  }
  if (actionName(state) === 'Shift' && selectedCopyCharacterId !== null) {
    return 'Select one of the copied Action’s highlighted targets or destinations.';
  }
  if (selectedActionCharacterId) {
    return `Choose a highlighted destination for ${characterName(state, selectedActionCharacterId)} before rolling.`;
  }
  if (boardSegmentsForRender.size > 0) return 'Select a highlighted legal Action segment.';
  if (boardPositionsForRender.size > 0) return 'Select a highlighted Action target on the board.';
  return 'Select an eligible Hero from the roster when the target is off the board, or choose a highlighted Action target.';
}

function renderGame(): string {
  const state = session!.state;
  if (!isReferenceCharacterAvailable(state, inspectedCharacterId)) {
    inspectedCharacterId = firstReferenceCharacterId(state);
    if (inspectedCharacterId) announceSelectedHero(state, inspectedCharacterId);
  }
  commandsForRender = legalCommands(state);
  const botTurn =
    state.phase !== 'gameOver' &&
    seatForPlayer(state.config, decisionPlayerIndex(state)).controller === 'bot';
  prepareBoardSelections(state, botTurn ? [] : commandsForRender);
  const phaseControls = botTurn ? '' : renderPhaseControls(state, commandsForRender);
  const board = renderBoard(state);
  const lesson = guidanceNote && 'tutorial' in guidanceNote ? guidanceNote.tutorial : '';
  const regions = onboarding.focusDimming
    ? focusRegions(guidanceNote ?? { phase: state.phase, humanDecision: !botTurn }).join(' ')
    : '';
  const emphasizeDice = lesson === 'barriers' || lesson === 'criticalSuccess' || lesson === 'criticalFailure' ||
    Boolean(guidanceNote && 'summary' in guidanceNote && guidanceNote.summary.rolled);

  return `<main class="game-layout" id="game-root" data-phase="${state.phase}" data-lesson="${lesson}" data-emphasize-dice="${emphasizeDice}"${regions ? ` data-focus-regions="${regions}"` : ''}>
    <section class="board-column" aria-label="Game board">
      <section class="card board-card">
        <div class="board-viewport" role="group" aria-label="Board interaction" aria-describedby="turn-instruction board-instruction" tabindex="-1">${board}</div>
        <p class="board-help sr-only" id="board-instruction">Use arrow keys to browse highlighted board choices, then Enter or Space to select. Action types and setup options appear in Game controls.</p>
      </section>
    </section>
    <section class="turn-controls-panel" aria-label="Turn information and game controls">
      ${renderPromptDetail(state)}
      <section class="controls-card" aria-labelledby="controls-title">
        <h3 id="controls-title" class="sr-only">Game controls</h3>
        <div id="phase-controls">
          ${renderPersistentControls(state, commandsForRender, botTurn)}
          ${phaseControls ? `<details class="phase-extra-controls"><summary>More legal choices and details</summary><div class="phase-extra-controls-content">${phaseControls}</div></details>` : ''}
        </div>
      </section>
      ${renderCompactSummary()}
    </section>
    <aside class="roster-column" aria-label="Shared character roster">
      ${renderCharacterStatus(state)}
    </aside>
    <aside class="inspector-column" aria-label="Selected Hero details and game information">
      ${renderCharacterInfo(state, activeReferenceCharacterId(state))}
      ${renderDiceTray(state)}
      ${displayPreferences.showStacksAndBarriers ? renderStacksAndBarriers(state) : ''}
    </aside>
    <aside class="card-wells-column" aria-label="Pictorial card wells">
      ${renderCardWells(state)}
    </aside>
  </main>`;
}

function announceSelectedHero(state: GameState, id: string): void {
  const definition = state.config.characters.find((character) => character.id === id);
  if (!definition) throw new Error(`Cannot announce unconfigured Hero "${id}".`);
  const reference = heroReferenceForId(id);
  const character = state.characters[id];
  if (!character) throw new Error(`Cannot announce missing Hero state "${id}".`);
  let announcement = document.querySelector<HTMLElement>('#hero-selection-announcement');
  if (!announcement) {
    announcement = document.createElement('div');
    announcement.id = 'hero-selection-announcement';
    announcement.className = 'm8-visually-hidden';
    announcement.setAttribute('role', 'status');
    announcement.setAttribute('aria-live', 'polite');
    announcement.setAttribute('aria-atomic', 'true');
    document.body.append(announcement);
  }
  const action = definition.action
    ? `Action ${actionCheckLabel(definition)}`
    : `Passive ${reference.ability}`;
  announcement.textContent = `Selected ${reference.name}, ${reference.tier}. ${action}. Dash DC ${dashDifficultyClass(state, id)}. Status ${character.status.toUpperCase()}.`;
}

function balanceProgressText(): string {
  const profiles = profilesForSuite(balanceProfileRun.suite);
  const suiteName = balanceProfileRun.suite === 'baseline-regression' ? 'baseline regression' : 'balance profiles';
  switch (balanceProfileRun.phase) {
    case 'idle':
      return `Run the reproducible ${suiteName}. Completed reports stay in memory until you export them or reload the page.`;
    case 'running': {
      const profile = profiles.find(({ id }) => id === balanceProfileRun.activeProfileId);
      return profile
        ? `Profile ${balanceProfileRun.profileIndex} of ${profiles.length}: ${profile.label}, game ${balanceProfileRun.gamesCompleted} of ${balanceProfileRun.gamesTotal}.`
        : balanceProfileRun.completed.length
          ? `${balanceProfileRun.completed.length} of ${profiles.length} profiles complete. Starting the next profile.`
          : `Starting the ${suiteName} run.`;
    }
    case 'cancelling':
      return `Cancelling after the current game. ${balanceProfileRun.completed.length} complete ${balanceProfileRun.completed.length === 1 ? 'profile is' : 'profiles are'} retained.`;
    case 'cancelled':
      return `Run cancelled during profile ${balanceProfileRun.profileIndex} after ${balanceProfileRun.gamesCompleted} games in it. ${balanceProfileRun.completed.length} complete ${balanceProfileRun.completed.length === 1 ? 'profile is' : 'profiles are'} retained for export.`;
    case 'complete':
      return `All ${balanceProfileRun.completed.length} ${suiteName} profiles are complete and ready to export.`;
    case 'error':
      return `Profile run stopped with an error. ${balanceProfileRun.completed.length} complete ${balanceProfileRun.completed.length === 1 ? 'profile is' : 'profiles are'} retained for export. ${balanceProfileRun.error ?? ''}`;
  }
}

function balanceGamesCompleted(): number {
  const completedPriorProfiles = balanceProfileRun.completed.reduce(
    (total, { report }) => total + report.config.games,
    0,
  );
  return completedPriorProfiles + balanceProfileRun.gamesCompleted;
}

function renderBalanceProfileContent(): string {
  const suite = balanceProfileRun.suite;
  const profiles = profilesForSuite(suite);
  const isBaselineRegression = suite === 'baseline-regression';
  const totalGames = profiles.reduce((total, profile) => total + profile.options.games, 0);
  const isRunning = balanceProfileRun.phase === 'running' || balanceProfileRun.phase === 'cancelling';
  return `<div class="balance-profile-panel" id="balance-profile-content">
    <p>${isBaselineRegression
      ? 'Run 100 games for each page-8 format: Fast Game (2 players, 6 Heroes, 5 cards per stack), Standard Game (4 players, 9 Heroes, 10 cards per stack), and Epic Game (6 players, 12 Heroes, 15 cards per stack). All three use the Mixed Hero pool and seeded setup. Plan ahead bots, standard report pipeline, and local-only handling match the balance runner.'
      : 'Run the named M11 screening profiles locally. They are bot-only probes, not balance recommendations.'} The ${totalGames} scheduled games may take a long time; keep this page open.</p>
    <p id="balance-run-status" role="status" aria-live="polite" aria-atomic="true">${escapeHtml(balanceProgressText())}</p>
    <label class="balance-progress-label" for="balance-progress">Games processed</label>
    <progress id="balance-progress" max="${totalGames}" value="${balanceGamesCompleted()}"></progress>
    <p class="balance-progress-count">${balanceGamesCompleted()} of ${totalGames} scheduled games · ${balanceProfileRun.completed.length} of ${profiles.length} profiles complete</p>
    ${balanceProfileRun.completed.length
      ? `<h3>Completed profile reports</h3><ol class="balance-profile-results">${balanceProfileRun.completed
          .map(({ profile, report }) => `<li><strong>${escapeHtml(profile.label)}</strong> · ${escapeHtml(profile.id)} · ${report.summary.completedGames} completed, ${report.summary.unfinishedGames} unfinished of ${report.summary.gameSamples}; engine ${escapeHtml(report.engineVersion)}, ruleset ${escapeHtml(report.playtestRuleset.version)}, rulebook ${escapeHtml(report.rulebookCommit)}</li>`)
          .join('')}</ol>`
      : '<p class="empty-note">No complete profile reports yet.</p>'}
    ${balanceProfileRun.exportMessage ? `<p>${escapeHtml(balanceProfileRun.exportMessage)}</p>` : ''}
    <div class="balance-profile-actions">
      ${isRunning
        ? `<button id="balance-cancel" type="button" class="toolbar-button" data-ui-action="cancel-balance-profiles" aria-label="Cancel balance profile run" ${balanceProfileRun.phase === 'cancelling' ? 'disabled' : ''}>${balanceProfileRun.phase === 'cancelling' ? 'Cancelling…' : 'Cancel run'}</button>`
        : `<button id="balance-run" type="button" class="toolbar-button" data-ui-action="${isBaselineRegression ? 'run-baseline-regression' : 'run-balance-profiles'}">${isBaselineRegression ? (balanceProfileRun.phase === 'idle' ? 'Run baseline regression' : 'Run baseline regression again') : (balanceProfileRun.phase === 'idle' ? 'Run profiles' : 'Run profiles again')}</button>`}
      <button id="balance-export" type="button" class="toolbar-button" data-ui-action="export-balance-profiles" ${balanceProfileRun.completed.length === 0 ? 'disabled' : ''}>Export completed reports</button>
    </div>
    <p class="game-report-note">Each report records its actual options, seed range, engine/rulebook/ruleset stamps, and per-game cap outcomes. No data is uploaded; export is a local download you start.</p>
  </div>`;
}

function updateBalanceProfilePanel(): void {
  const content = document.querySelector<HTMLElement>('#balance-profile-content');
  if (!content) return;
  const focusedElement =
    document.activeElement instanceof HTMLElement && content.contains(document.activeElement)
      ? document.activeElement
      : null;
  const focusedId = focusedElement?.id ?? null;
  const template = document.createElement('template');
  template.innerHTML = renderBalanceProfileContent();
  const nextContent = template.content.firstElementChild;
  if (!nextContent) throw new Error('The balance profile panel could not be rendered.');
  reconcileRenderNode(content, nextContent);
  if (focusedElement && document.activeElement === focusedElement &&
      !(focusedElement instanceof HTMLButtonElement && focusedElement.disabled)) return;
  if (focusedId) {
    const replacement = document.getElementById(focusedId);
    if (
      replacement &&
      replacement !== document.activeElement &&
      !(replacement instanceof HTMLButtonElement && replacement.disabled)
    ) replacement.focus();
    else document.querySelector<HTMLElement>('#learning-panel-title')?.focus();
  }
}

function updateBalanceProgress(response: Extract<BalanceProfileWorkerResponse, { type: 'progress' }>): void {
  balanceProfileRun.activeProfileId = response.profileId;
  balanceProfileRun.profileIndex = response.profileIndex;
  balanceProfileRun.gamesCompleted = response.gamesCompleted;
  balanceProfileRun.gamesTotal = response.gamesTotal;
  const status = document.querySelector<HTMLElement>('#balance-run-status');
  if (status) status.textContent = balanceProgressText();
  const progress = document.querySelector<HTMLProgressElement>('#balance-progress');
  if (progress) progress.value = balanceGamesCompleted();
  const count = document.querySelector<HTMLElement>('.balance-progress-count');
  if (count) {
    const profiles = profilesForSuite(balanceProfileRun.suite);
    const total = profiles.reduce((sum, profile) => sum + profile.options.games, 0);
    count.textContent = `${balanceGamesCompleted()} of ${total} scheduled games · ${balanceProfileRun.completed.length} of ${profiles.length} profiles complete`;
  }
}

function handleBalanceProfileMessage(response: BalanceProfileWorkerResponse): void {
  switch (response.type) {
    case 'progress':
      updateBalanceProgress(response);
      return;
    case 'profile-complete':
      balanceProfileRun.completed.push({ profile: response.profile, report: response.report });
      balanceProfileRun.exportMessage = null;
      balanceProfileRun.gamesCompleted = 0;
      balanceProfileRun.activeProfileId = null;
      updateBalanceProfilePanel();
      return;
    case 'complete':
      balanceProfileRun.phase = 'complete';
      balanceProfileRun.gamesCompleted = 0;
      profileWorker?.terminate();
      profileWorker = null;
      updateBalanceProfilePanel();
      return;
    case 'cancelled':
      balanceProfileRun.activeProfileId = response.profileId;
      balanceProfileRun.profileIndex = response.profileIndex;
      balanceProfileRun.gamesCompleted = response.gamesCompleted;
      balanceProfileRun.gamesTotal = response.gamesTotal;
      balanceProfileRun.phase = 'cancelled';
      profileWorker?.terminate();
      profileWorker = null;
      updateBalanceProfilePanel();
      return;
    case 'error':
      balanceProfileRun.phase = 'error';
      balanceProfileRun.error = response.message;
      profileWorker?.terminate();
      profileWorker = null;
      updateBalanceProfilePanel();
      return;
  }
}

function failBalanceProfileRun(message: string): void {
  balanceProfileRun.phase = 'error';
  balanceProfileRun.error = message;
  profileWorker?.terminate();
  profileWorker = null;
  updateBalanceProfilePanel();
}

function startBalanceProfileRun(suite: BalanceProfileSuite): void {
  if (profileWorker) throw new Error('A balance profile run is already active.');
  if (
    balanceProfileRun.completed.length > 0 &&
    balanceProfileRun.exportedProfileCount < balanceProfileRun.completed.length &&
    !window.confirm('Start a new run and discard the current unexported profile reports?')
  ) {
    return;
  }
  const profiles = profilesForSuite(suite);
  balanceProfileRun = {
    suite,
    phase: 'running',
    completed: [],
    activeProfileId: null,
    profileIndex: 0,
    gamesCompleted: 0,
    gamesTotal: profiles.reduce((total, profile) => total + profile.options.games, 0),
    error: null,
    exportMessage: null,
    exportedProfileCount: 0,
  };
  activeLearningPanel = suite === 'baseline-regression' ? 'baseline-regression' : 'balance';
  try {
    profileWorker = new Worker(new URL('../simulation/profile-worker.ts', import.meta.url), { type: 'module' });
    profileWorker.onmessage = (event: MessageEvent<BalanceProfileWorkerResponse>) => handleBalanceProfileMessage(event.data);
    profileWorker.onerror = (event: ErrorEvent) => {
      failBalanceProfileRun(event.message || 'The balance profile worker could not run.');
    };
    profileWorker.onmessageerror = () => failBalanceProfileRun('The balance profile worker sent an unreadable message.');
    render({ focus: '#learning-panel-title' });
    const request: BalanceProfileWorkerRequest = { type: 'start', suite };
    profileWorker.postMessage(request);
  } catch (error) {
    profileWorker?.terminate();
    profileWorker = null;
    balanceProfileRun.phase = 'error';
    balanceProfileRun.error = error instanceof Error ? error.message : 'The balance profile runner could not start.';
    render({ focus: '#learning-panel-title' });
  }
}

function cancelBalanceProfileRun(): void {
  if (!profileWorker || balanceProfileRun.phase !== 'running') return;
  balanceProfileRun.phase = 'cancelling';
  const request: BalanceProfileWorkerRequest = { type: 'cancel' };
  profileWorker.postMessage(request);
  const status = document.querySelector<HTMLElement>('#balance-run-status');
  if (status) status.textContent = balanceProgressText();
  updateBalanceProfilePanel();
}

function exportBalanceProfileResults(): void {
  if (balanceProfileRun.completed.length === 0) {
    throw new Error('Complete at least one balance profile before exporting reports.');
  }
  const profiles = profilesForSuite(balanceProfileRun.suite);
  const isBaselineRegression = balanceProfileRun.suite === 'baseline-regression';
  const bundle = {
    format: isBaselineRegression ? 'crossroads-baseline-regression-run' : 'crossroads-balance-validation-run',
    schemaVersion: 1,
    suite: balanceProfileRun.suite,
    status: balanceProfileRun.phase,
    profilesExpected: profiles.length,
    profilesCompleted: balanceProfileRun.completed.map(({ profile, report }) => ({
      id: profile.id,
      label: profile.label,
      question: profile.question,
      options: profile.options,
      report,
    })),
  };
  const blob = new Blob([`${JSON.stringify(bundle, null, 2)}\n`], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${isBaselineRegression ? 'crossroads-baseline-regression' : 'crossroads-balance-profiles'}-${bundle.profilesCompleted.length}-of-${bundle.profilesExpected}.json`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  balanceProfileRun.exportedProfileCount = balanceProfileRun.completed.length;
  balanceProfileRun.exportMessage = 'The local report download was started.';
  updateBalanceProfilePanel();
}

function renderSettingsContent(): string {
  return `<div class="settings-panel">
    <p>These preferences affect only this app in this browser. They are stored locally and are not included in game saves, replay exports, or simulation reports.</p>
    <fieldset class="settings-group">
      <legend>Display</legend>
      <label class="setting-field" for="settings-text-size">
        <span>Interface text size</span>
        <select id="settings-text-size">
          <option value="standard" ${displayPreferences.textSize === 'standard' ? 'selected' : ''}>Standard</option>
          <option value="large" ${displayPreferences.textSize === 'large' ? 'selected' : ''}>Large (125%)</option>
        </select>
      </label>
      <label class="setting-field" for="settings-dice-presentation">
        <span>Dice presentation</span>
        <select id="settings-dice-presentation">
          <option value="auto" ${displayPreferences.dicePresentation === 'auto' ? 'selected' : ''}>Automatic</option>
          <option value="animated3d" ${displayPreferences.dicePresentation === 'animated3d' ? 'selected' : ''}>Animated 3D</option>
          <option value="static3d" ${displayPreferences.dicePresentation === 'static3d' ? 'selected' : ''}>Static 3D</option>
          <option value="simple" ${displayPreferences.dicePresentation === 'simple' ? 'selected' : ''}>Simple</option>
        </select>
      </label>
      <label class="setting-field" for="settings-d20-finish">
        <span>3D die material</span>
        <select id="settings-d20-finish">
          <option value="brass" ${displayPreferences.d20Finish === 'brass' ? 'selected' : ''}>Antique brass</option>
          <option value="blueMarble" ${displayPreferences.d20Finish === 'blueMarble' ? 'selected' : ''}>Blue and white marble</option>
          <option value="orangeResin" ${displayPreferences.d20Finish === 'orangeResin' ? 'selected' : ''}>Orange and red resin</option>
        </select>
      </label>
      <p class="setting-hint">Automatic uses Simple for bot-only games and Animated 3D otherwise. Reduced Motion and replay browsing use Static 3D where applicable.</p>
      <p class="setting-hint">The material applies to both 3D presentations; Simple keeps the existing numbered die.</p>
      <label class="setting-checkbox" for="settings-reduced-motion">
        <input id="settings-reduced-motion" type="checkbox" ${displayPreferences.reducedMotion ? 'checked' : ''} />
        <span>Reduce interface motion</span>
      </label>
      <label class="setting-checkbox" for="settings-show-stacks-and-barriers">
        <input id="settings-show-stacks-and-barriers" type="checkbox" ${displayPreferences.showStacksAndBarriers ? 'checked' : ''} />
        <span>Show Stacks &amp; barriers panel</span>
      </label>
    </fieldset>
    <fieldset class="settings-group">
      <legend>Bot autoplay</legend>
      <label class="setting-field" for="settings-bot-speed">
        <span>Bot speed</span>
        <select id="settings-bot-speed">
          ${BOT_SPEED_OPTIONS.map(({ value, label }) => `<option value="${value}" ${displayPreferences.botSpeedMs === value ? 'selected' : ''}>${label}</option>`).join('')}
        </select>
      </label>
    </fieldset>
    <fieldset class="settings-group">
      <legend>Learning and explanations</legend>
      <label class="setting-checkbox">
        <input id="settings-onboarding" type="checkbox" ${onboarding.enabled ? 'checked' : ''} />
        <span>Show contextual tutorials</span>
      </label>
      <label class="setting-checkbox">
        <input id="settings-focus-dimming" type="checkbox" ${onboarding.focusDimming ? 'checked' : ''} />
        <span>Dim unrelated controls during guidance and setup</span>
      </label>
      <p class="setting-hint">Greys out panels that are not needed for the current step. Dimmed controls still work and brighten when focused.</p>
      <label class="setting-field">
        <span>The Opponent's Play</span>
        <select id="settings-bot-explanations">
          ${BOT_EXPLANATION_MODES.map((mode) => `<option value="${mode}" ${onboarding.botMode === mode ? 'selected' : ''}>${mode[0]!.toUpperCase()}${mode.slice(1)}</option>`).join('')}
        </select>
      </label>
      <p class="setting-hint">Guided pauses at the end of a bot turn. Compact shows a brief note without pausing. Off leaves the events in the game log. Bot-only games do not show explanations.</p>
      <label class="setting-field">
        <span>Compact notification duration</span>
        <select id="settings-compact-duration">
          ${COMPACT_DURATIONS.map((ms) => `<option value="${ms}" ${onboarding.compactMs === ms ? 'selected' : ''}>${ms / 1000} seconds</option>`).join('')}
        </select>
      </label>
    </fieldset>
    <section class="settings-group" aria-labelledby="setup-preferences-title">
      <h3 id="setup-preferences-title">Game setup</h3>
      <p>Seat controllers, bot strategies, character selection, and manual or seeded dice are set in the existing game setup form.</p>
      <button type="button" class="toolbar-button settings-setup-button" data-ui-action="new">Open game setup</button>
    </section>
    <section class="settings-group" aria-labelledby="local-data-title">
      <h3 id="local-data-title">Local game data</h3>
      <p>Replay import and export remain local to this browser. Export downloads a file only when you choose it, and imported files are read locally. Nothing is uploaded.</p>
    </section>
  </div>`;
}

function renderLearningPanel(): string {
  if (!activeLearningPanel) return '';

  const details: Record<LearningPanelName, { title: string; eyebrow: string }> = {
    tutorial: { title: 'Tutorial game', eyebrow: 'Contextual guides' },
    rules: { title: 'Rules', eyebrow: 'Pinned rules reference' },
    stats: { title: 'Scores', eyebrow: 'Live scoreboard' },
    report: { title: 'Report', eyebrow: 'Completed-game report' },
    replay: { title: 'Replay game', eyebrow: 'Browse deterministic command history' },
    history: { title: 'Game log', eyebrow: 'Events and command cursor' },
    balance: { title: 'Balance profiles', eyebrow: 'Local M11 screening runs' },
    'baseline-regression': { title: 'Baseline regression', eyebrow: 'Rulebook page 9 game formats' },
    settings: { title: 'Settings', eyebrow: 'Local display preferences and game setup' },
  };
  const { title, eyebrow } = details[activeLearningPanel];
  const content = activeLearningPanel === 'balance' || activeLearningPanel === 'baseline-regression'
    ? renderBalanceProfileContent()
    : activeLearningPanel === 'settings'
      ? renderSettingsContent()
    : activeLearningPanel === 'tutorial'
      ? `<p>Open any guide at any time, even with automatic tutorials turned off.</p>
      <div class="tutorial-links">${TUTORIAL_IDS.map((id) => `<button type="button" class="toolbar-button" data-tutorial="${id}">${escapeHtml(tutorialContent(id).title)}</button>`).join('')}</div>`
    : activeLearningPanel === 'rules'
      ? `<p class="rules-revision"><strong>Pinned rulebook source:</strong> ${escapeHtml(RULEBOOK.path)} · commit <code>${escapeHtml(RULEBOOK.commit)}</code></p>
        <p class="rules-version"><strong>Current ruleset:</strong> ${escapeHtml(PLAYTEST_RULESET.id)} ${escapeHtml(PLAYTEST_RULESET.version)} <span class="experimental-label">Experimental playtest rules</span></p>
        <p>The pinned rulebook is the baseline. These versioned experimental amendments are the current playtest differences:</p>
        <ul class="experimental-amendments">${PLAYTEST_RULESET.amendments
          .map(({ description }) => `<li>${escapeHtml(description)}</li>`)
          .join('')}</ul>
        <details class="rules-reference-details">
          <summary>Action reference</summary>
          <ul>${Object.values(ACTION_REFERENCE)
            .sort((left, right) => left.name.localeCompare(right.name))
            .map(({ name, description }) => `<li><strong>${escapeHtml(name)}:</strong> ${escapeHtml(description)}</li>`)
            .join('')}</ul>
        </details>
        <details class="rules-reference-details">
          <summary>Passive reference</summary>
          <ul>${Object.values(PASSIVE_REFERENCE)
            .sort((left, right) => left.name.localeCompare(right.name))
            .map(({ name, description }) => `<li><strong>${escapeHtml(name)}:</strong> ${escapeHtml(description)}</li>`)
            .join('')}</ul>
        </details>`
      : activeLearningPanel === 'stats'
        ? !session
          ? '<p class="empty-note">Start a game to view live scores.</p>'
          : renderScores(session.state, 'stats-scores-title')
        : activeLearningPanel === 'report'
          ? !session
            ? '<p class="empty-note">Start a game to view its completed-game report.</p>'
            : renderResult(session.state, 'report-') || '<p class="empty-note">The completed-game report will appear here when the game ends.</p>'
        : activeLearningPanel === 'replay'
          ? !session
            ? '<p class="empty-note">Start or import a replay game to browse its command history.</p>'
            : `<div class="replay-panel">
                <p>Browse this versioned replay with the command slider or step controls. Use Game &gt; Export and Game &gt; Import to work with a replay file.</p>
                <label class="replay-cursor-label" for="replay-cursor">Replay position</label>
                <input id="replay-cursor" type="range" min="0" max="${Math.max(session.commands.length, 1)}" value="${session.cursor}" aria-valuetext="Command ${session.cursor} of ${session.commands.length}" ${session.commands.length === 0 ? 'disabled' : ''} />
                <output class="replay-cursor-output" for="replay-cursor">Command ${session.cursor} of ${session.commands.length}${session.cursor > 0 ? ` · ${escapeHtml(historyCommandLabel(session.state, session.commands[session.cursor - 1]!))}` : ' · starting state'}</output>
                <div class="replay-step-controls">
                  <button id="replay-back" type="button" class="toolbar-button" data-ui-action="replay-back" ${session.cursor === 0 ? 'disabled' : ''}>Previous command</button>
                  <button id="replay-next" type="button" class="toolbar-button" data-ui-action="replay-next" ${session.cursor >= session.commands.length ? 'disabled' : ''}>Next command</button>
                </div>
              </div>`
          : !session
            ? '<p class="empty-note">Start a game to browse its event and command history.</p>'
            : `<div class="history-panel">
                <p>Select a command to move the existing history cursor. Events shown under each command come from deterministic engine replay.</p>
                <ol class="history-command-list" aria-label="Command and event history">
                  <li class="history-step ${session.cursor === 0 ? 'is-current' : ''}">
                    <button id="history-entry-0" type="button" data-history-cursor="0" ${session.cursor === 0 ? 'aria-current="step"' : ''}>
                      <strong>Starting state</strong><span>Command cursor 0</span>
                    </button>
                  </li>
                  ${commandHistorySteps(session)
                    .map((step) => {
                      const command = session!.commands[step.cursor - 1]!;
                      const current = session!.cursor === step.cursor;
                      const eventSummary = step.events.length
                        ? step.events.map((entry) => entry.text).join(' · ')
                        : 'No engine event was recorded for this command.';
                      return `<li class="history-step ${current ? 'is-current' : ''}">
                        <button id="history-entry-${step.cursor}" type="button" data-history-cursor="${step.cursor}" ${current ? 'aria-current="step"' : ''}>
                          <strong>Command ${step.cursor} · ${escapeHtml(historyCommandLabel(session!.state, command))}</strong>
                          <span class="history-event-summary">${escapeHtml(eventSummary)}</span>
                        </button>
                      </li>`;
                    })
                    .join('')}
                </ol>
              </div>`;

  return `<section class="card learning-panel" id="learning-panel" role="region" aria-labelledby="learning-panel-title">
    <header class="learning-panel-heading">
      <div>
        <div class="eyebrow">${escapeHtml(eyebrow)}</div>
        <h2 id="learning-panel-title" tabindex="-1">${title}</h2>
      </div>
      <button type="button" class="toolbar-button" data-learning-action="close" aria-label="Close ${title}">Close</button>
    </header>
    ${content}
  </section>`;
}

function botControlsMarkup(state: GameState): string {
  if (!hasBotSeats(state.config) || state.phase === 'gameOver') return '';
  const player = decisionPlayerIndex(state);
  const seat = seatForPlayer(state.config, player);
  const status = guidanceNote && 'summary' in guidanceNote
    ? 'Autoplay is waiting for you to continue.'
    : seat.controller === 'human'
      ? autoplayBots
        ? `Waiting for ${promptPlayerLabel(state, player)}; autoplay is on.`
        : `Waiting for ${promptPlayerLabel(state, player)}; autoplay is paused.`
      : autoplayBots
        ? `Autoplay running for ${promptPlayerLabel(state, player)}.`
        : `Autoplay paused; next ${promptPlayerLabel(state, player)}.`;
  return `<section class="bot-playback-controls" role="group" aria-label="Bot playback controls">
    <span id="bot-playback-status" role="status" aria-live="polite">${escapeHtml(status)}</span>
    <button type="button" class="toolbar-button" data-ui-action="toggle-bot-autoplay">${autoplayBots ? 'Pause autoplay' : 'Resume autoplay'}</button>
  </section>`;
}

function isBotTurn(): boolean {
  return Boolean(
    session &&
      session.state.phase !== 'gameOver' &&
      seatForPlayer(session.state.config, decisionPlayerIndex(session.state)).controller === 'bot',
  );
}

function clearBotTimer(): void {
  if (botTimer !== null) {
    window.clearTimeout(botTimer);
    botTimer = null;
  }
}

function saveOnboarding(next: OnboardingPreferences): void {
  onboarding = next;
  try {
    window.localStorage.setItem(ONBOARDING_KEY, JSON.stringify(next));
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'Browser storage is unavailable.';
    setFeedback('error', `Learning preferences apply for this visit but could not be saved: ${detail}`);
  }
}

function clearCompactSummary(): void {
  window.clearTimeout(compactTimer);
  compactTimer = undefined;
  compactSummary = undefined;
  compactExpanded = false;
}

function expireCompactSummary(): void {
  window.clearTimeout(compactTimer);
  compactTimer = window.setTimeout(() => {
    if (app!.querySelector('#compact-opponent-play')?.contains(document.activeElement)) {
      expireCompactSummary();
      return;
    }
    clearCompactSummary();
    render();
  }, onboarding.compactMs);
}

function resetGuidance(history: boolean): void {
  guidanceQueue = [];
  guidanceNote = undefined;
  guidanceReturnFocus = null;
  guidanceDialog.close();
  clearCompactSummary();
  browsingHistory = history;
}

function advanceGuidance(): void {
  guidanceNote = guidanceQueue.shift();
  if (!guidanceNote) return;
  clearBotTimer();
  if ('tutorial' in guidanceNote && guidanceNote.automatic) {
    saveOnboarding({ ...onboarding, seen: [...onboarding.seen, guidanceNote.tutorial] });
  }
}

function observeLivePlay(state: GameState, previous?: GameState): void {
  if (browsingHistory || activeLearningPanel === 'history' || activeLearningPanel === 'replay') return;
  const tutorials = liveTutorials(state, onboarding, previous).map((tutorial) => ({ tutorial, automatic: true }));
  const mode = botExplanationMode(state, onboarding);
  const summaries = previous && mode !== 'off' ? completedBotTurns(previous, state) : [];
  if (mode === 'compact' && summaries.length && !compactExpanded) {
    compactSummary = summaries.at(-1);
    expireCompactSummary();
  }
  guidanceQueue.push(
    ...tutorials.filter(({ tutorial }) => tutorial === 'criticalSuccess' || tutorial === 'criticalFailure'),
    ...(mode === 'guided' ? summaries.map((summary) => ({ summary })) : []),
    ...tutorials.filter(({ tutorial }) => tutorial !== 'criticalSuccess' && tutorial !== 'criticalFailure'),
  );
  if (!guidanceNote) advanceGuidance();
}

function summaryLines(summary: BotTurnSummary): string {
  return `<ul>${summary.lines.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>`;
}

function renderCompactSummary(): string {
  if (!compactSummary) return '';
  const { player, hero, lines, turn } = compactSummary;
  return `<section id="compact-opponent-play" class="council-note compact-note" aria-labelledby="compact-play-title">
    <h3 id="compact-play-title">The Opponent's Play</h3>
    <p>${escapeHtml(`Turn ${turn} · ${player}${hero ? ` · ${hero}` : ''}`)}</p>
    <div id="compact-play-details">${compactExpanded ? summaryLines(compactSummary) : `<p>${escapeHtml(lines[0]!)}</p>`}</div>
    <div class="guidance-actions">
      <button id="compact-play-toggle" type="button" class="toolbar-button" aria-controls="compact-play-details" aria-expanded="${compactExpanded}">${compactExpanded ? 'Show less' : 'Read full explanation'}</button>
      <button id="compact-play-dismiss" type="button" class="toolbar-button">Dismiss</button>
    </div>
  </section>`;
}

function showGuidanceDialog(): void {
  if (!guidanceNote || guidanceDialog.open) return;
  const note = guidanceNote;
  const lesson = 'tutorial' in note ? tutorialContent(note.tutorial, session?.state, note.automatic) : undefined;
  guidanceDialog.innerHTML = `
    <p class="guidance-eyebrow">${'summary' in note ? `Turn ${note.summary.turn} · ${escapeHtml(note.summary.player)}` : 'Crossroads guide'}</p>
    <h2 id="guidance-title" tabindex="-1">${lesson ? escapeHtml(lesson.title) : "The Opponent's Play"}</h2>
    <div id="guidance-content">${'summary' in note ? `${note.summary.hero ? `<h3>${escapeHtml(note.summary.hero)}</h3>` : ''}${summaryLines(note.summary)}` : lesson!.paragraphs.map((text) => `<p>${escapeHtml(text)}</p>`).join('')}</div>
    <div class="guidance-actions">
      <button type="button" class="primary-button" autofocus>${escapeHtml(lesson?.button ?? 'Continue')}</button>
      ${lesson ? '<button type="button" class="toolbar-button">Dismiss</button>' : ''}
    </div>`;
  if (lesson) guidanceDialog.setAttribute('aria-describedby', 'guidance-content');
  else guidanceDialog.removeAttribute('aria-describedby');
  guidanceReturnFocus ??= document.activeElement;
  guidanceDialog.showModal();
  if (guidanceDialog.scrollHeight > guidanceDialog.clientHeight) {
    guidanceDialog.querySelector<HTMLElement>('#guidance-title')?.focus({ preventScroll: true });
    guidanceDialog.scrollTop = 0;
  }
}

function dismissGuidance(): void {
  const returnFocus = guidanceReturnFocus;
  const returningFromAutomaticNote = guidanceNote && ('summary' in guidanceNote || guidanceNote.automatic);
  guidanceDialog.close();
  guidanceNote = undefined;
  guidanceReturnFocus = null;
  advanceGuidance();
  const target = returnFocus instanceof HTMLElement || returnFocus instanceof SVGElement ? returnFocus : null;
  if (!target?.isConnected || target === document.body || (target instanceof HTMLButtonElement && target.disabled) ||
      (returningFromAutomaticNote && !isBotTurn() && target.matches('[data-ui-action="toggle-bot-autoplay"]'))) {
    render({ focus: currentGameInteractionFocus() });
  } else {
    target.focus({ preventScroll: true });
    render();
  }
  scheduleBotStep();
}

guidanceDialog.addEventListener('click', (event) => {
  if (event.target instanceof HTMLButtonElement) dismissGuidance();
});
guidanceDialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  dismissGuidance();
});

function scheduleBotStep(): void {
  if (!session || !autoplayBots || guidanceNote || botTimer !== null || !isBotTurn()) return;
  botTimer = window.setTimeout(runAutoBotStep, displayPreferences.botSpeedMs);
}

function runAutoBotStep(): void {
  botTimer = null;
  if (!session || !autoplayBots || guidanceNote || !isBotTurn()) {
    render();
    return;
  }
  try {
    const diceCommand = prepareDiceCommand();
    const previous = session.state;
    session = stepBot(session);
    diceHistoryNavigation = false;
    noteNewDiceEvent(
      diceCommand.previousEventId,
      diceCommand.previousLogLength,
      diceCommand.branching,
    );
    resetBoardSelection();
    feedback = null;
    observeLivePlay(session.state, previous);
    scheduleBotStep();
    render();
  } catch (error) {
    autoplayBots = false;
    const message = error instanceof Error ? error.message : 'The bot command could not be applied.';
    setFeedback('error', `Bot decision failed: ${message}`);
    render({ focus: '#feedback' });
  }
}

function loadSession(nextSession: GameSession): void {
  clearBotTimer();
  resetGuidance(true);
  session = nextSession;
  diceSessionIdentity++;
  diceBranchIdentity = 0;
  diceEventIdentities.clear();
  diceAnimationRequest = null;
  diceHistoryNavigation = true;
  autoplayBots = hasBotSeats(nextSession.config);
  scheduleBotStep();
}

function render(options: { focus?: string } = {}): void {
  document.documentElement.dataset.focusDimming = String(onboarding.focusDimming);
  const previouslyFocusedElement =
    !options.focus && document.activeElement instanceof Element && app!.contains(document.activeElement)
      ? document.activeElement
      : null;
  const previousFocus = previouslyFocusedElement
    ? {
        id: previouslyFocusedElement.id,
        identity: FOCUS_IDENTITY_ATTRIBUTES.flatMap((attribute) => {
          const value = previouslyFocusedElement.getAttribute(attribute);
          return value === null || value === undefined ? [] : [{ attribute, value }];
        })[0],
      }
    : null;
  commandIds = new Map();
  nextCommandId = 0;
  commandsForRender = [];
  boardPositionsForRender = new Map();
  boardSegmentsForRender = new Map();
  const toolbar = `<div class="toolbar" role="group" aria-label="Learn, stats, game, and test menus">
    <details class="toolbar-menu" data-toolbar-menu="learn">
      <summary id="toolbar-learn" class="toolbar-menu-toggle" aria-controls="toolbar-learn-panel">Learn</summary>
      <div id="toolbar-learn-panel" class="toolbar-menu-panel" role="group" aria-label="Learn options">
        <button type="button" class="toolbar-menu-item" data-learning-action="rules">Rules</button>
        <button type="button" class="toolbar-menu-item" data-learning-action="tutorial">Tutorial game</button>
      </div>
    </details>
    <details class="toolbar-menu" data-toolbar-menu="stats">
      <summary id="toolbar-stats" class="toolbar-menu-toggle" aria-controls="toolbar-stats-panel">Stats</summary>
      <div id="toolbar-stats-panel" class="toolbar-menu-panel" role="group" aria-label="Stats options">
        <button type="button" class="toolbar-menu-item" data-learning-action="stats">Scores</button>
        <button type="button" class="toolbar-menu-item" data-learning-action="history">Game log</button>
        <button type="button" class="toolbar-menu-item" data-learning-action="report">Report</button>
      </div>
    </details>
    <details class="toolbar-menu" data-toolbar-menu="game">
      <summary id="toolbar-game" class="toolbar-menu-toggle" aria-controls="toolbar-game-panel">Game</summary>
      <div id="toolbar-game-panel" class="toolbar-menu-panel" role="group" aria-label="Game options">
        <button type="button" class="toolbar-menu-item" data-ui-action="new">New game</button>
        <button type="button" class="toolbar-menu-item" data-learning-action="settings">Settings</button>
        <button type="button" class="toolbar-menu-item" data-ui-action="undo" ${!session || session.cursor === 0 ? 'disabled' : ''}>Undo</button>
        <button type="button" class="toolbar-menu-item" data-ui-action="redo" ${!session || session.cursor >= session.commands.length ? 'disabled' : ''}>Redo</button>
        <button type="button" class="toolbar-menu-item" data-ui-action="export" ${!session ? 'disabled' : ''}>Export</button>
        <label class="toolbar-menu-item import-button">Import<input id="replay-file" type="file" accept="application/json,.json" /></label>
        <button type="button" class="toolbar-menu-item" data-learning-action="replay">Replay game</button>
      </div>
    </details>
    <details class="toolbar-menu" data-toolbar-menu="test">
      <summary id="toolbar-test" class="toolbar-menu-toggle" aria-controls="toolbar-test-panel">Test</summary>
      <div id="toolbar-test-panel" class="toolbar-menu-panel" role="group" aria-label="Test options">
        <button type="button" class="toolbar-menu-item" data-learning-action="balance">Balance profiles</button>
        <button type="button" class="toolbar-menu-item" data-learning-action="baseline-regression">Baseline regression</button>
      </div>
    </details>
  </div>`;
  const feedbackMarkup = feedback
    ? `<div id="feedback" class="feedback feedback-${feedback.kind}" role="${feedback.kind === 'error' ? 'alert' : 'status'}">${escapeHtml(feedback.text)}</div>`
    : '';

  const brassTexture = new URL('./assets/brass-texture.jpg', import.meta.url).href;
  const darkTimberTexture = new URL('./assets/dark-timber-texture.png', import.meta.url).href;
  const birchTexture = new URL('./assets/birch-texture.jpg', import.meta.url).href;
  const silverTexture = new URL('./assets/silver.jpg', import.meta.url).href;
  const tokenFilters = ['core', 'advanced', 'exhausted'].map((tier) => `<filter id="token-art-${tier}" color-interpolation-filters="sRGB">
    <feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  -1 0 0 1 0" result="engraving" />
    ${tier !== 'exhausted' ? '<feMorphology in="engraving" operator="dilate" radius=".25" result="outline-shape" /><feFlood flood-color="#43270e" result="outline-color" /><feComposite in="outline-color" in2="outline-shape" operator="in" result="outline" />' : ''}
    <feImage href="${tier === 'core' ? birchTexture : tier === 'advanced' ? silverTexture : darkTimberTexture}" x="0" y="0" width="161" height="133" preserveAspectRatio="none" result="material" />
    <feComposite in="material" in2="engraving" operator="in" result="symbol" />
    ${tier !== 'exhausted' ? '<feMerge><feMergeNode in="outline" /><feMergeNode in="symbol" /></feMerge>' : ''}
  </filter>`).join('');
  const template = document.createElement('template');
  template.innerHTML = `<div class="app-shell">
    <svg class="material-definitions" aria-hidden="true" focusable="false"><defs>
      <filter id="token-brass-brightness" color-interpolation-filters="sRGB"><feComponentTransfer>
        <feFuncR type="linear" slope="1.75" intercept=".1" />
        <feFuncG type="linear" slope="1.75" intercept=".1" />
        <feFuncB type="linear" slope="1.75" intercept=".1" />
      </feComponentTransfer></filter>
      <pattern id="token-brass" patternUnits="userSpaceOnUse" width="40" height="40"><image href="${brassTexture}" width="40" height="40" filter="url(#token-brass-brightness)" /></pattern>
      <pattern id="token-timber" patternUnits="userSpaceOnUse" width="40" height="40"><image href="${darkTimberTexture}" width="40" height="40" preserveAspectRatio="xMidYMid slice" /></pattern>
      <pattern id="token-birch" patternUnits="userSpaceOnUse" width="40" height="40"><image href="${birchTexture}" width="40" height="40" preserveAspectRatio="xMidYMid slice" /></pattern>
      <pattern id="token-silver" patternUnits="userSpaceOnUse" width="40" height="40"><image href="${silverTexture}" width="40" height="40" preserveAspectRatio="xMidYMid slice" /></pattern>
      ${tokenFilters}
    </defs></svg>
    <header class="app-header">
      <div class="brand">
        <h1 aria-label="Crossroads">CR<svg class="compass-o" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
          <defs><linearGradient id="crossroads-brand-gold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff0b8"/><stop offset=".28" stop-color="#e8bd5a"/><stop offset=".55" stop-color="#b9842b"/><stop offset=".75" stop-color="#e9c46c"/><stop offset="1" stop-color="#8a5c1c"/></linearGradient></defs>
          <circle cx="50" cy="50" r="43" class="ring"/><circle cx="50" cy="50" r="31" class="fine"/><path d="M50 -42 L54.5 45.5 L110 50 L54.5 54.5 L50 142 L45.5 54.5 L-10 50 L45.5 45.5Z"/><path d="M50 50 L72 28 L55 47Z M50 50 L72 72 L53 55Z M50 50 L28 72 L47 55Z M50 50 L28 28 L45 47Z"/>
        </svg>SSROADS</h1>
      </div>
      <p class="brand-motto">Every hero is shared. Every choice is yours.</p>
      ${toolbar}
    </header>
    ${renderLearningPanel()}
    ${feedbackMarkup}
    ${session ? renderGame() : renderSetup()}
    <span id="compact-play-announcement" class="sr-only" role="status">${compactSummary
      ? escapeHtml(`The Opponent's Play. ${compactSummary.player}, turn ${compactSummary.turn}. ${compactSummary.lines[0]}`)
      : ''}</span>
    <footer class="app-footer">
      <span>Engine ${escapeHtml(ENGINE_VERSION)} · Rulebook ${escapeHtml(RULEBOOK.commit.slice(0, 7))} · All legal choices are engine-generated</span>
      <span class="app-footer-copyright">&copy; 2026 Spalted Root Studio</span>
    </footer>
  </div>`;
  reconcileRenderChildren(app!, template.content);
  announceDiceResult(currentDiceResult());
  syncDiceRenderer();
  announceGameState();
  if (options.focus) {
    const target = app!.querySelector<HTMLElement>(options.focus);
    if (target && target !== document.activeElement) target.focus();
  } else if (previousFocus) {
    const target = previousFocus.id
      ? document.getElementById(previousFocus.id)
      : previousFocus.identity
        ? [...app!.querySelectorAll<Element>(`[${previousFocus.identity.attribute}]`)].find(
            (element) => element.getAttribute(previousFocus.identity!.attribute) === previousFocus.identity!.value,
          )
        : null;
    if (
      (target instanceof HTMLElement || target instanceof SVGElement) &&
      target !== document.activeElement &&
      !(target instanceof HTMLButtonElement && target.disabled)
    ) {
      target.focus();
    }
  }
  syncFocusHeroPreview();
  syncPointerHeroPreview();
  showGuidanceDialog();
}

function announceGameState(): void {
  if (!session) {
    lastAnnouncedGameState = '';
    gameAnnouncement.textContent = '';
    return;
  }
  const state = session.state;
  const prompt = promptFor(state);
  const latestEvent = state.log.at(-1)?.text;
  const commandCount = legalCommands(state).length;
  const selectionAnnouncement =
    state.phase === 'placeCharacters' && selectedPlacementCharacterId
      ? `Selected ${characterName(state, selectedPlacementCharacterId)} for placement.`
      : selectedActionCharacterId
        ? `Selected ${characterName(state, selectedActionCharacterId)} as the Action target.`
        : selectedCopyCharacterId
          ? `Selected ${characterName(state, selectedCopyCharacterId)} to copy.`
          : '';
  const parts = [
    prompt.title,
    document.getElementById('turn-instruction')?.textContent ?? prompt.detail,
    selectionAnnouncement,
    commandCount > 0 ? `${commandCount} legal choices available.` : '',
    latestEvent ? `Latest event: ${latestEvent}` : '',
  ].filter(Boolean);
  const announcement = parts.join(' ');
  const signature = `${session.config.seed}:${session.cursor}:${state.phase}:${decisionPlayerIndex(state)}:${state.activation?.characterId ?? ''}:${selectedBoardMode}:${selectedPlacementCharacterId}:${selectedActionCharacterId ?? ''}:${selectedActionType ?? ''}:${selectedCopyCharacterId ?? ''}:${selectedPilferSourceStackPos ?? ''}:${announcement}`;
  if (signature === lastAnnouncedGameState) return;
  lastAnnouncedGameState = signature;
  gameAnnouncement.textContent = announcement;
}

function setFeedback(kind: 'status' | 'error', text: string): void {
  feedback = { kind, text };
}

function resetBoardSelection(): void {
  selectedBoardMode = 'move';
  selectedActionCharacterId = null;
  selectedActionType = null;
  selectedCopyCharacterId = null;
  selectedPilferSourceStackPos = null;
  boardActivatedCharacterId = null;
  manualRollValue = '10';
}

function performCommand(command: Command): void {
  if (!session || guidanceNote) return;
  const previousInspectedCharacterId = inspectedCharacterId;
  let selected = command;
  if (
    (command.type === 'action' || (command.type === 'dash' && command.to !== null)) &&
    session.config.manualDice
  ) {
    const input = document.querySelector<HTMLInputElement>('#manual-roll');
    const roll = input?.valueAsNumber;
    if (roll === undefined || !Number.isInteger(roll) || roll < 1 || roll > 20) {
      setFeedback('error', 'Enter a whole-number d20 result from 1 to 20.');
      render({ focus: '#manual-roll' });
      return;
    }
    selected = { ...command, roll };
  }
  try {
    const diceCommand = prepareDiceCommand();
    const previous = session.state;
    session = applyCommand(session, selected);
    diceHistoryNavigation = false;
    noteNewDiceEvent(
      diceCommand.previousEventId,
      diceCommand.previousLogLength,
      diceCommand.branching,
    );
    if (command.type === 'activate' || command.type === 'restore' || command.type === 'placeCharacter') {
      inspectedCharacterId = command.characterId;
    } else if (command.type === 'action' && typeof command.target.characterId === 'string') {
      inspectedCharacterId = command.target.characterId;
    }
    if (inspectedCharacterId && inspectedCharacterId !== previousInspectedCharacterId) {
      announceSelectedHero(session.state, inspectedCharacterId);
    }
    feedback = null;
    resetBoardSelection();
    browsingHistory = false;
    observeLivePlay(session.state, previous);
    scheduleBotStep();
    render({ focus: currentGameInteractionFocus() });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The command could not be applied.';
    setFeedback('error', message);
    render({ focus: '#feedback' });
  }
}

function syncPlayerSeatFields(activeCount: number): void {
  for (let index = 1; index <= 6; index++) {
    const config = document.querySelector<HTMLElement>(`[data-player-seat="${index}"]`);
    if (!config) continue;
    const active = index <= activeCount;
    config.hidden = !active;
    const controller = config.querySelector<HTMLSelectElement>(`#player-${index}-control`);
    const strategyField = config.querySelector<HTMLElement>('.bot-strategy-field');
    const strategy = config.querySelector<HTMLSelectElement>(`#player-${index}-strategy`);
    const isBot = controller?.value === 'bot';
    for (const control of config.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')) {
      if (control !== strategy) control.disabled = !active;
    }
    if (strategyField) strategyField.hidden = !isBot;
    if (strategy) strategy.disabled = !active || !isBot;
  }
}

function syncCharacterPoolField(): void {
  const pool = document.querySelector<HTMLSelectElement>('#character-pool');
  const count = document.querySelector<HTMLInputElement>('#character-count');
  if (!pool || !count) throw new Error('The character pool and shared-Hero count controls are required.');
  const maximum = pool.value === 'coreOnly' ? 10 : 12;
  count.min = '6';
  count.max = String(maximum);
  if (count.value !== '' && count.valueAsNumber > maximum) count.value = String(maximum);
}

function applySetupPreset(preset: SetupPreset): void {
  const mapField = document.querySelector<HTMLInputElement>('#setup-map');
  const selectionMode = document.querySelector<HTMLSelectElement>('#selection-mode');
  const pool = document.querySelector<HTMLSelectElement>('#character-pool');
  const count = document.querySelector<HTMLInputElement>('#character-count');
  const stackSize = document.querySelector<HTMLInputElement>('#stack-size');
  const selectionHint = document.querySelector<HTMLElement>('#selection-method-hint');
  const rosterList = document.querySelector<HTMLElement>('#character-roster-list');
  if (!mapField || !selectionMode || !pool || !count || !stackSize || !selectionHint || !rosterList) {
    throw new Error('The setup preset controls are unavailable.');
  }
  const values = SETUP_PRESETS[preset];
  const isStarter = preset === 'starter';
  mapField.value = values.map;
  for (const control of document.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
    '#selection-mode, #character-pool, #character-count',
  )) {
    control.disabled = isStarter;
  }
  selectionMode.value = 'randomDraft';
  pool.value = isStarter ? 'coreOnly' : 'mixed';
  syncCharacterPoolField();
  count.min = isStarter ? '4' : '6';
  if (isStarter) count.max = '4';
  count.value = String(values.characterCount);
  stackSize.value = String(values.stackSize);
  selectionHint.textContent = isStarter
    ? 'Starter uses this fixed four-Hero roster; draft and pool settings do not apply.'
    : 'Choose 6–10 characters from the core pool or 6–12 from the mixed pool. Random Draft uses the game seed; Player Selection presents each legal pick as an engine command.';
  rosterList.textContent = isStarter
    ? `Starter roster: ${STARTER_CHARACTERS.map((character) => character.name).join(', ')}.`
    : `Core: ${CORE_CHARACTERS.map((character) => character.name).join(', ')}. Advanced: ${ALL_CHARACTERS.filter((character) => !CORE_CHARACTERS.some((core) => core.id === character.id)).map((character) => character.name).join(', ')}.`;
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-setup-preset]')) {
    button.setAttribute('aria-pressed', String(button.dataset.setupPreset === preset));
  }
}

function syncMatchModeField(activeCount: number): void {
  const mode = document.querySelector<HTMLSelectElement>('#match-mode');
  const teamsOption = mode?.querySelector<HTMLOptionElement>('option[value="teams"]');
  const hint = document.querySelector<HTMLElement>('#team-mode-hint');
  if (!mode || !teamsOption || !hint) return;
  const teamsAvailable = activeCount === 4 || activeCount === 6;
  teamsOption.disabled = !teamsAvailable;
  if (!teamsAvailable && mode.value === 'teams') mode.value = 'freeForAll';
  hint.hidden = !teamsAvailable || mode.value !== 'teams';
}

function startGame(form: HTMLFormElement): void {
  const formData = new FormData(form);
  const count = Number(formData.get('playerCount'));
  const players = Array.from({ length: count }, (_, index) => {
    const name = String(formData.get(`player-${index + 1}`) ?? '').trim();
    return name || `Player ${index + 1}`;
  });
  const seats: PlayerSeat[] = [];
  for (let index = 0; index < count; index++) {
    const number = index + 1;
    const controller = String(formData.get(`player-${number}-control`));
    if (controller === 'human') {
      seats.push({ controller: 'human' });
      continue;
    }
    const strategy = String(formData.get(`player-${number}-strategy`));
    if (controller !== 'bot' || !isBotStrategy(strategy)) {
      setFeedback('error', `Choose a valid controller and strategy for Player ${number}.`);
      render();
      return;
    }
    seats.push({ controller: 'bot', strategy });
  }
  const mapValue = String(formData.get('map') ?? 'standard');
  if (mapValue !== 'standard' && mapValue !== 'starter') {
    setFeedback('error', 'Choose a valid game map.');
    render();
    return;
  }
  const map: BoardMap = mapValue;
  const isStarter = map === 'starter';
  const selectionMode = String(formData.get('selectionMode'));
  const characterPool = String(formData.get('characterPool'));
  const matchMode = String(formData.get('matchMode') ?? 'freeForAll');
  if (
    (!isStarter && selectionMode !== 'randomDraft' && selectionMode !== 'playerSelection') ||
    (!isStarter && characterPool !== 'coreOnly' && characterPool !== 'mixed') ||
    (matchMode !== 'freeForAll' && matchMode !== 'teams') ||
    (matchMode === 'teams' && count !== 4 && count !== 6)
  ) {
    setFeedback('error', 'Choose a valid match mode, character selection method and pool.');
    render();
    return;
  }
  const characters = isStarter
    ? [...STARTER_CHARACTERS]
    : characterPool === 'coreOnly' ? [...CORE_CHARACTERS] : [...ALL_CHARACTERS];
  const stackSize = Number(formData.get('stackSize'));
  const seed = Number(formData.get('seed'));

  const config: GameConfig = {
    players,
    seats,
    matchMode,
    map,
    characters,
    ...(isStarter
      ? {}
      : {
          characterSelection: {
            mode: selectionMode === 'playerSelection' ? 'playerSelection' : 'randomDraft',
            pool: characterPool === 'mixed' ? 'mixed' : 'coreOnly',
            count: Number(formData.get('characterCount')),
          },
        }),
    stackSize,
    seed,
    ...(isStarter ? {} : { characterPlacement: 'manual' as const }),
    manualDice: formData.get('manualDice') === 'on',
  };
  try {
    clearBotTimer();
    session = startSession(config);
    resetGuidance(false);
    diceSessionIdentity++;
    diceBranchIdentity = 0;
    diceEventIdentities.clear();
    diceHistoryNavigation = false;
    diceAnimationRequest = currentDiceResult()?.eventId ?? null;
    autoplayBots = hasBotSeats(config);
    selectedPlacementCharacterId = characters[0]?.id ?? '';
    resetBoardSelection();
    feedback = null;
    observeLivePlay(session.state);
    scheduleBotStep();
    render({ focus: currentGameInteractionFocus() });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The game could not be started.';
    setFeedback('error', message);
    render();
  }
}

function executeUiAction(action: string): void {
  try {
    switch (action) {
      case 'undo':
        if (!session) return;
        clearBotTimer();
        session = undoSession(session);
        resetGuidance(true);
        diceHistoryNavigation = true;
        diceAnimationRequest = null;
        resetBoardSelection();
        scheduleBotStep();
        setFeedback('status', 'Undid the last game command.');
        render({ focus: currentGameInteractionFocus() });
        return;
      case 'replay-back':
        if (!session) throw new Error('Start or import a replay before browsing its history.');
        seekReplayCursor(session.cursor - 1, '#replay-back');
        return;
      case 'replay-next':
        if (!session) throw new Error('Start or import a replay before browsing its history.');
        seekReplayCursor(session.cursor + 1, '#replay-next');
        return;
      case 'redo':
        if (!session) return;
        clearBotTimer();
        session = redoSession(session);
        resetGuidance(true);
        diceHistoryNavigation = true;
        diceAnimationRequest = null;
        resetBoardSelection();
        scheduleBotStep();
        setFeedback('status', 'Redid the next game command.');
        render({ focus: currentGameInteractionFocus() });
        return;
      case 'save':
        if (!session) throw new Error('Start a game before saving.');
        window.localStorage.setItem(STORAGE_KEY, serializeReplay(session));
        setFeedback('status', 'Game history saved in this browser.');
        render({ focus: '#feedback' });
        return;
      case 'load': {
        const saved = window.localStorage.getItem(STORAGE_KEY);
        if (!saved) throw new Error('There is no saved game in this browser yet.');
        const loaded = deserializeReplay(saved);
        loadSession(loaded);
        selectedPlacementCharacterId = loaded.config.characters[0]?.id ?? '';
        resetBoardSelection();
        setFeedback('status', 'Saved game loaded from reproducible history.');
        render({ focus: currentGameInteractionFocus() });
        return;
      }
      case 'export': {
        if (!session) throw new Error('Start a game before exporting a replay.');
        const blob = new Blob([serializeReplay(session)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `crossroads-seed-${session.config.seed}.json`;
        link.click();
        URL.revokeObjectURL(url);
        setFeedback('status', 'Replay export started.');
        render({ focus: '#feedback' });
        return;
      }
      case 'run-balance-profiles':
        startBalanceProfileRun('balance');
        return;
      case 'run-baseline-regression':
        startBalanceProfileRun('baseline-regression');
        return;
      case 'cancel-balance-profiles':
        cancelBalanceProfileRun();
        return;
      case 'export-balance-profiles':
        exportBalanceProfileResults();
        return;
      case 'toggle-bot-autoplay':
        if (!session || !hasBotSeats(session.config)) return;
        autoplayBots = !autoplayBots;
        if (autoplayBots) {
          browsingHistory = false;
          scheduleBotStep();
        }
        else clearBotTimer();
        render({ focus: '[data-ui-action="toggle-bot-autoplay"]' });
        return;
      case 'new':
        if (session && !window.confirm('Start a new game? The current in-memory game will be replaced.')) return;
        clearBotTimer();
        autoplayBots = false;
        session = null;
        resetGuidance(false);
        setupSeed = String(generateSetupSeed());
        diceSessionIdentity++;
        diceBranchIdentity = 0;
        diceEventIdentities.clear();
        diceAnimationRequest = null;
        diceHistoryNavigation = false;
        activeLearningPanel = null;
        selectedPlacementCharacterId = '';
        resetBoardSelection();
        feedback = null;
        render({ focus: '#setup-title' });
        return;
      default:
        throw new Error(`Unknown interface action "${action}".`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The requested interface action failed.';
    setFeedback('error', message);
    render({ focus: '#feedback' });
  }
}

function seekReplayCursor(cursor: number, focus: string): void {
  try {
    if (!session) throw new Error('Start or import a replay before browsing its history.');
    clearBotTimer();
    autoplayBots = false;
    session = seekSession(session, cursor);
    resetGuidance(true);
    diceHistoryNavigation = true;
    diceAnimationRequest = null;
    resetBoardSelection();
    render({ focus });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The replay could not seek to that command.';
    setFeedback('error', message);
    render({ focus: '#feedback' });
  }
}

function chooseBoardSelection(selection: BoardSelection): void {
  if (selection.kind === 'command') {
    const activatedCharacterId = selection.command.type === 'activate' ? selection.command.characterId : null;
    performCommand(selection.command);
    if (
      activatedCharacterId &&
      session?.state.phase === 'activation' &&
      session.state.activation?.characterId === activatedCharacterId
    ) {
      boardActivatedCharacterId = activatedCharacterId;
    }
  } else if (selection.kind === 'pilfer-source-stack') {
    selectedPilferSourceStackPos = selection.stackPos;
    render({ focus: BOARD_FOCUS });
  } else if (selection.kind === 'copy-character') {
    selectedCopyCharacterId = selection.characterId;
    selectedActionCharacterId = null;
    inspectedCharacterId = selection.characterId;
    render({ focus: BOARD_FOCUS });
  } else {
    selectedActionCharacterId = selection.characterId;
    inspectedCharacterId = selection.characterId;
    render({ focus: BOARD_FOCUS });
  }
}

function undoBoardActivation(characterId: string): boolean {
  if (
    !session ||
    boardActivatedCharacterId !== characterId ||
    session.state.phase !== 'activation' ||
    session.state.activation?.characterId !== characterId
  ) {
    return false;
  }
  const lastCommand = session.commands[session.cursor - 1];
  if (lastCommand?.type !== 'activate' || lastCommand.characterId !== characterId) return false;

  session = undoSession(session);
  resetGuidance(true);
  diceHistoryNavigation = true;
  diceAnimationRequest = null;
  feedback = null;
  resetBoardSelection();
  render({ focus: BOARD_FOCUS });
  return true;
}

async function importReplayFile(input: HTMLInputElement): Promise<void> {
  const file = input.files?.[0];
  if (!file) return;
  try {
    const loaded = deserializeReplay(await file.text());
    loadSession(loaded);
    selectedPlacementCharacterId = loaded.config.characters[0]?.id ?? '';
    resetBoardSelection();
    feedback = null;
    render({ focus: currentGameInteractionFocus() });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The replay could not be loaded.';
    setFeedback('error', message);
    render({ focus: '#feedback' });
  } finally {
    input.value = '';
  }
}

app.addEventListener('submit', (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || form.id !== 'setup-form') return;
  event.preventDefault();
  startGame(form);
});

app.addEventListener('change', (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  if (target instanceof HTMLInputElement && target.id === 'settings-onboarding') {
    feedback = null;
    saveOnboarding({ ...onboarding, enabled: target.checked });
    render({ focus: '#settings-onboarding' });
    return;
  }
  if (target instanceof HTMLInputElement && target.id === 'settings-focus-dimming') {
    feedback = null;
    saveOnboarding({ ...onboarding, focusDimming: target.checked });
    render({ focus: '#settings-focus-dimming' });
    return;
  }
  if (target instanceof HTMLSelectElement && (target.id === 'settings-bot-explanations' || target.id === 'settings-compact-duration')) {
    const botMode = target.id === 'settings-bot-explanations'
      ? BOT_EXPLANATION_MODES.find((mode) => mode === target.value)
      : onboarding.botMode;
    const compactMs = target.id === 'settings-compact-duration'
      ? COMPACT_DURATIONS.find((ms) => String(ms) === target.value)
      : onboarding.compactMs;
    if (!botMode || !compactMs) {
      setFeedback('error', 'Choose a listed explanation mode and notification duration.');
      render({ focus: '#feedback' });
      return;
    }
    feedback = null;
    saveOnboarding({ ...onboarding, botMode, compactMs });
    if (botMode !== 'compact') clearCompactSummary();
    else if (compactSummary && !compactExpanded) expireCompactSummary();
    render({ focus: `#${target.id}` });
    return;
  }
  if (target.id === 'settings-text-size') {
    const textSize = (target as HTMLSelectElement).value;
    if (textSize !== 'standard' && textSize !== 'large') {
      setFeedback('error', 'Choose Standard or Large interface text.');
      render({ focus: '#feedback' });
      return;
    }
    updateDisplayPreferences(
      { ...displayPreferences, textSize },
      '#settings-text-size',
    );
    return;
  }
  if (target.id === 'settings-reduced-motion') {
    updateDisplayPreferences(
      { ...displayPreferences, reducedMotion: (target as HTMLInputElement).checked },
      '#settings-reduced-motion',
    );
    return;
  }
  if (target.id === 'settings-d20-finish') {
    const d20Finish = (target as HTMLSelectElement).value;
    if (!isD20Finish(d20Finish)) {
      setFeedback('error', 'Choose Antique brass, Blue and white marble, or Orange and red resin.');
      render({ focus: '#feedback' });
      return;
    }
    updateDisplayPreferences(
      { ...displayPreferences, d20Finish },
      '#settings-d20-finish',
    );
    return;
  }
  if (target.id === 'settings-dice-presentation') {
    const dicePresentation = (target as HTMLSelectElement).value;
    if (!isDicePresentationPreference(dicePresentation)) {
      setFeedback('error', 'Choose Automatic, Animated 3D, Static 3D or Simple dice presentation.');
      render({ focus: '#feedback' });
      return;
    }
    updateDisplayPreferences(
      { ...displayPreferences, dicePresentation },
      '#settings-dice-presentation',
    );
    return;
  }
  if (target.id === 'settings-show-stacks-and-barriers') {
    updateDisplayPreferences(
      { ...displayPreferences, showStacksAndBarriers: (target as HTMLInputElement).checked },
      '#settings-show-stacks-and-barriers',
    );
    return;
  }
  if (target.id === 'player-count') {
    const activeCount = Number((target as HTMLSelectElement).value);
    syncPlayerSeatFields(activeCount);
    syncMatchModeField(activeCount);
    return;
  }
  if (target.id === 'match-mode') {
    const activeCount = Number(document.querySelector<HTMLSelectElement>('#player-count')?.value ?? 2);
    syncMatchModeField(activeCount);
    return;
  }
  if (/^player-\d+-control$/.test(target.id)) {
    const activeCount = Number(document.querySelector<HTMLSelectElement>('#player-count')?.value ?? 2);
    syncPlayerSeatFields(activeCount);
    return;
  }
  if (target.id === 'settings-bot-speed') {
    const speed = Number((target as HTMLSelectElement).value);
    if (!isBotSpeed(speed)) {
      setFeedback('error', 'Choose Fast, Normal, or Slow bot autoplay speed.');
      render({ focus: '#feedback' });
      return;
    }
    const resumeAutoplay = autoplayBots;
    clearBotTimer();
    updateDisplayPreferences({ ...displayPreferences, botSpeedMs: speed }, '#settings-bot-speed');
    if (resumeAutoplay) scheduleBotStep();
    return;
  }
  if (target.id === 'character-pool') {
    syncCharacterPoolField();
    return;
  }
  if (target.id === 'replay-cursor') {
    seekReplayCursor((target as HTMLInputElement).valueAsNumber, '#replay-cursor');
    return;
  }
  if (target.id === 'replay-file') void importReplayFile(target as HTMLInputElement);
});

app.addEventListener('input', (event) => {
  const target = event.target;
  if (target instanceof HTMLInputElement && target.id === 'manual-roll') manualRollValue = target.value;
  if (target instanceof HTMLInputElement && target.id === 'seed') setupSeed = target.value;
});

function isBoardMode(value: string): value is BoardMode {
  return value === 'move' || value === 'dash' || value === 'bonusMove' || value === 'action';
}

app.addEventListener('pointermove', (event) => {
  if (event.pointerType !== 'touch') setPointerHeroPreview(event.clientX, event.clientY);
});

app.addEventListener('pointerover', (event) => {
  if (event.pointerType === 'touch') return;
  setPointerHeroPreview(event.clientX, event.clientY);
});

app.addEventListener('pointerout', (event) => {
  if (event.pointerType === 'touch') return;
  setPointerHeroPreview(event.clientX, event.clientY);
});

app.addEventListener('pointerleave', () => {
  lastPointerPosition = null;
  if (pointerPreviewCharacterId === null) return;
  pointerPreviewCharacterId = null;
  updateHeroReferencePreview();
});

app.addEventListener('focusin', (event) => {
  const heroId = heroIdFromTarget(event.target);
  if (!heroId || heroId === focusPreviewCharacterId) return;
  focusPreviewCharacterId = heroId;
  updateHeroReferencePreview();
});

app.addEventListener('focusout', (event) => {
  const currentHeroId = heroIdFromTarget(event.target);
  const nextHeroId = heroIdFromTarget(event.relatedTarget);
  if (!currentHeroId || currentHeroId === nextHeroId || currentHeroId !== focusPreviewCharacterId) return;
  focusPreviewCharacterId = nextHeroId;
  updateHeroReferencePreview();
});

app.addEventListener('click', (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const tutorial = target.closest<HTMLButtonElement>('[data-tutorial]')?.dataset.tutorial;
  const tutorialId = TUTORIAL_IDS.find((id) => id === tutorial);
  if (tutorialId) {
    guidanceQueue.push({ tutorial: tutorialId, automatic: false });
    advanceGuidance();
    render();
    return;
  }
  if (target.closest('#compact-play-toggle') && compactSummary) {
    compactExpanded = !compactExpanded;
    if (compactExpanded) window.clearTimeout(compactTimer);
    else expireCompactSummary();
    render({ focus: '#compact-play-toggle' });
    return;
  }
  if (target.closest('#compact-play-dismiss') && compactSummary) {
    clearCompactSummary();
    render({ focus: currentGameInteractionFocus() });
    return;
  }
  const clickedMenu = target.closest<HTMLDetailsElement>('[data-toolbar-menu]');
  for (const menu of app!.querySelectorAll<HTMLDetailsElement>('[data-toolbar-menu][open]')) {
    if (menu !== clickedMenu) menu.open = false;
  }
  const setupPreset = target.closest<HTMLElement>('[data-setup-preset]')?.dataset.setupPreset;
  if (setupPreset !== undefined) {
    if (!isSetupPreset(setupPreset)) {
      setFeedback('error', `Unknown game setup preset "${setupPreset}".`);
      render({ focus: '#feedback' });
      return;
    }
    applySetupPreset(setupPreset);
    return;
  }
  const commandElement = target.closest<HTMLElement>('[data-command-index]');
  if (commandElement) {
    const command = commandIds.get(Number(commandElement.dataset.commandIndex));
    if (command) performCommand(command);
    return;
  }
  const historyEntry = target.closest<HTMLElement>('[data-history-cursor]');
  if (historyEntry?.dataset.historyCursor !== undefined) {
    seekReplayCursor(Number(historyEntry.dataset.historyCursor), `#${historyEntry.id}`);
    return;
  }
  const uiAction = target.closest<HTMLElement>('[data-ui-action]');
  if (uiAction?.dataset.uiAction) {
    executeUiAction(uiAction.dataset.uiAction);
    return;
  }
  const actionType = target.closest<HTMLElement>('[data-action-type]')?.dataset.actionType;
  if (
    actionType &&
    isActionTypeChoice(actionType) &&
    session?.state.phase === 'activation' &&
    selectedBoardMode === 'action' &&
    legalActionTypeOptions(session.state, commandsForRender).some(
      (option) => option.value === actionType && option.enabled,
    )
  ) {
    selectedActionType = actionType;
    selectedActionCharacterId = null;
    selectedPilferSourceStackPos = null;
    render({ focus: BOARD_FOCUS });
    return;
  }
  const modeButton = target.closest<HTMLElement>('[data-board-mode]');
  const mode = modeButton?.dataset.boardMode;
  if (mode && isBoardMode(mode) && boardModes(commandsForRender).includes(mode)) {
    selectedBoardMode = mode;
    selectedActionCharacterId = null;
    selectedActionType = null;
    selectedCopyCharacterId = null;
    selectedPilferSourceStackPos = null;
    render({ focus: BOARD_FOCUS });
    return;
  }
  const boardPosition = target.closest<SVGElement>('[data-board-pos]');
  if (boardPosition?.dataset.boardPos !== undefined) {
    const position = Number(boardPosition.dataset.boardPos);
    const selection = boardPositionsForRender.get(position);
    if (selection) {
      chooseBoardSelection(selection);
      return;
    }
    if (
      boardActivatedCharacterId &&
      session?.state.characters[boardActivatedCharacterId]?.pos === position &&
      undoBoardActivation(boardActivatedCharacterId)
    ) {
      return;
    }
    return;
  }
  const boardSegment = target.closest<SVGElement>('[data-board-seg]');
  if (boardSegment?.dataset.boardSeg) {
    const selection = boardSegmentsForRender.get(boardSegment.dataset.boardSeg);
    if (selection) chooseBoardSelection(selection);
    return;
  }
  const inspection = target.closest<Element>('[data-inspect-character]');
  const inspectedId = inspection?.getAttribute('data-inspect-character');
  if (inspectedId && session?.state.characters[inspectedId]) {
    const state = session.state;
    if (state.phase === 'placeCharacters' && !isBotTurn() &&
        commandsForRender.some((command) => command.type === 'placeCharacter' && command.characterId === inspectedId)) {
      selectedPlacementCharacterId = inspectedId;
    }
    const actionTargetIsLegal =
      selectedBoardMode === 'action' &&
      actionCommands(commandsForRender).some((command) => {
        if (selectedActionType !== null && actionTypeForCommand(state, command) !== selectedActionType) return false;
        if (command.target.characterId === inspectedId) return true;
        if (selectedCopyCharacterId === null || command.target.copyCharacterId !== selectedCopyCharacterId) return false;
        const copiedTarget = command.target.copiedTarget;
        return (
          typeof copiedTarget === 'object' &&
          copiedTarget !== null &&
          !Array.isArray(copiedTarget) &&
          (copiedTarget as Record<string, unknown>).characterId === inspectedId
        );
      });
    if (state.phase === 'activation' && state.characters[inspectedId]?.pos === null && actionTargetIsLegal) {
      selectedActionCharacterId = inspectedId;
      inspectedCharacterId = inspectedId;
      announceSelectedHero(state, inspectedId);
      render({ focus: BOARD_FOCUS });
      return;
    }
    if (undoBoardActivation(inspectedId)) return;
    inspectedCharacterId = inspectedId;
    announceSelectedHero(state, inspectedId);
    const focusTarget = inspection?.classList.contains('hero-roster-select')
      ? `#hero-roster-${inspectedId}`
      : '#character-info';
    render({ focus: focusTarget });
  }
});

app.addEventListener('click', (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const action = target.closest<HTMLElement>('[data-learning-action]')?.dataset.learningAction;
  if (!action) return;

  if (action === 'close') {
    const closingPanel = activeLearningPanel;
    if (!closingPanel) return;
    activeLearningPanel = null;
    render({ focus: toolbarMenuToggleSelector(closingPanel) });
    return;
  }
  if (action === 'balance' || action === 'baseline-regression') {
    const suite: BalanceProfileSuite = action === 'baseline-regression' ? 'baseline-regression' : 'balance';
    const panel: LearningPanelName = suite === 'baseline-regression' ? 'baseline-regression' : 'balance';
    const toolbarId = '#toolbar-test';
    if (activeLearningPanel === panel) {
      activeLearningPanel = null;
      render({ focus: toolbarId });
    } else if (profileWorker) {
      activeLearningPanel =
        balanceProfileRun.suite === 'baseline-regression' ? 'baseline-regression' : 'balance';
      render({ focus: '#learning-panel-title' });
    } else if (balanceProfileRun.phase === 'idle' || balanceProfileRun.suite !== suite) {
      startBalanceProfileRun(suite);
    } else {
      activeLearningPanel = panel;
      render({ focus: '#learning-panel-title' });
    }
    return;
  }
  if (!['tutorial', 'rules', 'stats', 'report', 'replay', 'history', 'settings'].includes(action)) return;

  const panel = action as LearningPanelName;
  if (panel === 'replay' || panel === 'history') {
    clearBotTimer();
    autoplayBots = false;
    resetGuidance(true);
  }
  activeLearningPanel = activeLearningPanel === panel ? null : panel;
  render({
    focus: activeLearningPanel ? '#learning-panel-title' : toolbarMenuToggleSelector(panel),
  });
});

app.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  const openMenu = app!.querySelector<HTMLDetailsElement>('[data-toolbar-menu][open]');
  if (openMenu) {
    event.preventDefault();
    openMenu.open = false;
    openMenu.querySelector<HTMLElement>('summary')?.focus();
    return;
  }
  if (!activeLearningPanel) return;
  const closingPanel = activeLearningPanel;
  activeLearningPanel = null;
  event.preventDefault();
  render({ focus: toolbarMenuToggleSelector(closingPanel) });
});

app.addEventListener('keydown', (event) => {
  const target = event.target;
  if (!(target instanceof SVGElement) || !target.matches('[data-board-pos], [data-board-seg], [data-inspect-character]')) return;
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    return;
  }
  if (!['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  const choices = [...app!.querySelectorAll<SVGElement>('.board-svg [data-board-pos], .board-svg [data-board-seg], .board-svg [data-inspect-character]')];
  const current = choices.indexOf(target);
  if (current < 0 || choices.length === 0) return;
  const index =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? choices.length - 1
        : (current + (event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length;
  const next = choices[index]!;
  event.preventDefault();
  target.setAttribute('tabindex', '-1');
  next.setAttribute('tabindex', '0');
  next.focus();
});

reducedMotionPreference.addEventListener('change', () => {
  if (reducedMotionPreference.matches) {
    diceAnimationRequest = null;
    diceRenderer?.cancelAnimation();
  }
  render();
});

try {
  displayPreferences = loadDisplayPreferences();
} catch (error) {
  const message = error instanceof Error ? error.message : 'Saved display preferences could not be read.';
  setFeedback('error', `Local display preferences could not be loaded: ${message}`);
}
try {
  onboarding = readOnboarding(window.localStorage.getItem(ONBOARDING_KEY));
} catch (error) {
  const message = error instanceof Error ? error.message : 'Saved learning preferences could not be read.';
  setFeedback('error', `Local learning preferences could not be loaded: ${message}`);
}
applyDisplayPreferences();
render();
