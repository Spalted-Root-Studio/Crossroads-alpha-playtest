import type { BoardMap, Pos, SegmentKey } from './board';
import type { Card } from './cards';
import type { PLAYTEST_RULESET, RULEBOOK } from './version';

export interface CharacterDef {
  id: string;
  name: string;
  /** Id of a registered Action handler; omitted for passive-only characters. */
  action?: string;
  /** Difficulty Class for the Action or the default Dash DC for a passive-only Hero. */
  dc?: number;
  /** Optional Dash DC override; otherwise the Action DC or 10 is used. */
  dashDc?: number;
  passives?: PassiveId[];
}

export type PassiveId = 'sanctuary' | 'stride' | 'trade' | 'bargain' | 'restrain' | 'vault';

export const BOT_STRATEGIES = ['hybrid', 'pointFocused', 'obstructionFocused', 'planAhead', 'strategicMonteCarlo'] as const;
export type BotStrategy = (typeof BOT_STRATEGIES)[number];

export type PlayerSeat =
  | { controller: 'human'; strategy?: never }
  | { controller: 'bot'; strategy: BotStrategy };

export interface GameConfig {
  /** Defaults to the standard 9×9 layout. */
  map?: BoardMap;
  /** Player names in clockwise seating order (2–6). */
  players: string[];
  /** Teams assigns alternating seats (1, 3, 5 vs 2, 4, 6) to two teams. */
  matchMode?: MatchMode;
  /** One controller per player; omitted for backward-compatible all-human games. */
  seats?: PlayerSeat[];
  /** Shared characters, or the candidate pool when `characterSelection` is set. */
  characters: CharacterDef[];
  /** Optional engine-driven draft from a canonical core-only or mixed pool. */
  characterSelection?: CharacterSelection;
  /** Cards per stack (3–15). */
  stackSize: number;
  seed: number;
  /** Defaults to the selected map's stack sites. */
  stackPositions?: Pos[];
  /** 'auto' (default) places characters on random perimeter intersections; 'manual' adds a placement phase; a map fixes positions. */
  characterPlacement?: 'auto' | 'manual' | Record<string, Pos>;
  /** Overrides the setup d20 roll for the number of barriers. */
  barrierCount?: number;
  /** Accept physical d20 results via the `roll` field of Action commands. */
  manualDice?: boolean;
}

export type CharacterSelectionMode = 'randomDraft' | 'playerSelection';
export type CharacterPool = 'coreOnly' | 'mixed';
export type MatchMode = 'freeForAll' | 'teams';

export interface CharacterSelection {
  mode: CharacterSelectionMode;
  pool: CharacterPool;
  count: number;
}

export type CharacterStatus = 'ready' | 'exhausted' | 'eliminated';

export interface CharacterState {
  id: string;
  pos: Pos | null;
  status: CharacterStatus;
  enhancedMovementUsed: boolean;
}

export interface Barrier {
  seg: SegmentKey;
}

export interface Ward {
  position: Pos;
  creatorId: string;
}

export interface BlockedPosition {
  position: Pos;
  creatorId: string;
}

export interface Stack {
  pos: Pos;
  /** Face-up stack; the last element is the top card. */
  cards: Card[];
}

export interface PlayerState {
  name: string;
  score: number;
  claimed: Card[];
}

export interface RestReservation {
  characterId: string;
  player: number;
}

export type Choice = 'action' | 'dash' | 'shortRest' | 'none';

/** State that a natural 1 rolls back to (Rulebook §Ability Checks). */
export interface Snapshot {
  characters: Record<string, CharacterState>;
  stacks: Stack[];
  barriers: Barrier[];
  wards: Ward[];
  blockedPositions: BlockedPosition[];
  players: PlayerState[];
  lastClaimingCharacterId: string | null;
  discard: Card[];
  restoreExclusions: string[];
  restReservations: RestReservation[];
  restoreOptional: boolean;
  endWindow: EndWindow | null;
}

export interface Activation {
  characterId: string;
  startPos: Pos;
  /** First log index after the activation event, used to identify effects reversed by a natural 1. */
  logStartIndex: number;
  /** Whether the ordinary Move was taken or consumed by a rule or Action. */
  moved: boolean;
  choice: Choice | null;
  /** Natural 20: stays ready and earns a bonus normal movement. */
  critical: boolean;
  bonusMovePending: boolean;
  /** Whether the critical bonus has been offered or forfeited after pending effects resolve. */
  bonusMoveEvaluated: boolean;
  snapshot: Snapshot;
}

interface TradeContext {
  merchantId: string;
  stackPos: Pos;
}

export type PendingTrade = TradeContext &
  (
    | { step: 'reveal' }
    /** Revealed cards, top first; they remain on the stack until the selection is complete. */
    | { step: 'select'; mode: 'trade' | 'bargain'; cards: Card[] }
  );

export interface EndWindow {
  /** Turns left in the full round after the eliminating activation. */
  turnsRemaining: number;
  /** False until the activation that triggered the window has finished its turn. */
  started: boolean;
}

