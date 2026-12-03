// The betting layout printed on the 3D roulette table's felt (SRS-302.9):
// where each betting spot is, so the same numbers both paint the felt and
// say which spot a click landed on. Pure and DB-free.
//
// Positions are in the felt canvas's pixels (x right, y down: the far edge
// of the table at the top). layoutToWorld() turns them into the table's
// metres, matching the plane the canvas is drawn on.

import type { BetSpot, OutsideBetType } from './bets';
import { TABLE } from './wheel3d';

/** The felt canvas, in pixels. */
export const LAYOUT_SIZE = { width: 1536, height: 640 };

/** The printed layout's plane on the table: its middle (x, z) and size, in metres. */
export const LAYOUT_PLANE = { x: 0.6, z: 0.05, width: 1.62, depth: 0.68 };

const LEFT = 150;
const TOP = 60;
const CELL = 95;
const ROW = 120;
const BAND = 80;

export interface LayoutSpot {
  spot: BetSpot;
  /** The spot's rectangle on the felt canvas. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** What's printed on it ('' for Red and Black, which get a diamond). */
  label: string;
}

const DOZENS: { type: OutsideBetType; label: string }[] = [
  { type: 'Dozen1', label: '1st 12' },
  { type: 'Dozen2', label: '2nd 12' },
  { type: 'Dozen3', label: '3rd 12' },
];

const EVEN_MONEY: { type: OutsideBetType; label: string }[] = [
  { type: 'Low', label: '1-18' },
  { type: 'Even', label: 'EVEN' },
  { type: 'Red', label: '' },
  { type: 'Black', label: '' },
  { type: 'Odd', label: 'ODD' },
  { type: 'High', label: '19-36' },
];

/**
 * Every betting spot (SRS-301.9): 0 at the left; 1–36 in twelve groups of
 * three, so each line of twelve holds one column bet's numbers (3, 6 … 36 on
 * the far line); a 2:1 column spot at the end of each line; then the dozens
 * and the even-money spots along the player's side.
 */
export const LAYOUT_SPOTS: LayoutSpot[] = [
  { spot: { type: 'Number', number: 0 }, x: LEFT - 110, y: TOP, w: 110, h: ROW * 3, label: '0' },
  ...Array.from({ length: 36 }, (_, i): LayoutSpot => {
    const n = i + 1;
    return {
      spot: { type: 'Number', number: n },
      x: LEFT + (Math.ceil(n / 3) - 1) * CELL,
      y: TOP + (2 - ((n - 1) % 3)) * ROW,
      w: CELL,
      h: ROW,
      label: String(n),
    };
  }),
  ...(['Column3', 'Column2', 'Column1'] as const).map(
    (type, row): LayoutSpot => ({ spot: { type }, x: LEFT + 12 * CELL, y: TOP + row * ROW, w: 120, h: ROW, label: '2:1' }),
  ),
  ...DOZENS.map(
    ({ type, label }, i): LayoutSpot => ({ spot: { type }, x: LEFT + i * 4 * CELL, y: TOP + 3 * ROW, w: 4 * CELL, h: BAND, label }),
  ),
  ...EVEN_MONEY.map(
    ({ type, label }, i): LayoutSpot => ({ spot: { type }, x: LEFT + i * 2 * CELL, y: TOP + 3 * ROW + BAND, w: 2 * CELL, h: BAND, label }),
  ),
];

/** The spot at a point on the felt canvas, or null between or outside them. */
export function spotAt(px: number, py: number): LayoutSpot | null {
  return LAYOUT_SPOTS.find((s) => px >= s.x && px < s.x + s.w && py >= s.y && py < s.y + s.h) ?? null;
}

/** The spot a click landed on, from the texture coordinates three.js reports (0–1 each way, v up). */
export function spotAtUv(u: number, v: number): LayoutSpot | null {
  return spotAt(u * LAYOUT_SIZE.width, (1 - v) * LAYOUT_SIZE.height);
}

/** A point on the felt canvas, in the table's metres: [x, z] on the table top. */
export function layoutToWorld(px: number, py: number): [number, number] {
  return [
    LAYOUT_PLANE.x + (px / LAYOUT_SIZE.width - 0.5) * LAYOUT_PLANE.width,
    LAYOUT_PLANE.z + (py / LAYOUT_SIZE.height - 0.5) * LAYOUT_PLANE.depth,
  ];
}

/** A spot's middle and size on the table, in metres: [x, z, width, depth]. */
export function spotOnTable(spot: LayoutSpot): [number, number, number, number] {
  const [x, z] = layoutToWorld(spot.x + spot.w / 2, spot.y + spot.h / 2);
  return [x, z, (spot.w / LAYOUT_SIZE.width) * LAYOUT_PLANE.width, (spot.h / LAYOUT_SIZE.height) * LAYOUT_PLANE.depth];
}

/** The height of the felt the layout is printed on. */
export const LAYOUT_HEIGHT = TABLE.height + 0.004;
