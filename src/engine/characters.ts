import {
  boardSizeForMap,
  isValidSegment,
  lineOfSight,
  perimeterForSize,
  isAdjacent,
  neighbors,
  positionsForSize,
  segmentsForSize,
  segKey,
  segmentsShareIntersection,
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
  isPositionBlocked,
  isSegmentBlocked,
  log,
  movementDestinationsFrom,
  normalMoveDestinations,
  actionTargetsFor,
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
      'Place on any clear segment sharing an intersection with an existing barrier, or remove any barrier anywhere. Up to 20 barriers may be in play.',
  },
  inspire: {
    name: 'Inspire / Encore',
    description:
      'Choose a ready Hero to move with Inspire or an exhausted Hero to move with Encore. Each moves one normal movement and remains in its current status; the moved Hero may claim if eligible and becomes Last Claimant if it scores a card.',
  },
  revive: {
    name: 'Revive',
    description: 'Return an eliminated character ready to an unoccupied perimeter intersection.',
  },
  deceive: {
    name: 'Deceive',
    description:
      'Within three legal normal moves, Conceal a stack’s top card at its bottom or Pilfer it onto the top of any other stack.',
  },
  teleport: {
    name: 'Teleport',
    description:
      'Choose another Hero within four straight, unobstructed segments and in line of sight; on success, swap positions. It is unavailable after ordinary Move, and attempting it consumes that Move even on ordinary failure. Natural-1 rollback and natural-20 bonus movement follow the usual rules.',
  },
  ward: {
    name: 'Ward / Block',
    description:
      'Choose Ward to protect an empty or occupied intersection one normal move away from Hero Action targeting, or Block to stop Heroes and line of sight at an unoccupied legal normal-move destination until the creator’s next activation.',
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
  vault: {
    name: 'Vault',
    description:
      'Every Monk Dash travels exactly two connected segments, optionally turning and ignoring up to one obstruction. A Sentinel’s stone Block token cannot be entered or passed; normal movement is unchanged.',
  },
  trade: {
    name: 'Trade',
    description: 'When claiming, reveal up to three top cards, keep one, and return the others in any order.',
  },
  bargain: {
    name: 'Bargain',
    description: 'When claiming, reveal up to two top cards, score one, and discard the other.',
  },
  restrain: {
    name: 'Restrain',
    description:
      'While ready, adjacent Heroes cannot Dash or Short Rest, and their normal movement is limited to one segment. Their Hero Action checks take −2.',
  },
};

export const CORE_CHARACTERS: readonly CharacterDef[] = [
  { id: 'warrior', name: 'Warrior', action: 'attack', dc: 8 },
  { id: 'druid', name: 'Druid', action: 'reshape', dc: 10 },
  { id: 'bard', name: 'Bard', action: 'inspire', dc: 10 },
  { id: 'cleric', name: 'Cleric', action: 'revive', dc: 10, passives: ['sanctuary'] },
  { id: 'rogue', name: 'Rogue', action: 'deceive', dc: 10 },
  { id: 'ranger', name: 'Ranger', dc: 13, passives: ['stride'] },
  { id: 'sorcerer', name: 'Sorcerer', action: 'teleport', dc: 14, dashDc: 12 },
  { id: 'merchant', name: 'Merchant', dc: 10, passives: ['trade', 'bargain'] },
  { id: 'sentinel', name: 'Sentinel', action: 'ward', dc: 8 },
  { id: 'assassin', name: 'Assassin', action: 'kill', dc: 10 },
];

export const ADVANCED_CHARACTERS: readonly CharacterDef[] = [
  { id: 'paladin', name: 'Paladin', dc: 10, passives: ['restrain'] },
  { id: 'warlock', name: 'Warlock', action: 'destroy', dc: 5 },
  { id: 'necromancer', name: 'Necromancer', action: 'undeath', dc: 12 },
  { id: 'shapeshifter', name: 'Shapeshifter', action: 'shift' },
  { id: 'monk', name: 'Monk', dc: 13, passives: ['vault'] },
];

export const ALL_CHARACTERS: readonly CharacterDef[] = [...CORE_CHARACTERS, ...ADVANCED_CHARACTERS];

export const STARTER_CHARACTER_IDS = ['warrior', 'druid', 'ranger', 'merchant'] as const;
export const STARTER_CHARACTERS: readonly CharacterDef[] = STARTER_CHARACTER_IDS.map(
  (id) => CORE_CHARACTERS.find((character) => character.id === id)!,
);

function actorPosition(state: GameState, characterId: string): Pos | null {
  return state.characters[characterId]?.pos ?? null;
}

function boardSize(state: GameState): number {
  return boardSizeForMap(state.config.map);
}

function attackCrossesBarrier(state: GameState, from: Pos, to: Pos): boolean {
  return isSegmentBlocked(state, segKey(from, to, boardSize(state)));
}

