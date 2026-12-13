/** The rulebook revision this engine implements. Update together with rule changes. */
export const RULEBOOK = {
  path: 'rulebook/src/crossroads.html',
  /** Last commit touching the rulebook source. */
  commit: '95dd90a716407084089e31e75f0e2f93dbfd2941',
  /** Git blob hash of rulebook/src/crossroads.html at that commit. */
  blob: 'e666d9187a177f92f4aef58edbdab6bd2c148341',
} as const;

export const ENGINE_VERSION = '0.9.0';

export const PLAYTEST_RULESET = {
  id: 'crossroads-digital-playtest',
  version: '0.9.0-experimental.1',
  scope: 'experimental-digital-only',
  amendments: [
    {
      id: 'warlock-action-dc-5',
      description: 'Warlock Action DC is 5.',
    },
    {
      id: 'ranger-monk-enhanced-movement-once-per-activation',
      description:
        'Ranger and Monk may Dash, but Stride/Vault enhances one Move or Dash per activation; other moves are one segment. Inspire may use enhanced movement without spending the target’s next own-activation allowance.',
    },
    {
      id: 'sorcerer-teleport-consumes-ordinary-move',
      description:
        'Sorcerer cannot Teleport after ordinary Move; choosing Teleport first consumes that Move even on an ordinary failed check. Natural 1 rolls back normally, and natural-20 bonus movement remains separate.',
    },
  ],
} as const;
