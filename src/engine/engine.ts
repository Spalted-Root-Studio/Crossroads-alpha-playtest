import { ALL_CHARACTERS, CORE_CHARACTERS, STARTER_CHARACTERS } from './characters';
import './characters';
import { getAction, hasAction } from './actions';
import { clone } from './clone';
import {
  boardSizeForMap,
  isAdjacent,
  isPerimeter,
  isPerimeterForSize,
  isValidSegment,
  perimeterForSize,
  pos,
  segmentsForSize,
  STARTER_SIZE,
  type Pos,
} from './board';
import { cardLabel, cardPoints, makeDeck } from './cards';
import { randInt, rollD20, shuffle } from './rng';
import {
  actionTargets,
  abilityCheckModifier,
  allStacksEmpty,
  canActivateCharacter,
  canMoveOrAct,
  charDef,
  charName,
  clearRestReservation,
  computeResult,
  dashDestinations,
  dashDifficultyClass,
  finishMovement,
  inPlay,
  isOccupied,
  isPositionBlocked,
  isSegmentBlocked,
  log,
  normalMoveDestinations,
  restoreSnapshot,
  restrainedByPaladin,
  recordSuccessfulClaim,
  stackAt,
  setupRoutesOk,
  takeSnapshot,
  usesEnhancedMovement,
} from './rules';
import {
  BOT_STRATEGIES,
  type ActionTarget,
  type Activation,
  type BotDecisionRecord,
  type BotStrategy,
  type Command,
  type EndReason,
  type GameConfig,
  type GameState,
  type HistoryCommand,
  type LogEntry,
  type PendingTrade,
} from './types';
import { decisionPlayerIndex, matchStandings, seatForPlayer } from './players';
import { ENGINE_VERSION, PLAYTEST_RULESET, RULEBOOK } from './version';

export class IllegalCommandError extends Error {
  override name = 'IllegalCommandError';
}

function illegal(message: string): never {
  throw new IllegalCommandError(message);
}

/** Crest sites printed on the board: Crown (3,3), Dragon (5,3), Tree (4,5). */
export const DEFAULT_STACK_POSITIONS: [Pos, Pos, Pos] = [pos(3, 3), pos(5, 3), pos(4, 5)];
export const STARTER_STACK_POSITIONS: [Pos] = [pos(3, 3, STARTER_SIZE)];
export const STARTER_CHARACTER_POSITIONS: Readonly<Record<string, Pos>> = {
  warrior: pos(0, 0, STARTER_SIZE),
  druid: pos(6, 0, STARTER_SIZE),
  ranger: pos(6, 6, STARTER_SIZE),
  merchant: pos(0, 6, STARTER_SIZE),
};

/** Playtest scope (designer ruling 21). */
export const LIMITS = { players: [2, 6], characters: [6, 12], stackSize: [3, 15], barriers: [0, 20] } as const;

const inRange = (n: number, [lo, hi]: readonly [number, number]) => Number.isInteger(n) && n >= lo && n <= hi;

// ---------- RNG on drafts ----------

function rand(draft: GameState, n: number): number {
  const [v, s] = randInt(draft.rng, n);
  draft.rng = s;
  return v;
}

function d20(draft: GameState): number {
  const [v, s] = rollD20(draft.rng);
  draft.rng = s;
  return v;
}

// ---------- Setup ----------

