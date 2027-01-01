// Shared rule helpers. Functions taking `draft` mutate it; others are pure queries.
import { clone } from './clone';
import { getAction } from './actions';
import {
  boardSizeForMap,
  DIRECTIONS,
  inBounds,
  isAdjacent,
  neighbors,
  pos,
  reachable,
  segKey,
  xy,
  type Pos,
  type SegmentKey,
} from './board';
import { cardLabel, cardPoints } from './cards';
import type { ActionTarget, CharacterState, EndReason, GameResult, GameState, PassiveId, Snapshot } from './types';
import { decisionPlayerIndex, matchStandings } from './players';

export function log(draft: GameState, type: string, text: string, data?: Record<string, unknown>): void {
  draft.log.push({ turn: draft.turn, player: decisionPlayerIndex(draft), type, text, ...(data ? { data } : {}) });
}

export function charName(state: GameState, id: string): string {
  return state.config.characters.find((c) => c.id === id)?.name ?? id;
}

export function charDef(state: GameState, id: string) {
  const def = state.config.characters.find((c) => c.id === id);
  if (!def) throw new Error(`Unknown character "${id}"`);
  return def;
}

export function hasPassive(state: GameState, characterId: string, passive: PassiveId): boolean {
  return charDef(state, characterId).passives?.includes(passive) ?? false;
}

export function inPlay(state: GameState): CharacterState[] {
  return state.characterOrder.map((id) => state.characters[id]!).filter((c) => c.status !== 'eliminated');
}

export function characterAt(state: GameState, p: Pos): CharacterState | undefined {
  return inPlay(state).find((c) => c.pos === p);
}

export const isOccupied = (state: GameState, p: Pos) => characterAt(state, p) !== undefined;

export function isSegmentBlocked(state: GameState, seg: SegmentKey): boolean {
  return state.barriers.some((b) => b.seg === seg);
}

export function isPositionBlocked(state: GameState, position: Pos): boolean {
  return state.blockedPositions.some((blocked) => blocked.position === position);
}

/** Legal one-segment steps from a position, without character-specific movement bonuses. */
export function ordinaryMovementDestinationsFrom(state: GameState, from: Pos): Pos[] {
  if (isPositionBlocked(state, from)) return [];
  const size = boardSizeForMap(state.config.map);
  const out: Pos[] = [];
  for (const [dx, dy] of DIRECTIONS) {
    const [x, y] = xy(from, size);
    if (!inBounds(x + dx, y + dy, size)) continue;
    const next = pos(x + dx, y + dy, size);
    if (
      isSegmentBlocked(state, segKey(from, next, size)) ||
      isOccupied(state, next) ||
      isPositionBlocked(state, next)
    ) continue;
    out.push(next);
  }
  return out;
}

/** Rulebook §Normal Movement; Stride enhances Dash only. */
export function movementDestinationsFrom(
  state: GameState,
  characterId: string,
  from: Pos,
  allowStride = false,
): Pos[] {
  if (restrainedByPaladin(state, characterId)) return ordinaryMovementDestinationsFrom(state, from);
  const enhancedAvailable = !state.characters[characterId]?.enhancedMovementUsed;
  if (!allowStride || !hasPassive(state, characterId, 'stride') || !enhancedAvailable) {
    return ordinaryMovementDestinationsFrom(state, from);
  }
  const size = boardSizeForMap(state.config.map);
  const out: Pos[] = [];
  for (const [dx, dy] of DIRECTIONS) {
    let current = from;
    for (let distance = 1; distance <= 3; distance++) {
      const [x, y] = xy(current, size);
      if (!inBounds(x + dx, y + dy, size)) break;
      const next = pos(x + dx, y + dy, size);
      if (
        isSegmentBlocked(state, segKey(current, next, size)) ||
        isOccupied(state, next) ||
        isPositionBlocked(state, next)
      ) break;
      out.push(next);
      current = next;
    }
  }
  return out;
}

