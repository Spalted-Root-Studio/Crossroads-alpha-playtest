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
const WALNUT_TEXTURE_ART = new URL('./assets/walnut-texture.png', import.meta.url).href;
const DARK_TIMBER_TEXTURE_ART = new URL('./assets/dark-timber-texture.png', import.meta.url).href;
const BIRCH_TEXTURE_ART = new URL('./assets/birch-texture.jpg', import.meta.url).href;
const CARVED_WOOD_TEXTURE_SIZE = 740;
const CARVED_WOOD_TEXTURE_SEGMENT_COUNT = 4;
const CARVED_WOOD_TEXTURE_SEGMENT_SIZE = CARVED_WOOD_TEXTURE_SIZE / CARVED_WOOD_TEXTURE_SEGMENT_COUNT;
export const BLOCKED_POSITION_TOKEN_ART = new URL('./assets/sentinel-block-token.svg', import.meta.url).href;
export const STACK_CRESTS_ART = new URL('./assets/stack-crests.svg', import.meta.url).href;
export const COIN_PURSE_BADGE_ART = new URL('./assets/coin-purse-badge.svg', import.meta.url).href;
export const LAST_CLAIMANT_TOOLTIP =
  'Last Claimant: This hero cannot claim again until a different hero claims.';
const DIGITAL_BOARD_MARKER_ENLARGEMENT = 1.2;
const DIGITAL_BOARD_TOKEN_BASE_SCALE = 1.15;
const DIGITAL_BOARD_TOKEN_FOLLOWUP_ENLARGEMENT = 1.15;
const DIGITAL_BLOCK_TOKEN_SCALE = DIGITAL_BOARD_TOKEN_BASE_SCALE * DIGITAL_BOARD_MARKER_ENLARGEMENT;
const DIGITAL_BLOCK_TOKEN_DISPLAY_SCALE = 0.75;
export const DIGITAL_BOARD_TOKEN_SCALE = DIGITAL_BLOCK_TOKEN_SCALE * DIGITAL_BOARD_TOKEN_FOLLOWUP_ENLARGEMENT;

const PHYSICAL_HERO_TOKEN_DIAMETER_MM = 25;
const PHYSICAL_WARD_OUTER_DIAMETER_MM = 30;
const PHYSICAL_WARD_INNER_DIAMETER_MM = 26;
export const DIGITAL_HERO_TOKEN_OUTER_DIAMETER = 46;
export const DIGITAL_STACK_MARKER_RADIUS = 29;
export const DIGITAL_STACK_MARKER_DIAMETER = DIGITAL_STACK_MARKER_RADIUS * 2;
const DIGITAL_UNITS_PER_PHYSICAL_MM = DIGITAL_HERO_TOKEN_OUTER_DIAMETER / PHYSICAL_HERO_TOKEN_DIAMETER_MM;

const wardOuterRadius =
  ((PHYSICAL_WARD_OUTER_DIAMETER_MM * DIGITAL_UNITS_PER_PHYSICAL_MM) / 2) * DIGITAL_BOARD_TOKEN_SCALE;
const wardInnerRadius =
  ((PHYSICAL_WARD_INNER_DIAMETER_MM * DIGITAL_UNITS_PER_PHYSICAL_MM) / 2) * DIGITAL_BOARD_TOKEN_SCALE;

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
  DIGITAL_BLOCK_TOKEN_SCALE *
  DIGITAL_BLOCK_TOKEN_DISPLAY_SCALE;

const STACK_CREST_IDS: Readonly<Record<string, string>> = {
  Crown: 'crown',
  Dragon: 'dragon',
  Tree: 'tree',
};

function svgNumber(value: number): string {
  return Number(value.toFixed(2)).toString();
}