function validateConfig(config: GameConfig): void {
  if (!inRange(config.players.length, LIMITS.players)) illegal(`Players must be ${LIMITS.players.join('–')}`);
  if (config.map !== undefined && config.map !== 'standard' && config.map !== 'starter') illegal('Unknown board map');
  const boardSize = boardSizeForMap(config.map);
  if (config.matchMode !== undefined && config.matchMode !== 'freeForAll' && config.matchMode !== 'teams') {
    illegal('Unknown match mode');
  }
  if (config.matchMode === 'teams' && config.players.length !== 4 && config.players.length !== 6) {
    illegal('Team matches require 4 or 6 players');
  }
  if (config.seats !== undefined) {
    if (!Array.isArray(config.seats) || config.seats.length !== config.players.length) {
      illegal('One seat controller is required for each player');
    }
    for (const seat of config.seats) {
      if (!seat || typeof seat !== 'object') illegal('Invalid seat controller');
      if (seat.controller === 'human') {
        if (seat.strategy !== undefined) illegal('Human seats cannot specify a bot strategy');
      } else if (seat.controller === 'bot') {
        if (!(BOT_STRATEGIES as readonly string[]).includes(seat.strategy)) illegal('Unknown bot strategy');
      } else {
        illegal('Unknown seat controller');
      }
    }
  }
  const selection = config.characterSelection;
  if (config.map === 'starter' && selection) illegal('The Starter map uses a fixed Hero roster');
  if (selection) {
    if (selection.mode !== 'randomDraft' && selection.mode !== 'playerSelection') illegal('Unknown character selection mode');
    if (selection.pool !== 'coreOnly' && selection.pool !== 'mixed') illegal('Unknown character pool');
    if (!inRange(selection.count, LIMITS.characters)) illegal(`Selected characters must be ${LIMITS.characters.join('–')}`);
    const expectedPool = selection.pool === 'coreOnly' ? CORE_CHARACTERS : ALL_CHARACTERS;
    const expectedById = new Map(expectedPool.map((character) => [character.id, character]));
    if (
      selection.count > expectedPool.length ||
      config.characters.length !== expectedPool.length ||
      config.characters.some((character) => {
        const expected = expectedById.get(character.id);
        return (
          !expected ||
          character.name !== expected.name ||
          character.action !== expected.action ||
          character.dc !== expected.dc ||
          character.dashDc !== expected.dashDc ||
          JSON.stringify(character.passives ?? []) !== JSON.stringify(expected.passives ?? [])
        );
      })
    ) {
      illegal(`The ${selection.pool} pool must contain its complete canonical roster`);
    }
  } else if (
    config.map === 'starter' &&
    (config.characters.length !== STARTER_CHARACTERS.length ||
      STARTER_CHARACTERS.some((expected) => {
        const actual = config.characters.find((character) => character.id === expected.id);
        return (
          !actual ||
          actual.name !== expected.name ||
          actual.action !== expected.action ||
          actual.dc !== expected.dc ||
          actual.dashDc !== expected.dashDc ||
          JSON.stringify(actual.passives ?? []) !== JSON.stringify(expected.passives ?? [])
        );
      }))
  ) {
    illegal('The Starter map requires the fixed Warrior, Druid, Ranger and Merchant roster');
  } else if (config.map !== 'starter' && !inRange(config.characters.length, LIMITS.characters)) {
    illegal(`Characters must be ${LIMITS.characters.join('–')}`);
  }
  if (!inRange(config.stackSize, LIMITS.stackSize)) illegal(`Stack size must be ${LIMITS.stackSize.join('–')}`);
  if (!Number.isInteger(config.seed)) illegal('Seed must be an integer');
  if (config.barrierCount !== undefined && !inRange(config.barrierCount, LIMITS.barriers)) illegal('Barrier count must be 0–20');
  if (Object.hasOwn(config, 'attackRule')) illegal('Legacy Attack rules are not supported');
  const ids = new Set<string>();
  for (const c of config.characters) {
    if (ids.has(c.id)) illegal(`Duplicate character id "${c.id}"`);
    ids.add(c.id);
    if (c.dc !== undefined && !inRange(c.dc, [1, 20])) illegal(`Character ${c.id} needs a DC of 1–20`);
    if (c.dashDc !== undefined && !inRange(c.dashDc, [1, 20])) illegal(`Character ${c.id} needs a Dash DC of 1–20`);
    if (c.action !== undefined) {
      if (!hasAction(c.action)) illegal(`Unknown action "${c.action}" for ${c.id}`);
      if (c.action !== 'shift' && c.dc === undefined) illegal(`Character ${c.id} needs a DC of 1–20`);
    }
    if (c.passives !== undefined) {
      if (
        !Array.isArray(c.passives) ||
        c.passives.some((passive) => !['sanctuary', 'stride', 'trade', 'bargain', 'restrain', 'vault'].includes(passive))
      ) {
        illegal(`Unknown passive for ${c.id}`);
      }
      if (new Set(c.passives).size !== c.passives.length) illegal(`Duplicate passive for ${c.id}`);
    }
  }
  const stacks =
    config.stackPositions ?? (config.map === 'starter' ? STARTER_STACK_POSITIONS : DEFAULT_STACK_POSITIONS);
  const requiredStackCount = config.map === 'starter' ? 1 : 3;
  if (!Array.isArray(stacks) || stacks.length !== requiredStackCount || new Set(stacks).size !== requiredStackCount) {
    illegal(`${requiredStackCount} distinct stack position${requiredStackCount === 1 ? '' : 's'} required`);
  }
  for (const p of stacks) {
    // Rulebook §Setup: stacks sit near the centre with multiple routes, away from the perimeter start positions.
    if (!inRange(p, [0, boardSize * boardSize - 1]) || isPerimeterForSize(p, boardSize)) {
      illegal(`Stack position ${p} must be an interior intersection`);
    }
  }
  if (config.map === 'starter' && stacks[0] !== STARTER_STACK_POSITIONS[0]) {
    illegal('The Starter map has one central Tree stack position');
  }
}

/** Rulebook §Setup: starting positions are unoccupied perimeter intersections more than one normal move from every stack. */
function placementError(state: GameState, p: Pos): string | null {
  const boardSize = boardSizeForMap(state.config.map);
  if (!isPerimeterForSize(p, boardSize)) return `${p} is not a perimeter intersection`;
  if (isPositionBlocked(state, p)) return `${p} is blocked`;
  if (isOccupied(state, p)) return `${p} is occupied`;
  if (state.stacks.some((s) => s.pos === p || isAdjacent(s.pos, p, boardSize))) {
    return `${p} is within one move of a stack`;
  }
  return null;
}

function beginCharacterPlacement(draft: GameState, chooseStarter: boolean): void {
  if (chooseStarter) draft.setupPlayer = rand(draft, draft.players.length);
  draft.phase = 'placeCharacters';
  if (draft.config.map === 'starter') {
    for (const id of draft.characterOrder) {
      const position = STARTER_CHARACTER_POSITIONS[id];
      if (position === undefined) illegal(`The Starter map has no starting position for ${id}`);
      draft.characters[id]!.pos = position;
    }
    log(draft, 'placement', 'The four starter Heroes take their fixed corner positions');
    beginBarrierPhase(draft);
    return;
  }
  const placement = draft.config.characterPlacement ?? 'auto';
  if (placement === 'manual') return;
  if (placement === 'auto') {
    for (const id of draft.characterOrder) {
      const options = perimeterForSize(boardSizeForMap(draft.config.map)).filter((p) => placementError(draft, p) === null);
      draft.characters[id]!.pos = options[rand(draft, options.length)]!;
    }
  } else {
    for (const id of draft.characterOrder) {
      const p = placement[id];
      if (p === undefined) illegal(`No placement for ${id}`);
      const err = placementError(draft, p);
      if (err) illegal(err);
      draft.characters[id]!.pos = p;
    }
  }
  log(draft, 'placement', 'Characters placed on the perimeter');
  beginBarrierPhase(draft);
}

