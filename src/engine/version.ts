/** The rulebook revision this engine implements. Update together with rule changes. */
export const RULEBOOK = {
  path: 'rulebook/src/crossroads.html',
  /** Last commit touching the rulebook source. */
  commit: 'eb587fcf83369d919d6f523b3dc3d01df76a4b05',
  /** Git blob hash of the current rulebook source. */
  blob: 'cb2d3e9a96cfdc6eb6d4be2849fffbd10748c051',
} as const;

export const ENGINE_VERSION = '0.15.0';

export const PLAYTEST_RULESET = {
  id: 'crossroads-digital-playtest',
  version: '0.15.0-experimental.1',
  scope: 'experimental-playtest',
  amendments: [
    {
      id: 'warlock-action-dc-5',
      description: 'Warlock Action DC is 5.',
    },
    {
      id: 'ranger-stride-once-per-activation',
      description:
        'Ranger is Passive, DC 13; Stride enhances only Dash once per own activation.',
    },
    {
      id: 'sorcerer-teleport-consumes-ordinary-move',
      description:
        'Sorcerer cannot Teleport after ordinary Move; choosing Teleport first consumes that Move even on an ordinary failed check. Natural 1 rolls back normally, and natural-20 bonus movement remains separate.',
    },
    {
      id: 'sorcerer-teleport-four-segment-range',
      description:
        'Teleport swaps the Sorcerer with another Hero within four straight segments and clear line of sight; barriers, Heroes and Block tokens obstruct the path.',
    },
    {
      id: 'hero-ability-alternatives',
      description:
        'Bard may Inspire a ready Hero or Encore an exhausted Hero for one normal movement without changing status; if the moved Hero claims, it—not the Bard—becomes Last Claimant. Rogue Deceive may Conceal a top card or Pilfer it onto another stack. Merchant chooses Trade or Bargain on each claim; Bargain reveals up to two, scores one, and discards the other.',
    },
    {
      id: 'sorcerer-teleport-dc-14',
      description: 'Teleport uses DC 14; Sorcerer Dash remains DC 12.',
    },
    {
      id: 'dash-checks-and-restore',
      description:
        'Dash uses the Hero’s Dash DC (defaulting to its Action DC or DC 10; Ranger and Monk DC 13, Sorcerer DC 12). Restore is mandatory when eligible; a successful Hero Action check makes it optional.',
    },
    {
      id: 'sentinel-ward-and-block',
      description:
        'Sentinel chooses Ward to protect an empty or occupied intersection one normal move away from Hero Action targeting, or Block to place a token on an unoccupied legal normal-move destination. Block prevents Heroes entering or passing through the intersection and blocks line of sight until the creator’s next activation; a copied effect belongs to the Shapeshifter.',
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
      id: 'monk-vault-passive-dash-dc13',
      description:
        'Monk is Passive, DC 13. Every Dash travels exactly two connected segments, optionally turning and ignoring up to one obstruction; a Sentinel’s stone Block token cannot be entered or passed. Normal movement is unchanged.',
    },
    {
      id: 'alternating-team-matches',
      description:
        'Four- and six-player team matches alternate seats between Team A (players 1, 3, 5) and Team B (players 2, 4, 6). Teammates play normally and combine claimed cards for one team score.',
    },
    {
      id: 'last-claimant',
      description:
        'A Hero that scores a card becomes the Last Claimant and cannot claim in a later activation until a different Hero successfully claims. Eligibility is fixed at activation start, allowing multiple claims that activation, including on a natural-20 bonus move; this follows Hero identity across players and returns.',
    },
  ],
} as const;
