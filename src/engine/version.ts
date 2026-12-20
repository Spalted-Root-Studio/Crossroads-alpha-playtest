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
  id: 'crossroads-digital-game',
  version: '0.15.0',
  scope: 'crossroads-digital-game',
  amendments: [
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