export type Phase =
  | 'selectCharacters'
  | 'placeCharacters'
  | 'placeBarriers'
  | 'turn'
  | 'activation'
  | 'trade'
  | 'restore'
  | 'gameOver';

/**
 * `deadlock` (confirmed ruling 29): a full round passed in which no ready character could move or
 * take a legal Action and nothing could be restored; scored normally.
 */
export type EndReason = 'noCards' | 'noCharacters' | 'lastCharacter' | 'deadlock';

export interface GameResult {
  reason: EndReason;
  /** Winning player indices (all members of a winning team); includes tied individual players/teams. */
  winners: number[];
}

export interface LogEntry {
  turn: number;
  player: number;
  type: string;
  text: string;
  data?: Record<string, unknown>;
}

export interface GameState {
  rulebook: typeof RULEBOOK;
  engineVersion: string;
  playtestRuleset: typeof PLAYTEST_RULESET;
  config: GameConfig;
  rng: number;
  phase: Phase;
  players: PlayerState[];
  /** Hero that most recently scored a card, regardless of which player took the turn. */
  lastClaimingCharacterId: string | null;
  currentPlayer: number;
  /** 1-based turn counter; 0 during setup. */
  turn: number;
  /** Player who acts next during setup placement. */
  setupPlayer: number;
  /** Player who acts next during Player Selection. */
  selectionPlayer: number;
  /** Player who started barrier placement; takes the first turn (confirmed ruling 24). */
  firstPlayer: number;
  /** Consecutive turns skipped with nothing to restore; drives the deadlock safeguard. */
  idleTurns: number;
  characterOrder: string[];
  characters: Record<string, CharacterState>;
  stacks: Stack[];
  deck: Card[];
  discard: Card[];
  barriers: Barrier[];
  wards: Ward[];
  blockedPositions: BlockedPosition[];
  /** Setup-roll count; Reshape may exceed it, up to 20 total barriers. */
  barrierCap: number;
  barriersToPlace: number;
  /** Characters returned exhausted by Undeath cannot be restored in that activation. */
  restoreExclusions: string[];
  /** Short-rested characters are reserved for their resting player's next turn. */
  restReservations: RestReservation[];
  /** A successful Hero Action check makes this turn's otherwise mandatory Restore optional. */
  restoreOptional: boolean;
  activation: Activation | null;
  pendingTrade: PendingTrade | null;
  /** Character activated this turn, which may not be restored in stage 4. */
  lastActivated: string | null;
  /** Last stack emptied by movement while the Action is still pending (Rulebook §Game End). */
  provisionalEnd: boolean;
  endWindow: EndWindow | null;
  result: GameResult | null;
  log: LogEntry[];
}

export type ActionTarget = Record<string, unknown>;

export type Command =
  | { type: 'selectCharacter'; characterId: string }
  | { type: 'placeCharacter'; characterId: string; pos: Pos }
  | { type: 'placeBarrier'; seg: SegmentKey }
  | { type: 'activate'; characterId: string }
  | { type: 'move'; to: Pos }
  | { type: 'dash'; to: Pos | null; roll?: number }
  | { type: 'shortRest' }
  | { type: 'noAction' }
  | { type: 'action'; target: ActionTarget; roll?: number }
  | { type: 'merchantReveal'; count: number }
  | { type: 'merchantBargainStart' }
  /** returnOrder lists the unkept revealed-card indexes from top to bottom. */
  | { type: 'merchantTrade'; keepIndex: number; returnOrder: number[] }
  | { type: 'merchantBargain'; keepIndex: number }
  | { type: 'bonusMove'; to: Pos | null }
  | { type: 'endActivation' }
  | { type: 'restore'; characterId: string }
  | { type: 'skipRestore' };

export type StrategicMonteCarloDecisionSource =
  | 'monteCarlo'
  | 'tacticalSearch'
  | 'forcedAction'
  | 'fallback'
  | 'seededSetup';

/** Reproducible bot provenance stored beside the legal engine command it selected. */
export interface StrategicMonteCarloDecisionDiagnostics {
  decisionSource?: StrategicMonteCarloDecisionSource;
  preselectedCandidates?: number;
  candidatesConsidered: number;
  rolloutsPerCandidate: number;
  completedRollouts: number;
  truncatedRollouts: number;
  observedWins: number;
  observedLosses: number;
  observedDraws: number;
  observedWinRate: number | null;
  averageScoreDifferential: number | null;
  averageFinalScore: number | null;
  averageFinishingPosition: number | null;
  averageEvaluatedUtility: number;
  selectedCandidateRank: number;
  candidateSelectionReason: string;
  candidateSources: {
    tactical: number;
    immediateScore: number;
    defensive: number;
    positional: number;
    strategicallyDistinct: number;
  };
  planAheadCommandMatched: boolean;
}

export interface BotDecisionRecord {
  type: 'botDecision';
  strategy: BotStrategy;
  rationale: string;
  command: Command;
  strategicMonteCarloDiagnostics?: StrategicMonteCarloDecisionDiagnostics;
}

export type HistoryCommand = Command | BotDecisionRecord;
