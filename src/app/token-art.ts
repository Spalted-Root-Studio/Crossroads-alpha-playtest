import type { CharacterStatus } from '../engine';

const TOKEN_NAMES = [
  'Warrior',
  'Druid',
  'Bard',
  'Cleric',
  'Rogue',
  'Ranger',
  'Sorcerer',
  'Merchant',
  'Sentinel',
  'Assassin',
  'Paladin',
  'Warlock',
  'Necromancer',
  'Shapeshifter',
  'Monk',
] as const;

const READY_SHEET = new URL('../../rulebook/laser/crossroads-tokens-ready.svg', import.meta.url).href;
const EXHAUSTED_SHEET = new URL('../../rulebook/laser/crossroads-tokens-exhausted.svg', import.meta.url).href;
export const BLOCKED_POSITION_TOKEN_ART = new URL('./assets/sentinel-block-token.svg', import.meta.url).href;

export interface TokenArt {
  href: string;
  viewBox: string;
  filterId: string;
  fill: string;
  edge: string;
}

export function characterTokenArt(name: string, status: CharacterStatus): TokenArt | null {
  const index = TOKEN_NAMES.indexOf(name as (typeof TOKEN_NAMES)[number]);
  if (index < 0) return null;

  const centerX = 18.5 + (index % 5) * 31;
  const centerY = 18.5 + Math.floor(index / 5) * 39;
  if (status === 'exhausted') {
    return {
      href: EXHAUSTED_SHEET,
      viewBox: `${centerX - 12.5} ${centerY - 12.5} 25 25`,
      filterId: 'token-art-exhausted',
      fill: '#eeeae1',
      edge: '#625a4c',
    };
  }

  const advanced = index >= 10;
  return {
    href: READY_SHEET,
    viewBox: `${centerX - 12.5} ${centerY - 12.5} 25 25`,
    filterId: advanced ? 'token-art-advanced' : 'token-art-core',
    fill: advanced ? '#30302c' : '#563921',
    edge: advanced ? '#c8c0ad' : '#e8c99a',
  };
}
