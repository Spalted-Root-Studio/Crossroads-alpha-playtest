import type { ActionTarget, GameState } from './types';

/**
 * A character Action (Rulebook §Character Roster). Targets and destinations are chosen
 * before rolling; with no legal target the Action is unavailable (designer ruling 5).
 * `resolve` mutates a draft state and should use the helpers in rules.ts.
 */
export interface ActionHandler {
  id: string;
  targets(state: GameState, actorId: string): ActionTarget[];
  resolve(draft: GameState, actorId: string, target: ActionTarget): void;
}

const registry = new Map<string, ActionHandler>();

export function registerAction(handler: ActionHandler): void {
  registry.set(handler.id, handler);
}

export function getAction(id: string): ActionHandler {
  const h = registry.get(id);
  if (!h) throw new Error(`Unknown action handler "${id}"`);
  return h;
}

export function hasAction(id: string): boolean {
  return registry.has(id);
}