export function createGame(config: GameConfig): GameState {
  validateConfig(config);
  const n = config.players.length;
  const awaitingPlayerSelection = config.characterSelection?.mode === 'playerSelection';
  const initialCharacters = config.characterSelection ? [] : config.characters;
  const draft: GameState = {
    rulebook: RULEBOOK,
    engineVersion: ENGINE_VERSION,
    playtestRuleset: PLAYTEST_RULESET,
    config: clone(config),
    rng: config.seed >>> 0,
    phase: awaitingPlayerSelection ? 'selectCharacters' : 'placeCharacters',
    players: config.players.map((name) => ({ name, score: 0, claimed: [] })),
    lastClaimingCharacterId: null,
    currentPlayer: 0,
    turn: 0,
    setupPlayer: 0,
    selectionPlayer: 0,
    firstPlayer: 0,
    idleTurns: 0,
    characterOrder: initialCharacters.map((c) => c.id),
    characters: Object.fromEntries(
      initialCharacters.map((c) => [
        c.id,
        { id: c.id, pos: null, status: 'ready' as const, enhancedMovementUsed: false },
      ]),
    ),
    stacks: (config.stackPositions ?? (config.map === 'starter' ? STARTER_STACK_POSITIONS : DEFAULT_STACK_POSITIONS)).map(
      (p) => ({ pos: p, cards: [] }),
    ),
    deck: [],
    discard: [],
    barriers: [],
    wards: [],
    blockedPositions: [],
    barrierCap: 0,
    barriersToPlace: 0,
    restoreExclusions: [],
    restReservations: [],
    restoreOptional: false,
    activation: null,
    pendingTrade: null,
    lastActivated: null,
    provisionalEnd: false,
    endWindow: null,
    result: null,
    log: [],
  };
  log(
    draft,
    'setup',
    `Crossroads engine ${ENGINE_VERSION}, digital ruleset ${PLAYTEST_RULESET.version}, rulebook ${RULEBOOK.commit.slice(0, 7)}, seed ${config.seed}`,
  );
  draft.setupPlayer = rand(draft, n);

  const selection = config.characterSelection;
  if (selection?.mode === 'randomDraft') {
    const [shuffled, nextRng] = shuffle(config.characters, draft.rng);
    draft.rng = nextRng;
    const selected = shuffled.slice(0, selection.count);
    draft.characterOrder = selected.map((character) => character.id);
    draft.characters = Object.fromEntries(
      selected.map((character) => [
        character.id,
        { id: character.id, pos: null, status: 'ready' as const, enhancedMovementUsed: false },
      ]),
    );
    log(draft, 'randomDraft', `Random Draft selects ${selected.map((character) => character.name).join(', ')}`, {
      characterIds: draft.characterOrder,
      count: selected.length,
      pool: selection.pool,
    });
  } else if (awaitingPlayerSelection) {
    // Until selection finishes, setupPlayer is the deterministic random starting picker.
    draft.selectionPlayer = draft.setupPlayer;
    log(
      draft,
      'selectionStart',
      `${draft.players[draft.selectionPlayer]!.name} starts Player Selection`,
      { player: draft.selectionPlayer, count: selection!.count, pool: selection!.pool },
    );
    return draft;
  }
  beginCharacterPlacement(draft, false);
  return draft;
}

function beginBarrierPhase(draft: GameState): void {
  const roll = draft.config.barrierCount ?? d20(draft);
  draft.barrierCap = roll;
  draft.barriersToPlace = roll;
  draft.setupPlayer = rand(draft, draft.players.length);
  draft.firstPlayer = draft.setupPlayer;
  draft.phase = 'placeBarriers';
  log(draft, 'barrierRoll', `Barrier roll: ${roll}; ${draft.players[draft.setupPlayer]!.name} places first`, { roll });
  if (roll === 0 || legalBarrierSegments(draft).length === 0) dealAndStart(draft);
}

export function legalBarrierSegments(state: GameState): string[] {
  return segmentsForSize(boardSizeForMap(state.config.map)).filter(
    (seg) => !isSegmentBlocked(state, seg) && setupRoutesOk(state, seg),
  );
}

function dealAndStart(draft: GameState): void {
  if (draft.barriersToPlace > 0) log(draft, 'barrierSkip', `No legal barrier placements remain; ${draft.barriersToPlace} not placed`);
  draft.barriersToPlace = 0;
  const [deck, s] = shuffle(makeDeck(), draft.rng);
  draft.rng = s;
  for (const stack of draft.stacks) stack.cards = deck.splice(0, draft.config.stackSize);
  draft.deck = deck;
  // Confirmed ruling 24: the player who started barrier placement takes the first turn.
  draft.currentPlayer = draft.firstPlayer;
  draft.turn = 1;
  draft.phase = 'turn';
  log(draft, 'start', `${draft.players[draft.currentPlayer]!.name} takes the first turn`);
  startTurn(draft);
}

// ---------- Turn flow ----------

function startTurn(draft: GameState): void {
  draft.restReservations = draft.restReservations.filter(
    (reservation) =>
      reservation.player !== draft.currentPlayer &&
      draft.characters[reservation.characterId]?.status === 'ready' &&
      draft.characters[reservation.characterId]?.pos !== null,
  );
  draft.restoreOptional = false;
  draft.lastActivated = null;
  draft.provisionalEnd = false;
  if (inPlay(draft).some((c) => canMoveOrAct(draft, c.id))) {
    draft.idleTurns = 0;
    draft.phase = 'turn';
    return;
  }
  // Rulebook §Turn Sequence (confirmed ruling 27): if no character is ready, or none can make a legal
  // movement or Action, skip to Restore.
  log(draft, 'blockedTurn', 'No ready character can move or take a legal Action: skip to Restore');
  if (restoreCandidates(draft).length > 0) {
    draft.idleTurns = 0;
    draft.phase = 'restore';
    return;
  }
  // Confirmed ruling 29: once every player has skipped with nothing to restore and the board can no longer change,
  // the game ends and is scored normally.
  if (++draft.idleTurns >= draft.players.length) {
    log(draft, 'turnComplete', `${draft.players[draft.currentPlayer]!.name}'s turn is complete`, {
      player: draft.currentPlayer,
    });
    return endGame(draft, 'deadlock');
  }
  endTurn(draft);
}

export function restoreCandidates(state: GameState): string[] {
  return inPlay(state)
    .filter(
      (c) =>
        c.status === 'exhausted' &&
        c.id !== state.lastActivated &&
        !state.restoreExclusions.includes(c.id),
    )
    .map((c) => c.id);
}

function finishActivation(draft: GameState): void {
  const act = draft.activation!;
  const c = draft.characters[act.characterId]!;
  // Rulebook §Exhaust: Short Rest and a natural 20 skip it.
  if (c.status === 'ready' && act.choice !== 'shortRest' && !act.critical) c.status = 'exhausted';
  if (c.status !== 'ready') clearRestReservation(draft, c.id);
  c.enhancedMovementUsed = false;
  draft.lastActivated = act.characterId;
  draft.activation = null;
  log(draft, 'activationEnd', `${charName(draft, act.characterId)} is ${c.status}`, {
    characterId: act.characterId,
    status: c.status,
  });
  if (restoreCandidates(draft).length > 0) draft.phase = 'restore';
  else endTurn(draft);
}

