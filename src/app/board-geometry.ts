import { boardSizeForMap, xy, type BoardMap, type Pos } from '../engine/board';

export const BOARD_INTERSECTION_RADIUS = 9;
export const BOARD_INTERSECTION_STROKE_WIDTH = 3;
export const BOARD_EDGE_STROKE_WIDTH = 3;

export function boardCoordinate(position: Pos, map?: BoardMap): string {
  const [x, y] = xy(position, boardSizeForMap(map));
  return `${String.fromCharCode(65 + x)}${y + 1}`;
}

export interface BoardEdgeEndpoints {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export function trimBoardEdgeToIntersectionMarkers(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): BoardEdgeEndpoints {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const length = Math.hypot(dx, dy);
  const inset =
    BOARD_INTERSECTION_RADIUS +
    BOARD_INTERSECTION_STROKE_WIDTH / 2 +
    BOARD_EDGE_STROKE_WIDTH / 2;
  if (length <= inset * 2) throw new Error('The board edge is too short to meet its intersection markers.');

  const unitX = dx / length;
  const unitY = dy / length;
  return {
    x1: x1 + unitX * inset,
    y1: y1 + unitY * inset,
    x2: x2 - unitX * inset,
    y2: y2 - unitY * inset,
  };
}
