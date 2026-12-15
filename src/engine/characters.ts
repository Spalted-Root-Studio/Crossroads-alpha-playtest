import {
  ALL_SEGMENTS,
  ALL_POSITIONS,
  incidentSegments,
  isValidSegment,
  lineOfSight,
  PERIMETER,
  isAdjacent,
  segKey,
  segmentsShareIntersection,
  SIZE,
  straightLine,
  type Pos,
  type SegmentKey,
} from './board';
import { getAction, registerAction } from './actions';
import { cardLabel } from './cards';
import {
  charName,
  eliminateCharacter,
  finishMovement,
  inPlay,
  isOccupied,
  isSegmentBlocked,
  log,
  movementDestinationsFrom,
  removeTemporaryBarrier,
  returnCharacter,
  sanctuaryProtects,
  stackWithinMoves,
} from './rules';
import type { ActionTarget, CharacterDef, GameState, PassiveId } from './types';

export interface AbilityReference {
  name: string;
  description: string;
}

export const ACTION_REFERENCE: Readonly<Record<string, AbilityReference>> = {
  attack: {
    name: 'Attack',
    description: 'Eliminate an adjacent character if no barrier blocks the connecting segment.',
  },
  reshape: {
    name: 'Reshape',
    description:
      'Place on any clear segment sharing an intersection with an existing barrier, or remove any barrier anywhere. Up to 20 permanent barriers may be in play; a temporary barrier does not count toward that cap.',
  },
  inspire: {
    name: 'Inspire',
    description: 'Move another ready character one normal movement. Cards it claims score for the active player.',
  },
  revive: {
    name: 'Revive',
    description: 'Return an eliminated character ready to an unoccupied perimeter intersection.',
  },
  deceive: {
    name: 'Deceive',
    description: 'Move the top card of a stack within three legal normal moves to the bottom.',
  },
  teleport: {
    name: 'Teleport',
    description:
      'Swap with a character in line of sight. Teleport is unavailable after ordinary Move; choosing it first consumes that Move even if the check fails. Natural-20 bonus movement remains separate.',
  },
  protect: {
    name: 'Protect',
    description: 'Place a temporary barrier on any clear segment anywhere on the map. Only one temporary barrier may exist at a time.',
  },
  kill: {
    name: 'Kill',
    description: 'Eliminate an adjacent exhausted character if no barrier blocks the connecting segment.',
  },
  destroy: {
    name: 'Destroy',
    description: 'Discard the top card of a stack within four straight line segments and in line of sight.',
  },
  undeath: {
    name: 'Undeath',
    description: 'Return an eliminated character exhausted to any unoccupied intersection.',
  },
  shift: {
    name: 'Shift',
    description: 'Skip ordinary movement and copy another in-play character’s Action using its DC.',
  },
};

export const PASSIVE_REFERENCE: Readonly<Record<PassiveId, AbilityReference>> = {
  sanctuary: {
    name: 'Sanctuary',
    description: 'Another adjacent character, even if exhausted, protects the Cleric from Attack; the attacker does not count.',
  },
  stride: {
    name: 'Stride',
    description:
      'Once per the Ranger’s own activation, Stride may enhance only Dash to travel one to three intersections in a straight, unobstructed line. Ranger Dash is DC 13.',
  },
  trade: {
    name: 'Trade',
    description: 'When claiming, reveal up to three top cards, keep one, and return the others in any order.',
  },
  restrain: {
    name: 'Restrain',
    description: 'While ready, adjacent characters cannot Dash or Short Rest and take a −2 penalty on ability checks.',
  },
  vault: {
    name: 'Vault',
    description:
      'Once per activation, enhance one Move or Dash to travel exactly two connected segments, ignoring up to one obstruction; other movements are one segment. Inspire may use Vault without spending the Monk’s next activation allowance.',
  },
};

export const CORE_CHARACTERS: readonly CharacterDef[] = [
  { id: 'warrior', name: 'Warrior', action: 'attack', dc: 8 },
  { id: 'druid', name: 'Druid', action: 'reshape', dc: 10 },
  { id: 'bard', name: 'Bard', action: 'inspire', dc: 10 },
  { id: 'cleric', name: 'Cleric', action: 'revive', dc: 10, passives: ['sanctuary'] },
  { id: 'rogue', name: 'Rogue', action: 'deceive', dc: 10 },
  { id: 'ranger', name: 'Ranger', dc: 13, passives: ['stride'] },
  { id: 'sorcerer', name: 'Sorcerer', action: 'teleport', dc: 12 },
  { id: 'merchant', name: 'Merchant', dc: 10, passives: ['trade'] },
  { id: 'sentinel', name: 'Sentinel', action: 'protect', dc: 8 },
  { id: 'assassin', name: 'Assassin', action: 'kill', dc: 10 },
];