function endTurn(draft: GameState): void {
  log(draft, 'turnComplete', `${draft.players[draft.currentPlayer]!.name}'s turn is complete`, {
    player: draft.currentPlayer,
  });
  draft.restoreExclusions = [];
  const w = draft.endWindow;
  if (w) {
    if (!w.started) w.started = true;
    else if (--w.turnsRemaining <= 0) {
      if (inPlay(draft).length <= 1) return endGame(draft, 'lastCharacter');
      draft.endWindow = null;
    }
  }
  draft.currentPlayer = (draft.currentPlayer + 1) % draft.players.length;
  draft.turn++;
  startTurn(draft);
}

function endGame(draft: GameState, reason: EndReason): void {
  draft.result = computeResult(draft, reason);
  draft.phase = 'gameOver';
  draft.activation = null;
  draft.provisionalEnd = false;
  const winners = matchStandings(draft.config, draft.players).filter((standing) =>
    standing.playerIndices.some((index) => draft.result!.winners.includes(index)),
  );
  const names = winners.map((standing) =>
    draft.config.matchMode === 'teams'
      ? `${standing.label} (${standing.playerIndices.map((index) => draft.players[index]!.name).join(' & ')})`
      : standing.label,
  ).join(' & ');
  log(draft, 'gameOver', `Game over (${reason}): ${names} ${winners.length > 1 ? 'share victory' : 'wins'}`, {
    ...draft.result,
  });
}

/** Rulebook §Game End. Returns true if the game is over. */
function checkEnd(draft: GameState): boolean {
  if (draft.result) return true;
  if (draft.turn === 0) return false;
  if (inPlay(draft).length === 0) {
    endGame(draft, 'noCharacters');
    return true;
  }
  if (allStacksEmpty(draft)) {
    const act = draft.activation;
    // Movement emptied the last stack before a pending Action: the end is provisional until it resolves.
    if (act && act.choice === null && actionTargets(draft, act.characterId).length > 0) {
      if (!draft.provisionalEnd) log(draft, 'provisionalEnd', 'Last card claimed; game end is provisional pending the Action');
      draft.provisionalEnd = true;
      return false;
    }
    endGame(draft, 'noCards');
    return true;
  }
  return false;
}

function settle(draft: GameState): void {
  if (draft.pendingTrade) return;
  if (checkEnd(draft)) return;
  const act = draft.activation;
  if (act && act.moved && act.choice !== null && !act.bonusMovePending) finishActivation(draft);
}

// ---------- Commands ----------

const canonical = (v: unknown): string =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? `{${Object.keys(v)
        .sort()
        .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
        .join(',')}}`
    : Array.isArray(v)
      ? `[${v.map(canonical).join(',')}]`
      : JSON.stringify(v);

export const sameTarget = (a: ActionTarget, b: ActionTarget) => canonical(a) === canonical(b);

function requireActivation(draft: GameState): Activation {
  if (draft.phase !== 'activation' || !draft.activation) illegal('No character is being activated');
  return draft.activation;
}

function requireChoiceOpen(draft: GameState): Activation {
  const act = requireActivation(draft);
  if (act.bonusMovePending) illegal('Resolve the bonus movement first');
  if (act.choice !== null) illegal('Action, Dash or Short Rest already chosen');
  return act;
}

function requireDestination(draft: GameState, id: string, to: Pos, kind: 'move' | 'dash' | 'bonusMove' = 'move'): void {
  const destinations = kind === 'dash' ? dashDestinations(draft, id) : normalMoveDestinations(draft, id);
  if (!destinations.includes(to)) {
    illegal(`${to} is not a legal ${kind === 'dash' ? 'Dash' : 'normal movement'} destination`);
  }
}

function targetStringForShift(target: ActionTarget): string {
  const sourceId = target.copyCharacterId;
  if (typeof sourceId !== 'string') illegal('Shift requires a copyable character');
  return sourceId;
}

function resolveCriticalBonus(draft: GameState): void {
  const act = draft.activation;
  if (!act?.critical || act.bonusMoveEvaluated || draft.pendingTrade) return;
  act.bonusMoveEvaluated = true;
  act.bonusMovePending = normalMoveDestinations(draft, act.characterId).length > 0;
  if (!act.bonusMovePending) log(draft, 'bonusForfeit', 'Bonus movement blocked and forfeited');
}

function tradeCommands(state: GameState, pending: PendingTrade): Command[] {
  if (pending.step === 'reveal') {
    const stack = stackAt(state, pending.stackPos);
    if (!stack || stack.cards.length === 0) throw new Error('Merchant Trade stack has no cards to reveal');
    const passives = charDef(state, pending.merchantId).passives ?? [];
    const commands: Command[] = [];
    if (passives.includes('trade')) {
      commands.push(
        ...Array.from({ length: Math.min(3, stack.cards.length) }, (_, index) => ({
          type: 'merchantReveal' as const,
          count: index + 1,
        })),
      );
    }
    if (passives.includes('bargain')) {
      commands.push({ type: 'merchantBargainStart' });
    }
    return commands;
  }
  const out: Command[] = [];
  for (let keepIndex = 0; keepIndex < pending.cards.length; keepIndex++) {
    if (pending.mode === 'bargain') {
      out.push({ type: 'merchantBargain', keepIndex });
      continue;
    }
    const returned = pending.cards.map((_, index) => index).filter((index) => index !== keepIndex);
    out.push({ type: 'merchantTrade', keepIndex, returnOrder: returned });
    if (returned.length === 2) out.push({ type: 'merchantTrade', keepIndex, returnOrder: returned.slice().reverse() });
  }
  return out;
}

interface AbilityCheckResult {
  succeeded: boolean;
  criticalSuccess: boolean;
}

