import { cardLabel, cardPoints, type Card, type Suit } from '../engine';

const SUITS: Record<Suit, { symbol: string; name: string; color: 'red' | 'black' }> = {
  S: { symbol: '♠', name: 'spades', color: 'black' },
  H: { symbol: '♥', name: 'hearts', color: 'red' },
  D: { symbol: '♦', name: 'diamonds', color: 'red' },
  C: { symbol: '♣', name: 'clubs', color: 'black' },
};

const FACE_NAMES: Record<string, string> = { A: 'Ace', J: 'Jack', Q: 'Queen', K: 'King' };

export function cardView(card: Card) {
  const rank = cardLabel(card).slice(0, -1);
  const suit = SUITS[card.suit];
  const points = cardPoints(card);
  return {
    rank,
    symbol: suit.symbol,
    color: suit.color,
    points,
    label: `${rank}${suit.symbol}`,
    accessible: `${FACE_NAMES[rank] ?? rank} of ${suit.name}, ${points} ${points === 1 ? 'point' : 'points'}`,
  };
}