export const ADVANCED_CHARACTERS: readonly CharacterDef[] = [
  { id: 'paladin', name: 'Paladin', dc: 10, passives: ['restrain'] },
  { id: 'warlock', name: 'Warlock', action: 'destroy', dc: 5 },
  { id: 'necromancer', name: 'Necromancer', action: 'undeath', dc: 12 },
  { id: 'shapeshifter', name: 'Shapeshifter', action: 'shift' },
  { id: 'monk', name: 'Monk', dc: 10, passives: ['vault'] },
];

export const ALL_CHARACTERS: readonly CharacterDef[] = [...CORE_CHARACTERS, ...ADVANCED_CHARACTERS];

function actorPosition(state: GameState, characterId: string): Pos | null {
  return state.characters[characterId]?.pos ?? null;
}

function permanentBarrierCount(state: GameState): number {
  return state.barriers.filter((barrier) => !barrier.temporary).length;
}

function attackCrossesBarrier(state: GameState, from: Pos, to: Pos): boolean {
  return isSegmentBlocked(state, segKey(from, to));
}

function targetString(target: ActionTarget, key: 'characterId' | 'copyCharacterId' | 'seg'): string {
  const value = target[key];
  if (typeof value !== 'string') throw new Error(`Action target requires ${key}`);
  return value;
}

function targetPosition(target: ActionTarget, key: 'to' | 'stackPos'): Pos {
  const value = target[key];
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value >= SIZE * SIZE) {
    throw new Error(`Action target requires a valid ${key}`);
  }
  return value;
}

function targetRecord(target: ActionTarget, key: string): ActionTarget {
  const value = target[key];
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`Action target requires ${key}`);
  }
  return value as ActionTarget;
}

registerAction({
  id: 'attack',
  targets: (state, actorId) => {
    const from = actorPosition(state, actorId);
    if (from === null) return [];
    return inPlay(state)
      .filter(
        (character) =>
          character.id !== actorId &&
          character.pos !== null &&
          isAdjacent(from, character.pos) &&
          !attackCrossesBarrier(state, from, character.pos) &&
          !sanctuaryProtects(state, character.id, actorId),
      )
      .map((character) => ({ characterId: character.id }));
  },
  resolve: (draft, actorId, target) => {
    const targetId = targetString(target, 'characterId');
    const from = actorPosition(draft, actorId);
    const to = actorPosition(draft, targetId);
    if (from === null || to === null || !isAdjacent(from, to)) throw new Error('Attack target is no longer adjacent');
    if (attackCrossesBarrier(draft, from, to)) throw new Error('Attack cannot cross a barrier');
    if (sanctuaryProtects(draft, targetId, actorId)) throw new Error('Target is protected by Sanctuary');
    eliminateCharacter(draft, targetId, actorId);
  },
});

registerAction({
  id: 'reshape',
  targets: (state) => {
    const targets: ActionTarget[] = state.barriers.map((barrier) => ({
      operation: 'remove',
      seg: barrier.seg,
    }));
    if (permanentBarrierCount(state) < 20) {
      for (const seg of ALL_SEGMENTS) {
        if (
          !isSegmentBlocked(state, seg) &&
          state.barriers.some((barrier) => segmentsShareIntersection(seg, barrier.seg))
        ) {
          targets.push({ operation: 'place', seg });
        }
      }
    }
    return targets;
  },
  resolve: (draft, actorId, target) => {
    const seg: SegmentKey = targetString(target, 'seg');
    if (target.operation === 'place') {
      if (
        !isValidSegment(seg) ||
        isSegmentBlocked(draft, seg) ||
        permanentBarrierCount(draft) >= 20 ||
        !draft.barriers.some((barrier) => segmentsShareIntersection(seg, barrier.seg))
      ) {
        throw new Error('Barrier can no longer be placed');
      }
      draft.barriers.push({ seg });
      log(draft, 'reshape', `${charName(draft, actorId)} places a barrier on ${seg}`, { characterId: actorId, seg });
      return;
    }
    if (target.operation === 'remove') {
      const index = draft.barriers.findIndex((barrier) => barrier.seg === seg);
      if (index < 0) throw new Error('Barrier can no longer be removed');
      draft.barriers.splice(index, 1);
      log(draft, 'reshape', `${charName(draft, actorId)} removes the barrier on ${seg}`, { characterId: actorId, seg });
      return;
    }
    throw new Error('Invalid Reshape operation');
  },
});

