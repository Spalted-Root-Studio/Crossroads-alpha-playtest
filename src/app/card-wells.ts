import type { Card, Stack } from '../engine';
import { cardView } from './card-view';

export const STACK_NAMES = ['King\'s Reach', 'Wyrmholt', 'Elderwood'] as const;

export interface CardWellView {
  name: string;
  count: number;
  topCard: Card | null;
  topView: ReturnType<typeof cardView> | null;
}

export function cardWellViews(stacks: readonly Stack[]): CardWellView[] {
  return stacks.map((stack, index) => {
    const topCard = stack.cards.at(-1) ?? null;
    return {
      name: STACK_NAMES[index] ?? `Stack ${index + 1}`,
      count: stack.cards.length,
      topCard,
      topView: topCard ? cardView(topCard) : null,
    };
  });
}