/** Possible endpoints for Monk Vault Dash: two connected segments, with up to one obstruction ignored. */
export function vaultDestinationsFrom(state: GameState, characterId: string, from: Pos): Pos[] {
  if (isPositionBlocked(state, from) || restrainedByPaladin(state, characterId)) return [];
  const size = boardSizeForMap(state.config.map);
  const destinations = new Set<Pos>();
  for (const first of neighbors(from, size)) {
    if (isPositionBlocked(state, first)) continue;
    const firstObstructions =
      Number(isSegmentBlocked(state, segKey(from, first, size))) + Number(isOccupied(state, first));
    if (firstObstructions > 1) continue;
    for (const second of neighbors(first, size)) {
      if (second === from || isOccupied(state, second) || isPositionBlocked(state, second)) continue;
      const obstructions = firstObstructions + Number(isSegmentBlocked(state, segKey(first, second, size)));
      if (obstructions <= 1) destinations.add(second);
    }
  }
  return [...destinations];
}

export function usesEnhancedMovement(state: GameState, characterId: string, from: Pos, to: Pos): boolean {
  const character = state.characters[characterId];
  if (
    !character ||
    character.enhancedMovementUsed ||
    !hasPassive(state, characterId, 'stride')
  ) {
    return false;
  }
  return !ordinaryMovementDestinationsFrom(state, from).includes(to);
}

export function normalMoveDestinations(state: GameState, characterId: string): Pos[] {
  const c = state.characters[characterId];
  return !c || c.pos === null ? [] : movementDestinationsFrom(state, characterId, c.pos);
}

export function dashDestinations(state: GameState, characterId: string): Pos[] {
  const c = state.characters[characterId];
  if (!c || c.pos === null) return [];
  if (hasPassive(state, characterId, 'vault')) return vaultDestinationsFrom(state, characterId, c.pos);
  return movementDestinationsFrom(state, characterId, c.pos, true);
}

export function dashDifficultyClass(state: GameState, characterId: string): number {
  const definition = charDef(state, characterId);
  return definition.dashDc ?? definition.dc ?? 10;
}

export function restReservationOwner(state: GameState, characterId: string): number | undefined {
  return state.restReservations.find((reservation) => reservation.characterId === characterId)?.player;
}

export function canActivateCharacter(state: GameState, characterId: string): boolean {
  const owner = restReservationOwner(state, characterId);
  return owner === undefined || owner === state.currentPlayer;
}

export function clearRestReservation(draft: GameState, characterId: string): void {
  draft.restReservations = draft.restReservations.filter((reservation) => reservation.characterId !== characterId);
}

/** Whether a stack is reachable using at most `maxMoves` legal one-segment moves. */
export function stackWithinMoves(state: GameState, characterId: string, stackPos: Pos, maxMoves: number): boolean {
  const start = state.characters[characterId]?.pos;
  if (
    start === undefined ||
    start === null ||
    isPositionBlocked(state, start) ||
    isPositionBlocked(state, stackPos)
  ) {
    return false;
  }
  const queue: Array<{ pos: Pos; distance: number }> = [{ pos: start, distance: 0 }];
  const seen = new Set<Pos>([start]);
  const size = boardSizeForMap(state.config.map);
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current.pos === stackPos) return true;
    if (current.distance === maxMoves) continue;
    for (const next of neighbors(current.pos, size)) {
      if (seen.has(next) || isSegmentBlocked(state, segKey(current.pos, next, size))) continue;
      if (isPositionBlocked(state, next)) continue;
      if (isOccupied(state, next) && next !== stackPos) continue;
      seen.add(next);
      queue.push({ pos: next, distance: current.distance + 1 });
    }
  }
  return false;
}

export function actionTargets(state: GameState, characterId: string): ActionTarget[] {
  const def = charDef(state, characterId);
  return def.action ? actionTargetsFor(state, characterId, def.action) : [];
}

export function actionTargetsFor(state: GameState, characterId: string, actionId: string): ActionTarget[] {
  return getAction(actionId)
    .targets(state, characterId)
    .filter((target) => {
      const targetId = target.characterId;
      if (typeof targetId !== 'string') return true;
      return !state.wards.some((ward) => ward.position === state.characters[targetId]?.pos);
    });
}

/** Rulebook §Turn Sequence: a ready character counts as playable if it can make a legal movement or Action. */
export function canMoveOrAct(state: GameState, characterId: string): boolean {
  const c = state.characters[characterId];
  if (!c || c.status !== 'ready' || c.pos === null || !canActivateCharacter(state, characterId)) return false;
  return (
    normalMoveDestinations(state, characterId).length > 0 ||
    (!restrainedByPaladin(state, characterId) && dashDestinations(state, characterId).length > 0) ||
    actionTargets(state, characterId).length > 0
  );
}