function hasClearLineOfSight(state: GameState, from: Pos, to: Pos): boolean {
  if (isPositionBlocked(state, from) || isPositionBlocked(state, to)) return false;
  return lineOfSight(
    from,
    to,
    (seg) => isSegmentBlocked(state, seg),
    (position) => isOccupied(state, position) || isPositionBlocked(state, position),
    boardSize(state),
  );
}

function teleportCanTarget(state: GameState, actorId: string, targetId: string): boolean {
  if (actorId === targetId) return false;
  if (
    actorId === 'sorcerer' &&
    state.activation?.characterId === actorId &&
    state.activation.moved &&
    state.activation.choice !== 'action'
  ) {
    return false;
  }
  const from = actorPosition(state, actorId);
  const to = actorPosition(state, targetId);
  if (from === null || to === null) return false;
  const between = straightLine(from, to, boardSize(state));
  return between !== null && between.length + 1 <= 4 && hasClearLineOfSight(state, from, to);
}

function targetString(target: ActionTarget, key: 'characterId' | 'copyCharacterId' | 'seg'): string {
  const value = target[key];
  if (typeof value !== 'string') throw new Error(`Action target requires ${key}`);
  return value;
}

function targetPosition(
  state: GameState,
  target: ActionTarget,
  key: 'to' | 'stackPos' | 'fromStackPos' | 'toStackPos',
): Pos {
  const value = target[key];
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value >= boardSize(state) ** 2) {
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
          isAdjacent(from, character.pos, boardSize(state)) &&
          !attackCrossesBarrier(state, from, character.pos) &&
          !sanctuaryProtects(state, character.id, actorId),
      )
      .map((character) => ({ characterId: character.id }));
  },
  resolve: (draft, actorId, target) => {
    const targetId = targetString(target, 'characterId');
    const from = actorPosition(draft, actorId);
    const to = actorPosition(draft, targetId);
    if (from === null || to === null || !isAdjacent(from, to, boardSize(draft))) {
      throw new Error('Attack target is no longer adjacent');
    }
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
    if (state.barriers.length < 20) {
      for (const seg of segmentsForSize(boardSize(state))) {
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
        !isValidSegment(seg, boardSize(draft)) ||
        isSegmentBlocked(draft, seg) ||
        draft.barriers.length >= 20 ||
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
      if (character.id === actorId || character.pos === null) return [];
      return movementDestinationsFrom(state, character.id, character.pos).map((to) => ({
        characterId: character.id,
        to,
      }));
    }),
  resolve: (draft, _actorId, target) => {
    const characterId = targetString(target, 'characterId');
    const character = draft.characters[characterId];
    if (!character || character.pos === null || character.status === 'eliminated') {
      throw new Error('Moved character is no longer in play');
    }
    finishMovement(draft, characterId, character.pos, targetPosition(draft, target, 'to'));
  },
});

registerAction({
  id: 'revive',
  targets: (state) => {
    const destinations = perimeterForSize(boardSize(state)).filter((p) => !isOccupied(state, p) && !isPositionBlocked(state, p));
    if (destinations.length === 0) return [];
    return state.characterOrder
      .filter((id) => state.characters[id]!.status === 'eliminated')
      .flatMap((characterId) => destinations.map((to) => ({ characterId, to })));
  },
  resolve: (draft, actorId, target) => {
    returnCharacter(draft, targetString(target, 'characterId'), targetPosition(draft, target, 'to'), 'ready', false, actorId);
  },
});

registerAction({
  id: 'deceive',
  targets: (state, actorId) =>
    state.stacks
      .filter((stack) => stack.cards.length > 0 && stackWithinMoves(state, actorId, stack.pos, 3))
      .flatMap((stack) => [
        { stackPos: stack.pos },
        ...state.stacks
          .filter((destination) => destination.pos !== stack.pos)
          .map((destination) => ({
            operation: 'pilfer',
            fromStackPos: stack.pos,
            toStackPos: destination.pos,
          })),
      ]),
  resolve: (draft, actorId, target) => {
    if (target.operation === 'pilfer') {
      const fromStackPos = targetPosition(draft, target, 'fromStackPos');
      const toStackPos = targetPosition(draft, target, 'toStackPos');
      const source = draft.stacks.find((candidate) => candidate.pos === fromStackPos);
      const destination = draft.stacks.find((candidate) => candidate.pos === toStackPos);
      if (
        !source ||
        !destination ||
        source === destination ||
        source.cards.length === 0 ||
        !stackWithinMoves(draft, actorId, fromStackPos, 3)
      ) {
        throw new Error('Pilfer source is no longer available or in range');
      }
      const card = source.cards.pop()!;
      destination.cards.push(card);
      log(draft, 'deceive', `${charName(draft, actorId)} pilfers the top card to another stack`, {
        characterId: actorId,
        fromStackPos,
        toStackPos,
        card,
      });
      return;
    }

    const stackPos = targetPosition(draft, target, 'stackPos');
    const stack = draft.stacks.find((candidate) => candidate.pos === stackPos);
    if (!stack || stack.cards.length === 0 || !stackWithinMoves(draft, actorId, stackPos, 3)) {
      throw new Error('Target stack is no longer available or in range');
    }
    const card = stack.cards.pop()!;
    stack.cards.unshift(card);
    log(draft, 'deceive', `${charName(draft, actorId)} conceals the top card at the bottom of its stack`, {
      characterId: actorId,
      stackPos: stack.pos,
      card,
    });
  },
});