function abilityCheck(
  draft: GameState,
  act: Activation,
  characterName: string,
  dc: number,
  manualRoll: number | undefined,
  target: ActionTarget,
  checkName: 'Action' | 'Dash',
): AbilityCheckResult {
  let roll: number;
  if (manualRoll !== undefined) {
    if (!draft.config.manualDice) illegal('Manual dice are disabled');
    if (!inRange(manualRoll, [1, 20])) illegal('A d20 roll must be 1–20');
    roll = manualRoll;
  } else {
    roll = d20(draft);
  }
  const modifier = abilityCheckModifier(draft, act.characterId);
  const total = roll + modifier;
  const data = { characterId: act.characterId, roll, dc, modifier, total, target, checkName };
  const subject = checkName === 'Dash' ? `${characterName} Dash` : characterName;
  if (roll === 1) {
    log(draft, 'check', `${subject} rolls a natural 1 – critical failure; all changes reversed`, data);
    const rollbackRange = { fromLogIndex: act.logStartIndex, throughLogIndex: draft.log.length };
    restoreSnapshot(draft, act.snapshot);
    log(draft, 'rollback', `${characterName}'s natural 1 reverses the activation's recorded effects`, rollbackRange);
    const c = draft.characters[act.characterId]!;
    c.pos = act.startPos;
    c.status = 'ready';
    act.moved = true;
    return { succeeded: false, criticalSuccess: false };
  }
  const modifierText = modifier === 0 ? '' : ` ${modifier > 0 ? '+' : ''}${modifier}`;
  if (roll !== 20 && total < dc) {
    log(draft, 'check', `${subject} rolls ${roll}${modifierText} vs DC ${dc} – failure`, data);
    return { succeeded: false, criticalSuccess: false };
  }
  log(
    draft,
    'check',
    `${subject} rolls ${roll === 20 ? 'a natural 20 – critical success' : `${roll}${modifierText} vs DC ${dc} – success`}`,
    data,
  );
  return { succeeded: true, criticalSuccess: roll === 20 };
}

function revealTrade(draft: GameState, count: number): void {
  if (draft.phase !== 'trade' || !draft.pendingTrade || draft.pendingTrade.step !== 'reveal') {
    illegal('No Merchant Trade reveal is pending');
  }
  const pending = draft.pendingTrade;
  const stack = stackAt(draft, pending.stackPos);
  if (
    !charDef(draft, pending.merchantId).passives?.includes('trade') ||
    !stack ||
    !inRange(count, [1, Math.min(3, stack.cards.length)])
  ) {
    illegal('Illegal Merchant Trade reveal count');
  }
  const cards = stack.cards.slice(-count).reverse();
  draft.pendingTrade = { ...pending, step: 'select', mode: 'trade', cards };
  log(draft, 'tradeReveal', `${charName(draft, pending.merchantId)} reveals ${cards.map(cardLabel).join(', ')} for Trade`, {
    characterId: pending.merchantId,
    stackPos: pending.stackPos,
    ability: 'trade',
    cards,
  });
}

function startBargain(draft: GameState): void {
  if (draft.phase !== 'trade' || !draft.pendingTrade || draft.pendingTrade.step !== 'reveal') {
    illegal('No Merchant claim is waiting for an ability choice');
  }
  const pending = draft.pendingTrade;
  if (!charDef(draft, pending.merchantId).passives?.includes('bargain')) illegal('Merchant Bargain is unavailable');
  const stack = stackAt(draft, pending.stackPos);
  if (!stack || stack.cards.length === 0) illegal('Merchant Bargain stack has no cards');
  const cards = stack.cards.slice(-Math.min(2, stack.cards.length)).reverse();
  draft.pendingTrade = { ...pending, step: 'select', mode: 'bargain', cards };
  log(draft, 'tradeReveal', `${charName(draft, pending.merchantId)} reveals ${cards.map(cardLabel).join(', ')} for Bargain`, {
    characterId: pending.merchantId,
    stackPos: pending.stackPos,
    ability: 'bargain',
    cards,
  });
}

function completeTrade(draft: GameState, cmd: Extract<Command, { type: 'merchantTrade' }>): void {
  if (
    draft.phase !== 'trade' ||
    !draft.pendingTrade ||
    draft.pendingTrade.step !== 'select' ||
    draft.pendingTrade.mode !== 'trade'
  ) {
    illegal('No Merchant Trade selection is pending');
  }
  const pending = draft.pendingTrade;
  if (!Array.isArray(cmd.returnOrder)) illegal('Illegal Merchant Trade selection');
  const legal = tradeCommands(draft, pending).some(
    (choice) =>
      choice.type === 'merchantTrade' &&
      choice.keepIndex === cmd.keepIndex &&
      choice.returnOrder.length === cmd.returnOrder.length &&
      choice.returnOrder.every((index, i) => index === cmd.returnOrder[i]),
  );
  if (!legal) illegal('Illegal Merchant Trade selection');
  const kept = pending.cards[cmd.keepIndex]!;
  const returned = cmd.returnOrder.map((index) => pending.cards[index]!);
  const stack = stackAt(draft, pending.stackPos);
  if (!stack) illegal('Merchant Trade stack no longer exists');
  const revealed = stack.cards.slice(-pending.cards.length).reverse();
  if (
    revealed.length !== pending.cards.length ||
    revealed.some((card, index) => card.rank !== pending.cards[index]!.rank || card.suit !== pending.cards[index]!.suit)
  ) {
    illegal('Merchant Trade cards no longer match the stack');
  }
  stack.cards.splice(stack.cards.length - pending.cards.length, pending.cards.length);
  stack.cards.push(...returned.slice().reverse());
  const player = draft.players[draft.currentPlayer]!;
  player.score += cardPoints(kept);
  player.claimed.push(kept);
  recordSuccessfulClaim(draft, pending.merchantId);
  log(draft, 'trade', `${charName(draft, pending.merchantId)} keeps ${cardLabel(kept)}`, {
    characterId: pending.merchantId,
    stackPos: pending.stackPos,
    kept,
    returned,
  });
  draft.pendingTrade = null;
  draft.phase = 'activation';
  resolveCriticalBonus(draft);
}