registerAction({
  id: 'inspire',
  targets: (state, actorId) =>
    inPlay(state).flatMap((character) => {
      if (character.id === actorId || character.status !== 'ready' || character.pos === null) return [];
      return movementDestinationsFrom(state, character.id, character.pos).map((to) => ({
        characterId: character.id,
        to,
      }));
    }),
  resolve: (draft, _actorId, target) => {
    const characterId = targetString(target, 'characterId');
    const character = draft.characters[characterId];
    if (!character || character.pos === null) throw new Error('Inspired character is no longer in play');
    finishMovement(draft, characterId, character.pos, targetPosition(target, 'to'));
  },
});

registerAction({
  id: 'revive',
  targets: (state) => {
    const destinations = PERIMETER.filter((p) => !isOccupied(state, p));
    if (destinations.length === 0) return [];
    return state.characterOrder
      .filter((id) => state.characters[id]!.status === 'eliminated')
      .flatMap((characterId) => destinations.map((to) => ({ characterId, to })));
  },
  resolve: (draft, actorId, target) => {
    returnCharacter(draft, targetString(target, 'characterId'), targetPosition(target, 'to'), 'ready', false, actorId);
  },
});

registerAction({
  id: 'deceive',
  targets: (state, actorId) =>
    state.stacks
      .filter((stack) => stack.cards.length > 0 && stackWithinMoves(state, actorId, stack.pos, 3))
      .map((stack) => ({ stackPos: stack.pos })),
  resolve: (draft, actorId, target) => {
    const stackPos = targetPosition(target, 'stackPos');
    const stack = draft.stacks.find((candidate) => candidate.pos === stackPos);
    if (!stack || stack.cards.length === 0) throw new Error('Target stack is no longer available');
    const card = stack.cards.pop()!;
    stack.cards.unshift(card);
    log(draft, 'deceive', `${charName(draft, actorId)} moves the top card to the bottom`, {
      characterId: actorId,
      stackPos: stack.pos,
      card,
    });
  },
});

registerAction({
  id: 'teleport',
  targets: (state, actorId) => {
    if (actorId === 'sorcerer' && state.activation?.characterId === actorId && state.activation.moved) {
      return [];
    }
    const from = actorPosition(state, actorId);
    if (from === null) return [];
    const targets: ActionTarget[] = [];
    for (const character of inPlay(state)) {
      if (character.id === actorId || character.pos === null) continue;
      if (
        !lineOfSight(
          from,
          character.pos,
          (seg) => isSegmentBlocked(state, seg),
          (p) => isOccupied(state, p),
        )
      ) {
        continue;
      }
      targets.push({ characterId: character.id });
    }
    return targets;
  },
  resolve: (draft, actorId, target) => {
    const actor = draft.characters[actorId];
    const other = draft.characters[targetString(target, 'characterId')];
    if (!actor || !other || actor.pos === null || other.pos === null) throw new Error('Teleport target is no longer in play');
    const actorFrom = actor.pos;
    const otherFrom = other.pos;
    finishMovement(draft, actorId, actorFrom, otherFrom);
    finishMovement(draft, other.id, otherFrom, actorFrom);
  },
});

registerAction({
  id: 'protect',
  targets: (state) => {
    if (state.barriers.some((barrier) => barrier.temporary)) {
      return [];
    }
    return ALL_SEGMENTS.filter((seg) => !isSegmentBlocked(state, seg))
      .map((seg) => ({ seg }));
  },
  resolve: (draft, actorId, target) => {
    const seg = targetString(target, 'seg');
    if (
      !isValidSegment(seg) ||
      isSegmentBlocked(draft, seg) ||
      draft.barriers.some((barrier) => barrier.temporary)
    ) {
      throw new Error('Temporary barrier can no longer be placed');
    }
    draft.barriers.push({ seg, temporary: { creatorId: actorId, player: draft.currentPlayer } });
    log(draft, 'protect', `${charName(draft, actorId)} places a temporary barrier on ${seg}`, {
      characterId: actorId,
      seg,
    });
  },
});