registerAction({
  id: 'teleport',
  targets: (state, actorId) => {
    return inPlay(state)
      .filter((character) => teleportCanTarget(state, actorId, character.id))
      .map((character) => ({ characterId: character.id }));
  },
  resolve: (draft, actorId, target) => {
    const targetId = targetString(target, 'characterId');
    const actor = draft.characters[actorId];
    const other = draft.characters[targetId];
    if (!actor || !other || !teleportCanTarget(draft, actorId, targetId)) {
      throw new Error('Teleport target is no longer within four unobstructed segments and in line of sight');
    }
    const actorFrom = actor.pos;
    const otherFrom = other.pos;
    if (actorFrom === null || otherFrom === null) throw new Error('Teleport target is no longer in play');
    finishMovement(draft, actorId, actorFrom, otherFrom);
    finishMovement(draft, other.id, otherFrom, actorFrom);
  },
});

registerAction({
  id: 'ward',
  targets: (state, actorId) => {
    const from = actorPosition(state, actorId);
    if (from === null) return [];
    return [
      ...neighbors(from, boardSize(state))
        .filter((to) => !isSegmentBlocked(state, segKey(from, to, boardSize(state))))
        .map((to) => ({ to })),
      ...normalMoveDestinations(state, actorId)
        .filter((to) => !isOccupied(state, to))
        .map((to) => ({ operation: 'block', to })),
    ];
  },
  resolve: (draft, actorId, target) => {
    const from = actorPosition(draft, actorId);
    const to = targetPosition(draft, target, 'to');
    if (target.operation === 'block') {
      if (
        from === null ||
        isOccupied(draft, to) ||
        isPositionBlocked(draft, to) ||
        !normalMoveDestinations(draft, actorId).includes(to)
      ) {
        throw new Error('Block position is no longer an unoccupied legal normal-move destination');
      }
      draft.blockedPositions = draft.blockedPositions.filter((blocked) => blocked.creatorId !== actorId);
      draft.blockedPositions.push({ position: to, creatorId: actorId });
      log(draft, 'block', `${charName(draft, actorId)} blocks ${to}`, {
        characterId: actorId,
        position: to,
      });
      return;
    }
    if (
      from === null ||
      !neighbors(from, boardSize(draft)).includes(to) ||
      isSegmentBlocked(draft, segKey(from, to, boardSize(draft)))
    ) {
      throw new Error('Ward position is no longer within one normal move');
    }
    draft.wards = draft.wards.filter((ward) => ward.creatorId !== actorId);
    draft.wards.push({ position: to, creatorId: actorId });
    log(draft, 'ward', `${charName(draft, actorId)} wards ${to}`, {
      characterId: actorId,
      position: to,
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
          isAdjacent(from, character.pos, boardSize(state)) &&
          !isSegmentBlocked(state, segKey(from, character.pos, boardSize(state))) &&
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
      !isAdjacent(from, to, boardSize(draft)) ||
      isSegmentBlocked(draft, segKey(from, to, boardSize(draft))) ||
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
  const between = straightLine(from, stackPos, boardSize(state));
  if (between === null) return false;
  const distance = between.length + 1;
  return (
    distance <= 4 &&
    hasClearLineOfSight(state, from, stackPos)
  );
}

registerAction({
  id: 'destroy',
  targets: (state, actorId) =>
    state.stacks
      .filter((stack) => stack.cards.length > 0 && warlockCanTarget(state, actorId, stack.pos))
      .map((stack) => ({ stackPos: stack.pos })),
  resolve: (draft, actorId, target) => {
    const stackPos = targetPosition(draft, target, 'stackPos');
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
    const destinations = positionsForSize(boardSize(state)).filter((p) => !isOccupied(state, p) && !isPositionBlocked(state, p));
    if (destinations.length === 0) return [];
    return state.characterOrder
      .filter((id) => state.characters[id]!.status === 'eliminated')
      .flatMap((characterId) => destinations.map((to) => ({ characterId, to })));
  },
  resolve: (draft, actorId, target) => {
    returnCharacter(draft, targetString(target, 'characterId'), targetPosition(draft, target, 'to'), 'exhausted', true, actorId);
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
      for (const copiedTarget of actionTargetsFor(state, actorId, sourceAction)) {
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
    log(draft, 'shift', `${charName(draft, actorId)} copies ${charName(draft, sourceId)}’s ${sourceDef.action}`, {
      characterId: actorId,
      sourceId,
      action: sourceDef.action,
    });
    getAction(sourceDef.action).resolve(draft, actorId, copiedTarget);
  },
});
