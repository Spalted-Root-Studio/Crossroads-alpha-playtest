import { describe, expect, it } from 'vitest';
import { cardView } from '../src/app/card-view';

describe('playing-card presentation', () => {
  it.each([
    [1, 'A', 1],
    [2, '2', 2],
    [3, '3', 3],
    [4, '4', 4],
    [5, '5', 5],
    [6, '6', 6],
    [7, '7', 7],
    [8, '8', 8],
    [9, '9', 9],
    [10, '10', 10],
    [11, 'J', 10],
    [12, 'Q', 10],
    [13, 'K', 10],
  ])('shows rank %i as %s with %i points', (rank, label, points) => {
    expect(cardView({ rank, suit: 'S' })).toMatchObject({ rank: label, points });
  });

  it.each([
    ['S', '♠', 'black', 'spades'],
    ['H', '♥', 'red', 'hearts'],
    ['D', '♦', 'red', 'diamonds'],
    ['C', '♣', 'black', 'clubs'],
  ] as const)('shows %s with its standard symbol and color', (suit, symbol, color, name) => {
    expect(cardView({ rank: 1, suit })).toMatchObject({
      symbol,
      color,
      label: `A${symbol}`,
      accessible: `Ace of ${name}, 1 point`,
    });
  });
});
