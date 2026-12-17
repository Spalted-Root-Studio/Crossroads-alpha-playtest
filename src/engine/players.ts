import type { GameConfig, GameState, PlayerSeat, PlayerState } from './types';

const HUMAN_SEAT: PlayerSeat = { controller: 'human' };

export interface MatchGroup {
  index: number;
  label: string;
  playerIndices: number[];
}

export interface MatchStanding extends MatchGroup {
  score: number;
  cards: number;
}

export function matchGroups(config: Pick<GameConfig, 'players' | 'matchMode'>): MatchGroup[] {
  if (config.matchMode === 'teams') {
    return [0, 1].map((index) => ({
      index,
      label: `Team ${String.fromCharCode(65 + index)}`,
      playerIndices: config.players.flatMap((_, playerIndex) =>
        playerIndex % 2 === index ? [playerIndex] : [],
      ),
    }));
  }
  return config.players.map((name, index) => ({
    index,
    label: name,
    playerIndices: [index],
  }));
}

export function matchGroupIndexForPlayer(
  config: Pick<GameConfig, 'matchMode'>,
  playerIndex: number,
): number {
  return config.matchMode === 'teams' ? playerIndex % 2 : playerIndex;
}

export function matchStandings(
  config: Pick<GameConfig, 'players' | 'matchMode'>,
  players: readonly PlayerState[],
): MatchStanding[] {
  return matchGroups(config).map((group) => ({
    ...group,
    score: group.playerIndices.reduce((total, playerIndex) => total + players[playerIndex]!.score, 0),
    cards: group.playerIndices.reduce((total, playerIndex) => total + players[playerIndex]!.claimed.length, 0),
  }));
}

/** Player currently responsible for the engine's active decision, including setup phases. */
export function decisionPlayerIndex(
  state: Pick<GameState, 'phase' | 'selectionPlayer' | 'setupPlayer' | 'currentPlayer'>,
): number {
  switch (state.phase) {
    case 'selectCharacters':
      return state.selectionPlayer;
    case 'placeCharacters':
    case 'placeBarriers':
      return state.setupPlayer;
    default:
      return state.currentPlayer;
  }
}

export function seatForPlayer(config: GameConfig, playerIndex: number): PlayerSeat {
  return config.seats?.[playerIndex] ?? HUMAN_SEAT;
}

export function decisionSeat(state: GameState): PlayerSeat {
  return seatForPlayer(state.config, decisionPlayerIndex(state));
}
