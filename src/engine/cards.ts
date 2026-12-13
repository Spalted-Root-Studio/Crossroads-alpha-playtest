export type Suit = 'S' | 'H' | 'D' | 'C';
export interface Card {
  /** 1 = Ace … 11 = Jack, 12 = Queen, 13 = King. */
  rank: number;
  suit: Suit;
}

export function makeDeck(): Card[] {
  const deck: Card[] = [];
  for (const suit of ['S', 'H', 'D', 'C'] as const) {
    for (let rank = 1; rank <= 13; rank++) deck.push({ rank, suit });
  }
  return deck;
}

/** Rulebook §Claiming Cards: Ace 1, 2–10 face value, J/Q/K 10. */
export function cardPoints(card: Card): number {
  return Math.min(card.rank, 10);
}

export function cardLabel(card: Card): string {
  const r = card.rank === 1 ? 'A' : card.rank === 11 ? 'J' : card.rank === 12 ? 'Q' : card.rank === 13 ? 'K' : String(card.rank);
  return `${r}${card.suit}`;
}