function completeBargain(draft: GameState, cmd: Extract<Command, { type: 'merchantBargain' }>): void {
  if (
    draft.phase !== 'trade' ||
    !draft.pendingTrade ||
    draft.pendingTrade.step !== 'select' ||
    draft.pendingTrade.mode !== 'bargain'
  ) {
    illegal('No Merchant Bargain selection is pending');
  }
  const pending = draft.pendingTrade;
  if (!tradeCommands(draft, pending).some((choice) => choice.type === 'merchantBargain' && choice.keepIndex === cmd.keepIndex)) {
    illegal('Illegal Merchant Bargain selection');
  }
  const kept = pending.cards[cmd.keepIndex]!;
  const discarded = pending.cards.filter((_, index) => index !== cmd.keepIndex);
  const stack = stackAt(draft, pending.stackPos);
  if (!stack) illegal('Merchant Bargain stack no longer exists');
  const revealed = stack.cards.slice(-pending.cards.length).reverse();
  if (
    revealed.length !== pending.cards.length ||
    revealed.some((card, index) => card.rank !== pending.cards[index]!.rank || card.suit !== pending.cards[index]!.suit)
  ) {
    illegal('Merchant Bargain cards no longer match the stack');
  }
  stack.cards.splice(stack.cards.length - pending.cards.length, pending.cards.length);
  draft.discard.push(...discarded);
  const player = draft.players[draft.currentPlayer]!;
  player.score += cardPoints(kept);
  player.claimed.push(kept);
  recordSuccessfulClaim(draft, pending.merchantId);
  log(draft, 'trade', `${charName(draft, pending.merchantId)} bargains for ${cardLabel(kept)}`, {
    characterId: pending.merchantId,
    stackPos: pending.stackPos,
    ability: 'bargain',
    kept,
    discarded,
  });
  draft.pendingTrade = null;
  draft.phase = 'activation';
  resolveCriticalBonus(draft);
}

export interface ApplyResult {
  state: GameState;
  events: LogEntry[];
}

function applyCommandInternal(state: GameState, cmd: Command, decision?: BotDecisionRecord): ApplyResult {
  if (state.result) illegal('The game is over');
  // Log entries are never mutated, so share them instead of deep-copying an ever-growing log.
  const draft: GameState = clone({ ...state, log: [] });
  draft.log = state.log.slice();
  const logStart = draft.log.length;
  if (decision) {
    const player = decisionPlayerIndex(state);
    const strategy =
      decision.strategy === 'pointFocused'
        ? 'Point-focused'
        : decision.strategy === 'obstructionFocused'
          ? 'Obstruction-focused'
          : decision.strategy === 'planAhead'
            ? 'Plan ahead'
            : decision.strategy === 'strategicMonteCarlo'
              ? 'Strategic Monte Carlo'
              : 'Hybrid';
    draft.log.push({
      turn: state.turn,
      player,
      type: 'botDecision',
      text: `${state.players[player]!.name} (${strategy} bot) chooses ${decision.command.type}: ${decision.rationale}`,
      data: {
        strategy: decision.strategy,
        command: decision.command,
        rationale: decision.rationale,
        ...(decision.strategicMonteCarloDiagnostics
          ? { strategicMonteCarloDiagnostics: decision.strategicMonteCarloDiagnostics }
          : {}),
      },
    });
  }
  execute(draft, cmd);
  settle(draft);
  return { state: draft, events: draft.log.slice(logStart) };
}

export function apply(state: GameState, cmd: Command): ApplyResult {
  return applyCommandInternal(state, cmd);
}

/** Applies a bot's choice only if it matches an engine-provided legal command for that bot seat. */
export function applyBotDecision(state: GameState, decision: BotDecisionRecord): ApplyResult {
  if (state.result) illegal('The game is over');
  const player = decisionPlayerIndex(state);
  const seat = seatForPlayer(state.config, player);
  if (seat.controller !== 'bot' || seat.strategy !== decision.strategy) {
    illegal('The active seat is not assigned to this bot strategy');
  }
  if (typeof decision.rationale !== 'string' || decision.rationale.trim().length === 0) {
    illegal('A bot decision rationale is required');
  }
  if (!legalCommands(state).some((command) => canonical(command) === canonical(decision.command))) {
    illegal('The bot selected a command that the engine did not offer');
  }
  return applyCommandInternal(state, decision.command, decision);
}

export function reduce(state: GameState, cmd: Command): GameState {
  return apply(state, cmd).state;
}