registerAction({
  id: 'kill',
  targets: (state, actorId) => {
    const from = actorPosition(state, actorId);
    if (from === null) return [];
    return inPlay(state)
      .filter(
        (character) =>
          character.id !== actorId &&
          character.status === 'exhausted' &&
          character.pos !== null &&
          isAdjacent(from, character.pos) &&
          !isSegmentBlocked(state, segKey(from, character.pos)) &&
          !sanctuaryProtects(state, character.id, actorId),
      )
      .map((character) => ({ characterId: character.id }));
  },
  resolve: (draft, actorId, target) => {
    const targetId = targetString(target, 'characterId');
    const from = actorPosition(draft, actorId);
    const to = actorPosition(draft, targetId);
    if (
      from === null ||
      to === null ||
      !isAdjacent(from, to) ||
      isSegmentBlocked(draft, segKey(from, to)) ||
      draft.characters[targetId]?.status !== 'exhausted'
    ) {
      throw new Error('Kill target must be an adjacent, unblocked exhausted character');
    }
    if (sanctuaryProtects(draft, targetId, actorId)) throw new Error('Target is protected by Sanctuary');
    eliminateCharacter(draft, targetId, actorId);
  },
});

function warlockCanTarget(state: GameState, actorId: string, stackPos: Pos): boolean {
  const from = actorPosition(state, actorId);
  if (from === null) return false;
  const between = straightLine(from, stackPos);
  if (between === null) return false;
  const distance = between.length + 1;
  return (
    distance <= 4 &&
    lineOfSight(from, stackPos, (seg) => isSegmentBlocked(state, seg), (p) => isOccupied(state, p))
  );
}

registerAction({
  id: 'destroy',
  targets: (state, actorId) =>
    state.stacks
      .filter((stack) => stack.cards.length > 0 && warlockCanTarget(state, actorId, stack.pos))
      .map((stack) => ({ stackPos: stack.pos })),
  resolve: (draft, actorId, target) => {
    const stackPos = targetPosition(target, 'stackPos');
    const stack = draft.stacks.find((candidate) => candidate.pos === stackPos);
    if (!stack || stack.cards.length === 0 || !warlockCanTarget(draft, actorId, stackPos)) {
      throw new Error('Target stack is no longer within range and line of sight');
    }
    const card = stack.cards.pop()!;
    draft.discard.push(card);
    log(draft, 'destroy', `${charName(draft, actorId)} destroys ${cardLabel(card)}`, {
      characterId: actorId,
      stackPos,
      card,
    });
  },
});

registerAction({
  id: 'undeath',
  targets: (state) => {
    const destinations = ALL_POSITIONS.filter((p) => !isOccupied(state, p));
    if (destinations.length === 0) return [];
    return state.characterOrder
      .filter((id) => state.characters[id]!.status === 'eliminated')
      .flatMap((characterId) => destinations.map((to) => ({ characterId, to })));
  },
  resolve: (draft, actorId, target) => {
    returnCharacter(draft, targetString(target, 'characterId'), targetPosition(target, 'to'), 'exhausted', true, actorId);
  },
});

registerAction({
  id: 'shift',
  targets: (state, actorId) => {
    if (state.activation?.characterId === actorId && state.activation.moved) return [];
    const targets: ActionTarget[] = [];
    for (const sourceId of state.characterOrder) {
      if (sourceId === actorId) continue;
      const source = state.characters[sourceId];
      const sourceAction = state.config.characters.find((character) => character.id === sourceId)?.action;
      if (!source || source.status === 'eliminated' || source.pos === null || !sourceAction || sourceAction === 'shift') {
        continue;
      }
      const targetState =
        sourceAction === 'protect' && state.barriers.some((barrier) => barrier.temporary)
          ? { ...state, barriers: state.barriers.filter((barrier) => !barrier.temporary) }
          : state;
      for (const copiedTarget of getAction(sourceAction).targets(targetState, actorId)) {
        targets.push({ copyCharacterId: sourceId, copiedTarget });
      }
    }
    return targets;
  },
  resolve: (draft, actorId, target) => {
    const sourceId = targetString(target, 'copyCharacterId');
    const source = draft.characters[sourceId];
    const sourceDef = draft.config.characters.find((character) => character.id === sourceId);
    if (!source || source.status === 'eliminated' || source.pos === null || !sourceDef?.action || sourceDef.action === 'shift') {
      throw new Error('Shift source is no longer in play with a copyable Action');
    }
    const copiedTarget = targetRecord(target, 'copiedTarget');
    if (sourceDef.action === 'protect' && removeTemporaryBarrier(draft)) {
      log(draft, 'barrierReplace', 'Shift removes the existing temporary barrier before copying Protect', {
        characterId: actorId,
        sourceId,
      });
    }
    log(draft, 'shift', `${charName(draft, actorId)} copies ${charName(draft, sourceId)}’s ${sourceDef.action}`, {
      characterId: actorId,
      sourceId,
      action: sourceDef.action,
    });
    getAction(sourceDef.action).resolve(draft, actorId, copiedTarget);
  },
});
