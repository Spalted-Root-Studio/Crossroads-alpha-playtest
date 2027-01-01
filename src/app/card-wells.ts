import type { BoardMap, Card, Pos, Stack } from '../engine';
import { cardView } from './card-view';

export const STACK_NAMES = ['King\'s Reach', 'Wyrmholt', 'Elderwood'] as const;

export function stackNameForIndex(index: number, map?: BoardMap): string {
  return map === 'starter' ? STACK_NAMES[2] : STACK_NAMES[index] ?? `Stack ${index + 1}`;
}

export interface CardWellView {
  name: string;
  position: Pos | undefined;
  count: number;
  topCard: Card | null;
  topView: ReturnType<typeof cardView> | null;
}

export function cardWellViews(stacks: readonly Stack[], map?: BoardMap): CardWellView[] {
  return STACK_NAMES.map((name, index) => {
    const stack =
      map === 'starter'
        ? index === 2 ? stacks[0] : undefined
        : stacks[index];
    const topCard = stack?.cards.at(-1) ?? null;
    return {
      name,
      position: stack?.pos,
      count: stack?.cards.length ?? 0,
      topCard,
      topView: topCard ? cardView(topCard) : null,
    };
  });
}
