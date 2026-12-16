export type HeroArchetype = 'Attack' | 'Mobility' | 'Support' | 'Reshape';

export interface HeroReference {
  id: string;
  name: string;
  tier: 'Core' | 'Advanced';
  role: string;
  archetype: HeroArchetype | null;
  archetypes?: readonly HeroArchetype[];
  kind: 'Action' | 'Passive' | 'Action + Passive';
  dc: string;
  ability: string;
  reminder: string;
  portraitFile: string;
  portraitSource: string;
  portraitUrl: string;
}

export const HERO_REFERENCE_CARDS: readonly HeroReference[] = [
  {
    id: 'warrior',
    name: 'Warrior',
    tier: 'Core',
    role: 'Eliminator',
    archetype: 'Attack',
    kind: 'Action',
    dc: 'DC 8',
    ability: 'Attack',
    reminder:
      'Eliminate an adjacent character. A barrier on the connecting segment blocks Attack; Sanctuary may protect the target.',
    portraitFile: 'warrior.jpg',
    portraitSource: 'art/pencil/warrior.jpg',
    portraitUrl: new URL('./assets/hero-portraits/warrior.jpg', import.meta.url).href,
  },
  {
    id: 'druid',
    name: 'Druid',
    tier: 'Core',
    role: 'Controller',
    archetype: 'Reshape',
    kind: 'Action',
    dc: 'DC 10',
    ability: 'Reshape',
    reminder:
      'Place a barrier on any clear segment sharing an intersection with an existing barrier; if none exists, you cannot place. Remove any barrier anywhere.',
    portraitFile: 'druid.jpg',
    portraitSource: 'art/pencil/druid.jpg',
    portraitUrl: new URL('./assets/hero-portraits/druid.jpg', import.meta.url).href,
  },
  {
    id: 'bard',
    name: 'Bard',
    tier: 'Core',
    role: 'Support',
    archetype: 'Support',
    kind: 'Action',
    dc: 'DC 10',
    ability: 'Inspire / Encore',
    reminder:
      'Inspire: move another ready Hero one normal movement; it remains ready and does not use an ability. Encore: move an exhausted Hero one normal movement; it remains exhausted. Either Hero may claim for you.',
    portraitFile: 'bard.jpg',
    portraitSource: 'art/pencil/bard.jpg',
    portraitUrl: new URL('./assets/hero-portraits/bard.jpg', import.meta.url).href,
  },
  {
    id: 'cleric',
    name: 'Cleric',
    tier: 'Core',
    role: 'Recovery',
    archetype: 'Support',
    kind: 'Action + Passive',
    dc: 'DC 10',
    ability: 'Revive / Sanctuary',
    reminder:
      'Revive an eliminated character ready to an unoccupied perimeter intersection. Sanctuary: if a third character, even exhausted, is adjacent before Attack or Kill, you cannot be targeted.',
    portraitFile: 'cleric.jpg',
    portraitSource: 'art/pencil/cleric.jpg',
    portraitUrl: new URL('./assets/hero-portraits/cleric.jpg', import.meta.url).href,
  },
  {
    id: 'rogue',
    name: 'Rogue',
    tier: 'Core',
    role: 'Manipulator',
    archetype: 'Reshape',
    kind: 'Action',
    dc: 'DC 10',
    ability: 'Conceal / Pilfer',
    reminder:
      'Within three legal normal moves, Conceal a stack’s top card at its bottom, or Pilfer it onto the top of any other stack. The source stack may be occupied.',
    portraitFile: 'rogue.jpg',
    portraitSource: 'art/pencil/rogue.jpg',
    portraitUrl: new URL('./assets/hero-portraits/rogue.jpg', import.meta.url).href,
  },
  {
    id: 'ranger',
    name: 'Ranger',
    tier: 'Core',
    role: 'Mobility',
    archetype: 'Mobility',
    kind: 'Passive',
    dc: 'DC 13',
    ability: 'Stride',
    reminder:
      'Stride may enhance only Dash, once per own activation, for 1-3 unobstructed straight intersections. Ranger Dash is DC 13.',
    portraitFile: 'ranger.jpg',
    portraitSource: 'art/pencil/ranger.jpg',
    portraitUrl: new URL('./assets/hero-portraits/ranger.jpg', import.meta.url).href,
  },
  {
    id: 'sorcerer',
    name: 'Sorcerer',
    tier: 'Core',
    role: 'Mobility',
    archetype: 'Mobility',
    kind: 'Action',
    dc: 'DC 14',
    ability: 'Teleport',
    reminder:
      'Swap with a character in line of sight; barriers or other characters block sight. Teleport DC 14; Sorcerer Dash remains DC 12. Unavailable after ordinary Move. Choosing it first spends that Move even on normal failure; a natural 1 rolls back, and the natural-20 bonus Move is separate.',
    portraitFile: 'sorcerer.jpg',
    portraitSource: 'art/pencil/sorcerer.jpg',
    portraitUrl: new URL('./assets/hero-portraits/sorcerer.jpg', import.meta.url).href,
  },
  {
    id: 'merchant',
    name: 'Merchant',
    tier: 'Core',
    role: 'Manipulator',
    archetype: 'Support',
    kind: 'Passive',
    dc: 'DC 10',
    ability: 'Trade / Bargain',
    reminder:
      'When claiming, choose Trade: reveal up to three, score one and return the rest in any order; or Bargain: reveal up to two, score one and discard the other. Either can trigger when another Hero moves the Merchant onto a stack.',
    portraitFile: 'merchant.jpg',
    portraitSource: 'art/pencil/merchant.jpg',
    portraitUrl: new URL('./assets/hero-portraits/merchant.jpg', import.meta.url).href,
  },
  {
    id: 'sentinel',
    name: 'Sentinel',
    tier: 'Core',
    role: 'Controller',
    archetype: 'Support',
    kind: 'Action',
    dc: 'DC 8',
    ability: 'Ward',
    reminder:
      'Choose an empty or occupied intersection one normal move away. A Hero there cannot be targeted by another Hero Action until your next activation; Ward does not block movement or claiming. A copied Ward lasts until the Shapeshifter’s next activation.',
    portraitFile: 'sentinel.jpg',
    portraitSource: 'art/pencil/sentinel.jpg',
    portraitUrl: new URL('./assets/hero-portraits/sentinel.jpg', import.meta.url).href,
  },
  {
    id: 'assassin',
    name: 'Assassin',
    tier: 'Core',
    role: 'Eliminator',
    archetype: 'Attack',
    kind: 'Action',
    dc: 'DC 10',
    ability: 'Kill',
    reminder:
      'Eliminate an adjacent exhausted character. A barrier on the connecting segment blocks Kill; Sanctuary may protect the target.',
    portraitFile: 'assassin.jpg',
    portraitSource: 'art/pencil/assassin.jpg',
    portraitUrl: new URL('./assets/hero-portraits/assassin.jpg', import.meta.url).href,
  },
  {
    id: 'paladin',
    name: 'Paladin',
    tier: 'Advanced',
    role: 'Controller',
    archetype: 'Attack',
    kind: 'Passive',
    dc: 'DC 10',
    ability: 'Restrain',
    reminder:
      'While ready, adjacent Heroes cannot Dash or Short Rest, and their normal movement is limited to one segment. Their Hero Action checks take -2. Restrain is inactive while exhausted; natural 1 and 20 remain critical.',
    portraitFile: 'paladin.jpg',
    portraitSource: 'art/pencil/paladin.jpg',
    portraitUrl: new URL('./assets/hero-portraits/paladin.jpg', import.meta.url).href,
  },
  {
    id: 'warlock',
    name: 'Warlock',
    tier: 'Advanced',
    role: 'Disruption',
    archetype: 'Reshape',
    kind: 'Action',
    dc: 'DC 5',
    ability: 'Destroy',
    reminder:
      'Discard a stack’s top card within four line segments in a straight line and in clear line of sight (barriers or characters block sight). No player scores it.',
    portraitFile: 'warlock.jpg',
    portraitSource: 'art/pencil/warlock.jpg',
    portraitUrl: new URL('./assets/hero-portraits/warlock.jpg', import.meta.url).href,
  },
  {
    id: 'necromancer',
    name: 'Necromancer',
    tier: 'Advanced',
    role: 'Recovery',
    archetype: 'Support',
    kind: 'Action',
    dc: 'DC 12',
    ability: 'Undeath',
    reminder:
      'Return an eliminated character exhausted to any unoccupied intersection. It is in play immediately, but cannot be restored during this activation.',
    portraitFile: 'necromancer.jpg',
    portraitSource: 'art/pencil/necromancer.jpg',
    portraitUrl: new URL('./assets/hero-portraits/necromancer.jpg', import.meta.url).href,
  },
  {
    id: 'shapeshifter',
    name: 'Shapeshifter',
    tier: 'Advanced',
    role: 'Manipulator',
    archetype: null,
    archetypes: ['Attack', 'Mobility', 'Support', 'Reshape'],
    kind: 'Action',
    dc: 'Variable; Dash 10',
    ability: 'Shift',
    reminder:
      'Unavailable after ordinary Move; choose Shift first to skip that Move. Copy an in-play character’s Action using its DC, measured from the Shapeshifter. Treat an exhausted source as restored but do not restore it. Passives and Shift cannot be copied; natural-20 bonus Move remains allowed.',
    portraitFile: 'shapeshifter.jpg',
    portraitSource: 'art/pencil/shapeshifter.jpg',
    portraitUrl: new URL('./assets/hero-portraits/shapeshifter.jpg', import.meta.url).href,
  },
  {
    id: 'monk',
    name: 'Monk',
    tier: 'Advanced',
    role: 'Mobility',
    archetype: 'Mobility',
    kind: 'Passive',
    dc: 'DC 10',
    ability: 'Vault',
    reminder:
      'Once per own activation, enhance Move or Dash: exactly two connected segments; may turn, ignore up to one obstruction, and end unoccupied and not at start. Other own moves are one segment; save for Dash. Inspire or Encore may use Vault without spending this limit unless Paladin Restrain limits the movement.',
    portraitFile: 'monk.jpg',
    portraitSource: 'art/pencil/monk.jpg',
    portraitUrl: new URL('./assets/hero-portraits/monk.jpg', import.meta.url).href,
  },
];

const HERO_REFERENCE_BY_ID = new Map(
  HERO_REFERENCE_CARDS.map((card) => [card.id, card] as const),
);

export function heroReferenceForId(id: string): HeroReference {
  const reference = HERO_REFERENCE_BY_ID.get(id);
  if (!reference) throw new Error(`Missing Hero Reference Card data for "${id}".`);
  return reference;
}