function execute(draft: GameState, cmd: Command): void {
  switch (cmd.type) {
    case 'selectCharacter': {
      const selection = draft.config.characterSelection;
      if (draft.phase !== 'selectCharacters' || selection?.mode !== 'playerSelection') {
        illegal('Not selecting characters');
      }
      if (draft.characterOrder.length >= selection.count) illegal('The shared character pool is already complete');
      const character = draft.config.characters.find((candidate) => candidate.id === cmd.characterId);
      if (!character) illegal(`Unknown character ${cmd.characterId}`);
      if (draft.characterOrder.includes(character.id)) illegal(`${character.id} is already selected`);
      draft.characterOrder.push(character.id);
      draft.characters[character.id] = {
        id: character.id,
        pos: null,
        status: 'ready',
        enhancedMovementUsed: false,
      };
      log(
        draft,
        'selectCharacter',
        `${draft.players[draft.selectionPlayer]!.name} selects ${character.name}`,
        { characterId: character.id, player: draft.selectionPlayer },
      );
      if (draft.characterOrder.length === selection.count) {
        log(draft, 'selectionComplete', `The shared pool is complete with ${selection.count} characters`);
        beginCharacterPlacement(draft, true);
      } else {
        draft.selectionPlayer = (draft.selectionPlayer + 1) % draft.players.length;
      }
      return;
    }
    case 'placeCharacter': {
      if (draft.phase !== 'placeCharacters') illegal('Not placing characters');
      const c = draft.characters[cmd.characterId];
      if (!c) illegal(`Unknown character ${cmd.characterId}`);
      if (c.pos !== null) illegal(`${cmd.characterId} is already placed`);
      const err = placementError(draft, cmd.pos);
      if (err) illegal(err);
      c.pos = cmd.pos;
      log(draft, 'placeCharacter', `${draft.players[draft.setupPlayer]!.name} places ${charName(draft, c.id)} at ${cmd.pos}`);
      draft.setupPlayer = (draft.setupPlayer + 1) % draft.players.length;
      if (inPlay(draft).every((x) => x.pos !== null)) beginBarrierPhase(draft);
      return;
    }
    case 'placeBarrier': {
      if (draft.phase !== 'placeBarriers') illegal('Not placing barriers');
      if (!isValidSegment(cmd.seg, boardSizeForMap(draft.config.map))) illegal(`Invalid segment ${cmd.seg}`);
      if (isSegmentBlocked(draft, cmd.seg)) illegal('A segment can hold only one barrier');
      if (!setupRoutesOk(draft, cmd.seg)) illegal('Each stack must keep a route from at least one character');
      draft.barriers.push({ seg: cmd.seg });
      log(draft, 'placeBarrier', `${draft.players[draft.setupPlayer]!.name} places a barrier on ${cmd.seg}`);
      draft.barriersToPlace--;
      draft.setupPlayer = (draft.setupPlayer + 1) % draft.players.length;
      if (draft.barriersToPlace === 0 || legalBarrierSegments(draft).length === 0) dealAndStart(draft);
      return;
    }
    case 'activate': {
      if (draft.phase !== 'turn') illegal('Cannot activate now');
      const c = draft.characters[cmd.characterId];
      if (!c || c.status !== 'ready' || c.pos === null) illegal(`${cmd.characterId} is not a ready character`);
      if (!canActivateCharacter(draft, c.id)) illegal(`${cmd.characterId} is reserved for its player's next turn`);
      const expiredWards = draft.wards.filter((ward) => ward.creatorId === c.id);
      if (expiredWards.length > 0) {
        draft.wards = draft.wards.filter((ward) => ward.creatorId !== c.id);
        log(draft, 'wardExpire', `${charName(draft, c.id)}'s Ward expires`);
      }
      const expiredBlocks = draft.blockedPositions.filter((blocked) => blocked.creatorId === c.id);
      if (expiredBlocks.length > 0) {
        draft.blockedPositions = draft.blockedPositions.filter((blocked) => blocked.creatorId !== c.id);
        log(draft, 'blockExpire', `${charName(draft, c.id)}'s Block expires`);
      }
      draft.activation = {
        characterId: c.id,
        startPos: c.pos,
        logStartIndex: 0,
        moved: false,
        choice: null,
        critical: false,
        bonusMovePending: false,
        bonusMoveEvaluated: false,
        snapshot: takeSnapshot(draft),
      };
      draft.phase = 'activation';
      log(draft, 'activate', `${draft.players[draft.currentPlayer]!.name} activates ${charName(draft, c.id)}`, { characterId: c.id });
      draft.activation.logStartIndex = draft.log.length;
      return;
    }
    case 'move': {
      const act = requireActivation(draft);
      if (act.bonusMovePending) illegal('Resolve the bonus movement first');
      if (act.moved) illegal('Already moved this activation');
      requireDestination(draft, act.characterId, cmd.to);
      const from = draft.characters[act.characterId]!.pos!;
      if (usesEnhancedMovement(draft, act.characterId, from, cmd.to)) {
        draft.characters[act.characterId]!.enhancedMovementUsed = true;
      }
      finishMovement(draft, act.characterId, from, cmd.to, 'normal');
      act.moved = true;
      return;
    }
    case 'dash': {
      const act = requireChoiceOpen(draft);
      if (restrainedByPaladin(draft, act.characterId)) illegal('Dash is prohibited by Paladin Restrain');
      // A blocked Dash is forfeited (ruling 3); confirmed ruling 25 also lets the player decline a legal one.
      if (cmd.to === null) {
        if (cmd.roll !== undefined) illegal('A forfeited Dash does not take a check');
        act.choice = 'dash';
        return void log(draft, 'dashForfeit', 'Dash forfeited', { characterId: act.characterId });
      }
      requireDestination(draft, act.characterId, cmd.to, 'dash');
      act.choice = 'dash';
      const character = charDef(draft, act.characterId);
      const check = abilityCheck(
        draft,
        act,
        character.name,
        dashDifficultyClass(draft, act.characterId),
        cmd.roll,
        { to: cmd.to },
        'Dash',
      );
      if (!check.succeeded) return;
      const from = draft.characters[act.characterId]!.pos!;
      if (usesEnhancedMovement(draft, act.characterId, from, cmd.to)) {
        draft.characters[act.characterId]!.enhancedMovementUsed = true;
      }
      finishMovement(draft, act.characterId, from, cmd.to, 'dash');
      if (check.criticalSuccess && draft.characters[act.characterId]!.status === 'ready') {
        act.critical = true;
        resolveCriticalBonus(draft);
      }
      return;
    }
    case 'shortRest': {
      const act = requireChoiceOpen(draft);
      if (restrainedByPaladin(draft, act.characterId)) illegal('Short Rest is prohibited by Paladin Restrain');
      act.choice = 'shortRest';
      draft.restReservations = [
        ...draft.restReservations.filter((reservation) => reservation.characterId !== act.characterId),
        { characterId: act.characterId, player: draft.currentPlayer },
      ];
      log(draft, 'shortRest', `${charName(draft, act.characterId)} takes a Short Rest`, { characterId: act.characterId });
      return;
    }
    case 'noAction': {
      const act = requireChoiceOpen(draft);
      if (actionTargets(draft, act.characterId).length > 0) illegal('No Action is only allowed without a legal Action');
      act.choice = 'none';
      log(draft, 'noAction', `${charName(draft, act.characterId)} takes no Action`, { characterId: act.characterId });
      return;
    }
    case 'action': {
      const act = requireChoiceOpen(draft);
      const def = charDef(draft, act.characterId);
      if (!def.action) illegal(`${def.name} has no Action`);
      if (!actionTargets(draft, act.characterId).some((t) => sameTarget(t, cmd.target))) illegal('Illegal Action target');
      const checkDef = def.action === 'shift' ? charDef(draft, targetStringForShift(cmd.target)) : def;
      if (def.action === 'shift' || (act.characterId === 'sorcerer' && def.action === 'teleport')) {
        act.moved = true;
      }
      act.choice = 'action';
      const dc = checkDef.dc!;
      const check = abilityCheck(draft, act, def.name, dc, cmd.roll, cmd.target, 'Action');
      if (!check.succeeded) return;
      draft.restoreOptional = true;
      getAction(def.action).resolve(draft, act.characterId, cmd.target);
      if (check.criticalSuccess && draft.characters[act.characterId]!.status === 'ready') {
        act.critical = true;
        resolveCriticalBonus(draft);
      }
      return;
    }
    case 'merchantTrade': {
      completeTrade(draft, cmd);
      return;
    }
    case 'merchantBargainStart': {
      startBargain(draft);
      return;
    }
    case 'merchantBargain': {
      completeBargain(draft, cmd);
      return;
    }
    case 'merchantReveal': {
      revealTrade(draft, cmd.count);
      return;
    }
    case 'bonusMove': {
      const act = requireActivation(draft);
      if (!act.bonusMovePending) illegal('No bonus movement pending');
      act.bonusMovePending = false;
      // Confirmed ruling 26: the natural-20 bonus movement may be declined even when a move is legal.
      if (cmd.to === null) return void log(draft, 'bonusForfeit', 'Bonus movement forfeited');
      requireDestination(draft, act.characterId, cmd.to);
      const from = draft.characters[act.characterId]!.pos!;
      if (usesEnhancedMovement(draft, act.characterId, from, cmd.to)) {
        draft.characters[act.characterId]!.enhancedMovementUsed = true;
      }
      finishMovement(draft, act.characterId, from, cmd.to, 'bonus');
      return;
    }
    case 'endActivation': {
      const act = requireActivation(draft);
      if (act.choice === null) illegal('Choose Action, Dash, Short Rest or no Action first');
      if (act.bonusMovePending) illegal('Resolve the bonus movement first');
      finishActivation(draft);
      return;
    }
    case 'restore': {
      if (draft.phase !== 'restore') illegal('Not in the Restore stage');
      if (!restoreCandidates(draft).includes(cmd.characterId)) illegal(`${cmd.characterId} cannot be restored`);
      draft.characters[cmd.characterId]!.status = 'ready';
      clearRestReservation(draft, cmd.characterId);
      log(draft, 'restore', `${charName(draft, cmd.characterId)} is restored`, { characterId: cmd.characterId });
      endTurn(draft);
      return;
    }
    case 'skipRestore': {
      if (draft.phase !== 'restore' || restoreCandidates(draft).length === 0) illegal('No restoration choice is pending');
      if (!draft.restoreOptional) illegal('Restore is mandatory this turn');
      log(draft, 'skipRestore', `${draft.players[draft.currentPlayer]!.name} skips Restore`);
      endTurn(draft);
      return;
    }
    default: {
      const never: never = cmd;
      illegal(`Unknown command ${JSON.stringify(never)}`);
    }
  }
}

