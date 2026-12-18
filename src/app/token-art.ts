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
export const STACK_CRESTS_ART = new URL('./assets/stack-crests.svg', import.meta.url).href;
export const COIN_PURSE_BADGE_ART = new URL('./assets/coin-purse-badge.svg', import.meta.url).href;
export const LAST_CLAIMANT_TOOLTIP =
  'Last Claimant: This hero cannot claim again until a different hero claims.';
export const DIGITAL_BOARD_TOKEN_SCALE = 1.15;

const PHYSICAL_HERO_TOKEN_DIAMETER_MM = 25;
const PHYSICAL_WARD_OUTER_DIAMETER_MM = 30;
const PHYSICAL_WARD_INNER_DIAMETER_MM = 26;
export const DIGITAL_HERO_TOKEN_OUTER_DIAMETER = 46;
export const DIGITAL_STACK_MARKER_RADIUS = 29;
export const DIGITAL_STACK_MARKER_DIAMETER = DIGITAL_STACK_MARKER_RADIUS * 2;
const DIGITAL_UNITS_PER_PHYSICAL_MM = DIGITAL_HERO_TOKEN_OUTER_DIAMETER / PHYSICAL_HERO_TOKEN_DIAMETER_MM;

const wardOuterRadius = (PHYSICAL_WARD_OUTER_DIAMETER_MM * DIGITAL_UNITS_PER_PHYSICAL_MM) / 2;
const wardInnerRadius = (PHYSICAL_WARD_INNER_DIAMETER_MM * DIGITAL_UNITS_PER_PHYSICAL_MM) / 2;

export const DIGITAL_WARD_RING_GEOMETRY = {
  outerRadius: wardOuterRadius,
  innerRadius: wardInnerRadius,
  radius: (wardOuterRadius + wardInnerRadius) / 2,
  strokeWidth: wardOuterRadius - wardInnerRadius,
};

const BLOCK_TOKEN_VIEWBOX_SIZE = 40;
// Includes the shared stone SVG's outline stroke.
const BLOCK_TOKEN_VISIBLE_SIZE_IN_VIEWBOX = 32.4;
export const BLOCKED_POSITION_TOKEN_DISPLAY_SIZE =
  ((DIGITAL_STACK_MARKER_DIAMETER * BLOCK_TOKEN_VIEWBOX_SIZE) / BLOCK_TOKEN_VISIBLE_SIZE_IN_VIEWBOX) *
  DIGITAL_BOARD_TOKEN_SCALE;

const STACK_CREST_IDS: Readonly<Record<string, string>> = {
  Crown: 'crown',
  Dragon: 'dragon',
  Tree: 'tree',
};

function svgNumber(value: number): string {
  return Number(value.toFixed(2)).toString();
}

export function lastClaimantBoardBadgeMarkup(x: number, y: number): string {
  const offsetX = 35;
  const offsetY = -13;
  const size = 16;
  const halfSize = size / 2;
  return `<image class="last-claimant-board-badge" href="${COIN_PURSE_BADGE_ART}" x="${svgNumber(x + offsetX - halfSize)}" y="${svgNumber(y + offsetY - halfSize)}" width="${size}" height="${size}" role="img" aria-label="${LAST_CLAIMANT_TOOLTIP}" title="${LAST_CLAIMANT_TOOLTIP}" />`;
}

export function wardRingMarkup(x: number, y: number): string {
  return `<circle class="ward-ring" cx="${x}" cy="${y}" r="${svgNumber(DIGITAL_WARD_RING_GEOMETRY.radius)}" stroke-width="${svgNumber(DIGITAL_WARD_RING_GEOMETRY.strokeWidth)}" />`;
}

export function blockedPositionTokenMarkup(x: number, y: number): string {
  const size = BLOCKED_POSITION_TOKEN_DISPLAY_SIZE;
  const halfSize = size / 2;
  return `<image href="${BLOCKED_POSITION_TOKEN_ART}" x="${svgNumber(x - halfSize)}" y="${svgNumber(y - halfSize)}" width="${svgNumber(size)}" height="${svgNumber(size)}" aria-hidden="true" />`;
}

export function stackCrestMarkup(name: string, x: number, y: number): string {
  const crestId = STACK_CREST_IDS[name];
  if (!crestId) return '';

  return `<svg class="stack-crest" x="${x - 20}" y="${y - 20}" width="40" height="40" viewBox="0 0 40 40" aria-hidden="true"><use href="${STACK_CRESTS_ART}#${crestId}" /></svg>`;
}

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