export function stackAt(state: GameState, p: Pos) {
  return state.stacks.find((s) => s.pos === p);
}

export const allStacksEmpty = (state: GameState) => state.stacks.every((s) => s.cards.length === 0);

function beginMerchantTrade(draft: GameState, merchantId: string, stackPos: Pos): void {
  draft.pendingTrade = { step: 'reveal', merchantId, stackPos };
  draft.phase = 'trade';
}

function canClaimAtActivationStart(state: GameState, characterId: string): boolean {
  const activationSnapshot = state.activation?.snapshot;
  return activationSnapshot !== undefined && activationSnapshot.lastClaimingCharacterId !== characterId;
}

export function recordSuccessfulClaim(draft: GameState, characterId: string): void {
  draft.lastClaimingCharacterId = characterId;
}

/**
 * Rulebook §Claiming Cards: a Hero finishing an individual movement on a stack it did not start
 * that movement on claims the top card for the current player if it was eligible at activation start.
 */
export type MovementKind = 'normal' | 'dash' | 'bonus' | 'ability';

export function finishMovement(
  draft: GameState,
  characterId: string,
  from: Pos,
  to: Pos,
  movementKind: MovementKind = 'ability',
): void {
  if (isPositionBlocked(draft, to)) throw new Error('Movement cannot enter a Blocked intersection');
  const c = draft.characters[characterId]!;
  c.pos = to;
  const stack = stackAt(draft, to);
  const stackClaimOpportunity = from !== to && (stack?.cards.length ?? 0) > 0;
  const claimOpportunity = stackClaimOpportunity && canClaimAtActivationStart(draft, characterId);
  log(draft, 'move', `${charName(draft, characterId)} moves ${from} → ${to}`, {
    characterId,
    from,
    to,
    claimOpportunity,
    movementKind,
  });
  if (!stackClaimOpportunity || !stack) return;
  if (!claimOpportunity) {
    const blockedText = draft.activation
      ? `${charName(draft, characterId)} cannot claim this activation; it was the Last Claimant when the activation began`
      : `${charName(draft, characterId)} cannot claim outside an activation`;
    log(draft, 'claimBlocked', blockedText, { characterId });
    return;
  }
  if (hasPassive(draft, characterId, 'trade') || hasPassive(draft, characterId, 'bargain')) {
    beginMerchantTrade(draft, characterId, to);
    return;
  }
  const card = stack.cards.pop()!;
  const player = draft.players[draft.currentPlayer]!;
  player.score += cardPoints(card);
  player.claimed.push(card);
  recordSuccessfulClaim(draft, characterId);
  log(draft, 'claim', `${player.name} claims ${cardLabel(card)} (${cardPoints(card)}) with ${charName(draft, characterId)}`, {
    characterId,
    card,
  });
}

/** Sanctuary protects a Cleric when a third character was adjacent before the attack. */
export function sanctuaryProtects(state: GameState, clericId: string, attackerId: string): boolean {
  const cleric = state.characters[clericId];
  if (!cleric || cleric.pos === null || !hasPassive(state, clericId, 'sanctuary')) return false;
  const size = boardSizeForMap(state.config.map);
  return inPlay(state).some(
    (c) => c.id !== clericId && c.id !== attackerId && c.pos !== null && isAdjacent(cleric.pos!, c.pos, size),
  );
}

export function restrainedByPaladin(state: GameState, characterId: string): boolean {
  const character = state.characters[characterId];
  if (!character || character.pos === null) return false;
  const size = boardSizeForMap(state.config.map);
  return inPlay(state).some(
    (paladin) =>
      paladin.id !== characterId &&
      paladin.status === 'ready' &&
      paladin.pos !== null &&
      hasPassive(state, paladin.id, 'restrain') &&
      isAdjacent(character.pos!, paladin.pos, size),
  );
}

/** Paladin's Restrain is a -2 modifier; natural 1 and 20 are handled separately by the engine. */
export function abilityCheckModifier(state: GameState, characterId: string): number {
  return restrainedByPaladin(state, characterId) ? -2 : 0;
}