export function carvedWoodTextureMarkup(
  name: string,
  x: number,
  y: number,
  size: number,
  instanceId: string,
  status: CharacterStatus = 'ready',
): string {
  const index = TOKEN_NAMES.indexOf(name as (typeof TOKEN_NAMES)[number]);
  if (index < 0) throw new Error(`Missing carved timber texture segment for "${name}".`);
  const segmentX = (index % CARVED_WOOD_TEXTURE_SEGMENT_COUNT) * CARVED_WOOD_TEXTURE_SEGMENT_SIZE;
  const segmentY = Math.floor(index / CARVED_WOOD_TEXTURE_SEGMENT_COUNT) * CARVED_WOOD_TEXTURE_SEGMENT_SIZE;
  const clipCenter = CARVED_WOOD_TEXTURE_SEGMENT_SIZE / 2;
  const clipRadius = CARVED_WOOD_TEXTURE_SEGMENT_SIZE * 0.46;
  const clipId = `carved-wood-${instanceId.replace(/[^a-zA-Z0-9_-]/g, '-')}`;

  return `<svg class="carved-wood-texture" data-wood-crop="${index}" x="${svgNumber(x)}" y="${svgNumber(y)}" width="${svgNumber(size)}" height="${svgNumber(size)}" viewBox="${svgNumber(segmentX)} ${svgNumber(segmentY)} ${svgNumber(CARVED_WOOD_TEXTURE_SEGMENT_SIZE)} ${svgNumber(CARVED_WOOD_TEXTURE_SEGMENT_SIZE)}" preserveAspectRatio="none" overflow="hidden" aria-hidden="true">
      <defs><clipPath id="${clipId}" clipPathUnits="userSpaceOnUse"><circle cx="${svgNumber(segmentX + clipCenter)}" cy="${svgNumber(segmentY + clipCenter)}" r="${svgNumber(clipRadius)}" /></clipPath></defs>
      <image href="${status === 'exhausted' ? BIRCH_TEXTURE_ART : index >= 10 ? DARK_TIMBER_TEXTURE_ART : WALNUT_TEXTURE_ART}" x="0" y="0" width="${CARVED_WOOD_TEXTURE_SIZE}" height="${CARVED_WOOD_TEXTURE_SIZE}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${clipId})" />
    </svg>`;
}

export function lastClaimantBoardBadgeMarkup(x: number, y: number): string {
  const badgeOffsetScale = DIGITAL_BLOCK_TOKEN_SCALE / DIGITAL_BOARD_TOKEN_SCALE;
  const offsetX = 35 * badgeOffsetScale;
  const offsetY = 13 * badgeOffsetScale;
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

  const maskId = `stack-crest-${crestId}-${x}-${y}`;

  return `<svg
    class="stack-crest"
    x="${x - 20}"
    y="${y - 20}"
    width="40"
    height="40"
    viewBox="0 0 40 40"
    aria-hidden="true"
  >
    <defs>
      <mask id="${maskId}" maskUnits="userSpaceOnUse"
            x="0" y="0" width="40" height="40">
        <circle cx="20" cy="20" r="15" fill="white" />
      </mask>
    </defs>

    <rect
      width="40"
      height="40"
      fill="url(#token-brass)"
      mask="url(#${maskId})"
    />
  </svg>`;
}

export interface TokenArt {
  href: string;
  viewBox: string;
  filterId: string;
  fill: string;
  rim: string;
}

export function characterTokenArt(name: string, status: CharacterStatus): TokenArt | null {
  const index = TOKEN_NAMES.indexOf(name as (typeof TOKEN_NAMES)[number]);
  if (index < 0) return null;

  const centerX = 18.5 + (index % 5) * 31;
  const centerY = 18.5 + Math.floor(index / 5) * 39;
  const advanced = index >= 10;
  if (status === 'exhausted') {
    return {
      href: EXHAUSTED_SHEET,
      viewBox: `${centerX - 12.5} ${centerY - 12.5} 25 25`,
      filterId: 'token-art-exhausted',
      fill: '#e6ddc6',
      rim: 'url(#token-timber)',
    };
  }

  return {
    href: READY_SHEET,
    viewBox: `${centerX - 12.5} ${centerY - 12.5} 25 25`,
    filterId: advanced ? 'token-art-advanced' : 'token-art-core',
    fill: advanced ? '#282723' : '#563921',
    rim: advanced ? 'url(#token-silver)' : 'url(#token-birch)',
  };
}
