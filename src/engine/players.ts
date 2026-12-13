import type { GameConfig, GameState, PlayerSeat } from './types';

const HUMAN_SEAT: PlayerSeat = { controller: 'human' };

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