/** Eliminate a character; starts the full-round window when one character remains (Rulebook §Game End, ruling 20). */
export function eliminateCharacter(draft: GameState, characterId: string, attackerId: string): void {
  const c = draft.characters[characterId]!;
  const position = c.pos;
  c.status = 'eliminated';
  c.pos = null;
  clearRestReservation(draft, characterId);
  log(draft, 'eliminate', `${charName(draft, characterId)} is eliminated`, { characterId, attackerId, position });
  if (inPlay(draft).length === 1 && !draft.endWindow) {
    draft.endWindow = { turnsRemaining: draft.players.length, started: false };
    log(draft, 'endWindow', 'One character remains: a final full round begins after this activation');
  }
}

/** Return an eliminated character to play; cancels any full-round window (ruling 20). */
export function returnCharacter(
  draft: GameState,
  characterId: string,
  to: Pos,
  status: 'ready' | 'exhausted',
  excludeFromRestore = false,
  actorId?: string,
): void {
  if (isOccupied(draft, to) || isPositionBlocked(draft, to)) {
    throw new Error('Return destination is occupied or blocked');
  }
  const c = draft.characters[characterId]!;
  c.status = status;
  c.pos = to;
  clearRestReservation(draft, characterId);
  c.enhancedMovementUsed = false;
  if (excludeFromRestore) draft.restoreExclusions = [...new Set([...draft.restoreExclusions, characterId])];
  log(draft, 'return', `${charName(draft, characterId)} returns ${status} at ${to}`, {
    characterId,
    to,
    status,
    ...(actorId === undefined ? {} : { actorId }),
  });
  if (draft.endWindow && inPlay(draft).length > 1) {
    draft.endWindow = null;
    log(draft, 'endWindow', 'The final-round window is cancelled');
  }
}

/**
 * Setup barrier check (Rulebook §Setup, confirmed ruling 28): each stack keeps a legal route from at
 * least one placed character; only barriers block, characters do not.
 */
export function setupRoutesOk(state: GameState, extraBarrier?: SegmentKey): boolean {
  const size = boardSizeForMap(state.config.map);
  const blocked = new Set(state.barriers.map((b) => b.seg));
  if (extraBarrier) blocked.add(extraBarrier);
  const starts = inPlay(state).flatMap((c) => (c.pos === null ? [] : [c.pos]));
  // Routes are undirected, so search from each stack rather than from each character.
  return state.stacks.every((s) => {
    const reach = reachable(s.pos, (a, b) => !blocked.has(segKey(a, b, size)), size);
    return starts.some((p) => reach.has(p));
  });
}

export function takeSnapshot(state: GameState): Snapshot {
  return clone({
    characters: state.characters,
    stacks: state.stacks,
    barriers: state.barriers,
    wards: state.wards,
    blockedPositions: state.blockedPositions,
    players: state.players,
    lastClaimingCharacterId: state.lastClaimingCharacterId,
    discard: state.discard,
    restoreExclusions: state.restoreExclusions,
    restReservations: state.restReservations,
    restoreOptional: state.restoreOptional,
    endWindow: state.endWindow,
  });
}

export function restoreSnapshot(draft: GameState, snap: Snapshot): void {
  const s = clone(snap);
  draft.characters = s.characters;
  draft.stacks = s.stacks;
  draft.barriers = s.barriers;
  draft.wards = s.wards;
  draft.blockedPositions = s.blockedPositions;
  draft.players = s.players;
  draft.lastClaimingCharacterId = s.lastClaimingCharacterId;
  draft.discard = s.discard;
  draft.restoreExclusions = s.restoreExclusions;
  draft.restReservations = s.restReservations;
  draft.restoreOptional = s.restoreOptional;
  draft.endWindow = s.endWindow;
  draft.provisionalEnd = false;
}

/** Rulebook §Winning: highest score, then most cards claimed, otherwise shared victory. */
export function computeResult(state: GameState, reason: EndReason): GameResult {
  const standings = matchStandings(state.config, state.players);
  const best = standings.reduce(
    (leader, standing) =>
      standing.score > leader.score ||
      (standing.score === leader.score && standing.cards > leader.cards)
        ? standing
        : leader,
  );
  const winners = standings
    .filter((standing) => standing.score === best.score && standing.cards === best.cards)
    .flatMap((standing) => standing.playerIndices)
    .sort((a, b) => a - b);
  return { reason, winners };
}
