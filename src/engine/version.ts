/** The rulebook revision this engine implements. Update together with rule changes. */
export const RULEBOOK = {
  path: 'rulebook/src/crossroads.html',
  /** Last commit touching the rulebook source. */
  commit: '6f25249048dd34de8f5687c397e5da2f6dfb9a3a',
  /** Git blob hash of the current rulebook source. */
  blob: '6842caadcf68acc19ec7aedbd05fd569271aa2a7',
} as const;

export const ENGINE_VERSION = '0.10.0';

export const PLAYTEST_RULESET = {
  id: 'crossroads-digital-playtest',
  version: '0.10.0-experimental.1',
  scope: 'experimental-playtest',
  amendments: [
    {
      id: 'warlock-action-dc-5',
      description: 'Warlock Action DC is 5.',
    },
    {
      id: 'ranger-monk-enhanced-movement-once-per-activation',
      description:
        'Ranger is Passive, DC 13; Stride enhances only Dash. Monk Vault retains one Move-or-Dash use per own activation and Inspire exception.',
    },
    {
      id: 'sorcerer-teleport-consumes-ordinary-move',
      description:
        'Sorcerer cannot Teleport after ordinary Move; choosing Teleport first consumes that Move even on an ordinary failed check. Natural 1 rolls back normally, and natural-20 bonus movement remains separate.',
    },
    {
      id: 'dash-checks-and-restore',
      description:
        'Dash uses the Hero’s fixed DC (passive default DC 10; Ranger DC 13). Restore is mandatory when eligible; a successful Hero Action check makes it optional.',
    },
    {
      id: 'barrier-range',
      description:
        'Sentinel may Protect any clear segment; Druid places only beside an existing barrier and may remove any barrier.',
    },
    {
      id: 'short-rest-reservation',
      description:
        'Short Rest reserves the Hero for its player’s next turn without shielding it from existing effects.',
    },
  ],
} as const;
