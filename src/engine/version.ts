/** The rulebook revision this engine implements. Update together with rule changes. */
export const RULEBOOK = {
  path: 'rulebook/src/crossroads.html',
  /** Last commit touching the rulebook source. */
  commit: 'c8bedbb4724baf8093b136637b8cdd0bf8bf7fd1',
  /** Git blob hash of the current rulebook source. */
  blob: 'b1a15bb3dbb1e96555fe4b0488e71cb2021911c5',
} as const;

export const ENGINE_VERSION = '0.16.0';

export const PLAYTEST_RULESET = {
  id: 'crossroads-digital-game',
  version: '0.16.0',
  scope: 'crossroads-digital-game',
  amendments: [
    {
      id: 'sorcerer-teleport-consumes-ordinary-move',
      description:
        'Choosing Teleport consumes the Sorcerer’s ordinary Move even when the Action check fails; Teleport is unavailable after moving, and a natural-20 bonus move remains separate.',
    },
    {
      id: 'ranger-stride-once-per-activation',
      description:
        'Ranger Stride enhances at most one Dash per Ranger activation and does not affect normal movement.',
    },
    {
      id: 'monk-vault-passive-dash-dc13',
      description:
        'Monk is Passive with Dash DC 13; Vault affects every Dash and never normal movement.',
    },
    {
      id: 'warlock-action-dc-5',
      description:
        'Warlock Destroy uses Action DC 5.',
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
