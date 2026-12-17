/** The rulebook revision this engine implements. Update together with rule changes. */
export const RULEBOOK = {
  path: 'rulebook/src/crossroads.html',
  /** Last commit touching the rulebook source. */
  commit: 'be479b354253b0481f6e36a95b2c1bd59c1a423f',
  /** Git blob hash of the current rulebook source. */
  blob: '42031d09c9f8e8e15e86b51842ca4e1591587eb2',
} as const;

export const ENGINE_VERSION = '0.12.0';

export const PLAYTEST_RULESET = {
  id: 'crossroads-digital-playtest',
  version: '0.12.0-experimental.1',
  scope: 'experimental-playtest',
  amendments: [
    {
      id: 'warlock-action-dc-5',
      description: 'Warlock Action DC is 5.',
    },
    {
      id: 'ranger-monk-enhanced-movement-once-per-activation',
      description:
        'Ranger is Passive, DC 13; Stride enhances only Dash. Monk Vault retains one Move-or-Dash use per own activation and the Bard Inspire/Encore exception.',
    },
    {
      id: 'sorcerer-teleport-consumes-ordinary-move',
      description:
        'Sorcerer cannot Teleport after ordinary Move; choosing Teleport first consumes that Move even on an ordinary failed check. Natural 1 rolls back normally, and natural-20 bonus movement remains separate.',
    },
    {
      id: 'hero-ability-alternatives',
      description:
        'Bard may Inspire a ready Hero or Encore an exhausted Hero, both for one normal movement without changing the target’s status. Rogue Deceive may Conceal a top card or Pilfer it onto another stack. Merchant chooses Trade or Bargain on each claim; Bargain reveals up to two, scores one, and discards the other.',
    },
    {
      id: 'sorcerer-teleport-dc-14',
      description: 'Teleport uses DC 14; Sorcerer Dash remains DC 12.',
    },
    {
      id: 'dash-checks-and-restore',
      description:
        'Dash uses the Hero’s Dash DC (defaulting to its Action DC or DC 10; Ranger DC 13 and Sorcerer DC 12). Restore is mandatory when eligible; a successful Hero Action check makes it optional.',
    },
    {
      id: 'sentinel-ward',
      description:
        'Sentinel Wards an empty or occupied intersection one normal move away; Heroes there cannot be targeted by other Hero Actions until the creator’s next activation. A copied Ward belongs to the Shapeshifter.',
    },
    {
      id: 'paladin-restraint-movement',
      description:
        'Ready Paladin Restrain blocks adjacent Heroes from Dash and Short Rest, limits their normal movement to one segment, and applies −2 to Hero Action checks.',
    },
    {
      id: 'short-rest-reservation',
      description:
        'Short Rest reserves the Hero for its player’s next turn without shielding it from existing effects.',
    },
    {
      id: 'alternating-team-matches',
      description:
        'Four- and six-player team matches alternate seats between Team A (players 1, 3, 5) and Team B (players 2, 4, 6). Teammates play normally and combine claimed cards for one team score.',
    },
  ],
} as const;
