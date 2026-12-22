import type { LogEntry, PlayerSeat } from '../engine';

export type DicePresentation = 'animated3d' | 'static3d' | 'simple';
export type DicePresentationPreference = DicePresentation | 'auto';
export type D20Finish = 'brass' | 'blueMarble' | 'orangeResin';

export function isD20Finish(value: unknown): value is D20Finish {
  return value === 'brass' || value === 'blueMarble' || value === 'orangeResin';
}

export interface DiceResult {
  eventId: string;
  eventIndex: number;
  kind: 'check' | 'barrierRoll';
  roll: number | null;
  description: string;
}

export function diceEventIdentity(sessionId: number, eventIndex: number, branchId = 0): string {
  return `${sessionId}:${branchId}:${eventIndex}`;
}

export function isDicePresentationPreference(value: unknown): value is DicePresentationPreference {
  return value === 'auto' || value === 'animated3d' || value === 'static3d' || value === 'simple';
}

export function latestDiceResult(log: readonly LogEntry[], sessionId: number): DiceResult | null {
  for (let index = log.length - 1; index >= 0; index--) {
    const entry = log[index];
    if (!entry || (entry.type !== 'check' && entry.type !== 'barrierRoll')) continue;
    const roll = entry.data?.roll;
    return {
      eventId: diceEventIdentity(sessionId, index),
      eventIndex: index,
      kind: entry.type,
      roll: typeof roll === 'number' && Number.isInteger(roll) && roll >= 0 && roll <= 20 ? roll : null,
      description: entry.text,
    };
  }
  return null;
}

export function resolveDicePresentation(
  preference: DicePresentationPreference,
  seats: readonly PlayerSeat[],
  reducedMotion: boolean,
  replayNavigation: boolean,
): DicePresentation {
  if (preference === 'simple') return 'simple';
  if (replayNavigation) return 'static3d';

  const selected = preference === 'auto'
    ? seats.length > 0 && seats.every((seat) => seat.controller === 'bot')
      ? 'simple'
      : 'animated3d'
    : preference;

  return selected === 'animated3d' && reducedMotion ? 'static3d' : selected;
}

export function needsDice3dRenderer(presentation: DicePresentation): boolean {
  return presentation !== 'simple';
}