// ---------- Queries ----------

/** Every legal command in the current state (drives UI highlighting and bots). */
export function legalCommands(state: GameState): Command[] {
  const out: Command[] = [];
  switch (state.phase) {
    case 'selectCharacters': {
      const selection = state.config.characterSelection;
      if (!selection || selection.mode !== 'playerSelection') break;
      if (state.characterOrder.length < selection.count) {
        for (const character of state.config.characters) {
          if (!state.characterOrder.includes(character.id)) {
            out.push({ type: 'selectCharacter', characterId: character.id });
          }
        }
      }
      break;
    }
    case 'placeCharacters':
      for (const id of state.characterOrder) {
        if (state.characters[id]!.pos !== null) continue;
        for (const p of perimeterForSize(boardSizeForMap(state.config.map))) {
          if (placementError(state, p) === null) out.push({ type: 'placeCharacter', characterId: id, pos: p });
        }
      }
      break;
    case 'placeBarriers':
      for (const seg of legalBarrierSegments(state)) out.push({ type: 'placeBarrier', seg });
      break;
    case 'turn':
      for (const c of inPlay(state)) {
        if (c.status === 'ready' && canActivateCharacter(state, c.id)) {
          out.push({ type: 'activate', characterId: c.id });
        }
      }
      break;
    case 'activation': {
      const act = state.activation!;
      const moveDests = normalMoveDestinations(state, act.characterId);
      const dashDests = dashDestinations(state, act.characterId);
      if (act.bonusMovePending) {
        for (const to of moveDests) out.push({ type: 'bonusMove', to });
        out.push({ type: 'bonusMove', to: null });
        break;
      }
      if (!act.moved) for (const to of moveDests) out.push({ type: 'move', to });
      if (act.choice === null) {
        if (!restrainedByPaladin(state, act.characterId)) {
          for (const to of dashDests) out.push({ type: 'dash', to });
          out.push({ type: 'dash', to: null });
          out.push({ type: 'shortRest' });
        }
        const targets = actionTargets(state, act.characterId);
        for (const target of targets) out.push({ type: 'action', target });
        if (targets.length === 0) out.push({ type: 'noAction' });
      } else out.push({ type: 'endActivation' });
      break;
    }
    case 'trade':
      if (state.pendingTrade) out.push(...tradeCommands(state, state.pendingTrade));
      break;
    case 'restore': {
      const candidates = restoreCandidates(state);
      for (const id of candidates) out.push({ type: 'restore', characterId: id });
      if (candidates.length > 0 && state.restoreOptional) out.push({ type: 'skipRestore' });
      break;
    }
    case 'gameOver':
      break;
  }
  return out;
}

/** Deterministically rebuild a game from its config and command log. */
export function replay(config: GameConfig, commands: readonly HistoryCommand[]): GameState {
  return commands.reduce(
    (state, command) =>
      command.type === 'botDecision'
        ? applyBotDecision(state, command).state
        : reduce(state, command),
    createGame(config),
  );
}
