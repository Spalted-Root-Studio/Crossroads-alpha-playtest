import {
  apply,
  createGame,
  eliminateCharacter,
  inPlay,
  isOccupied,
  isSegmentBlocked,
  incidentSegments,
  neighbors,
  PERIMETER,
  pos,
  registerAction,
  returnCharacter,
  type Card,
  type CharacterDef,
  type CharacterStatus,
  type Command,
  type GameState,
  type Pos,
} from '../src/engine';

// Test-only Actions standing in for the roster (Milestone 2) so checks, rollback and end rules can be exercised.
registerAction({
  id: 'test-attack',
  targets: (s, actor) => {
    const p = s.characters[actor]!.pos!;
    return inPlay(s)
      .filter((c) => c.id !== actor && c.pos !== null && neighbors(p).includes(c.pos))
      .map((c) => ({ characterId: c.id }));
  },
  resolve: (d, actor, t) => eliminateCharacter(d, t.characterId as string, actor),
});
registerAction({
  id: 'test-revive',
  targets: (s) => {
    const to = PERIMETER.find((p) => !isOccupied(s, p));
    return to === undefined
      ? []
      : s.characterOrder.filter((id) => s.characters[id]!.status === 'eliminated').map((id) => ({ characterId: id, to }));
  },
  resolve: (d, _actor, t) => returnCharacter(d, t.characterId as string, t.to as Pos, 'ready'),
});
registerAction({
  id: 'test-protect',
  targets: (s, actor) => incidentSegments(s.characters[actor]!.pos!).filter((seg) => !isSegmentBlocked(s, seg)).map((seg) => ({ seg })),
  resolve: (d, actor, t) => {
    d.barriers = d.barriers.filter((b) => !b.temporary);
    d.barriers.push({ seg: t.seg as string, temporary: { creatorId: actor, player: d.currentPlayer } });
  },
});
registerAction({
  id: 'test-cataclysm',
  targets: () => [{}],
  resolve: (d, actor) => inPlay(d).forEach((c) => eliminateCharacter(d, c.id, actor)),
});

export const P = pos;
export const STACK = { crown: pos(3, 3), dragon: pos(5, 3), tree: pos(4, 5) };

export const card = (rank: number): Card => ({ rank, suit: 'S' });

export function roster(n = 6, overrides: Partial<Record<string, Partial<CharacterDef>>> = {}): CharacterDef[] {
  return Array.from({ length: n }, (_, i) => ({ id: `c${i}`, name: `C${i}`, ...overrides[`c${i}`] }));
}

/** Default perimeter spots for c0..c11, all far from the stacks. */
const SPOTS = [0, 2, 4, 6, 8, 18, 26, 36, 44, 72, 76, 80];

export interface FixtureOptions {
  players?: number;
  characters?: CharacterDef[];
  positions?: Record<string, Pos | null>;
  status?: Record<string, CharacterStatus>;
  stacks?: Card[][];
  barriers?: string[];
  seed?: number;
}

/** A game in the 'turn' phase for player 0, with the board edited directly. */
export function fixture(o: FixtureOptions = {}): GameState {
  const characters = o.characters ?? roster();
  const g = createGame({
    players: Array.from({ length: o.players ?? 2 }, (_, i) => `P${i}`),
    characters,
    stackSize: 3,
    seed: o.seed ?? 1,
    barrierCount: 0,
    manualDice: true,
    characterPlacement: Object.fromEntries(characters.map((c, i) => [c.id, SPOTS[i]!])),
  });
  for (const [id, p] of Object.entries(o.positions ?? {})) g.characters[id]!.pos = p;
  for (const [id, st] of Object.entries(o.status ?? {})) {
    g.characters[id]!.status = st;
    if (st === 'eliminated') g.characters[id]!.pos = null;
  }
  if (o.stacks) o.stacks.forEach((cards, i) => (g.stacks[i]!.cards = cards));
  g.barriers = (o.barriers ?? []).map((seg) => ({ seg }));
  g.currentPlayer = 0;
  g.phase = 'turn';
  g.log = [];
  return g;
}

export function run(state: GameState, ...cmds: Command[]): GameState {
  return cmds.reduce((s, c) => apply(s, c).state, state);
}
