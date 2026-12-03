// Soft shadows on the casino floor under each game (SRS-107.16): under its
// table or machine, each chair and its dealer, as the game's light straight
// above would cast them, and under the pillars and plants. They're painted
// patches, laid out once from the same shapes that block the way
// (pieceLayout() in lib/casinoFloor.ts), not real-time shadows: letting the
// five games' spotlights cast real shadows made every pixel check five
// shadow maps, which took the lobby from 89 to 54 frames a second and froze
// it for 0.6 s while their shaders compiled, while these cost two draw calls.
// The lobby's furniture has had painted shadows like these from the start.
// Pure, so it's unit-tested in __tests__/lib/floorShadows.test.ts.

import { COLS, FLOOR_OBJECTS, ROWS, TILE_METRES, pieceLayout, type FloorObject } from './casinoFloor';

/** How far past a shape's edge its shadow fades out, in metres. */
export const SHADOW_MARGIN = 0.18;
/** How dark a shadow is at its darkest (0 to 1). */
export const SHADOW_STRENGTH = 0.7;
/** Height above the floor: just over the rugs (whose top is 6 mm up). */
export const SHADOW_HEIGHT = 0.012;

/** A soft shadow on the floor: round (circle or ellipse) or box-shaped, w by d metres, centred on x, z (world metres). */
export interface ShadowPatch {
  round: boolean;
  x: number;
  z: number;
  w: number;
  d: number;
}

/** Whether a floor object gets shadows: everything but the bar and the shop, which stand in their own alcoves with their own floors. */
export function hasFloorShadow(object: Pick<FloorObject, 'kind'>): boolean {
  return object.kind !== 'bar' && object.kind !== 'shop';
}

/** Every soft shadow on the casino floor, in world metres. */
export function floorShadowPatches(objects: FloorObject[] = FLOOR_OBJECTS): ShadowPatch[] {
  const patches: ShadowPatch[] = [];
  for (const object of objects) {
    if (!hasFloorShadow(object)) continue;
    const cx = (object.x + object.w / 2 - COLS / 2) * TILE_METRES;
    const cz = (object.y + object.h / 2 - ROWS / 2) * TILE_METRES;
    for (const shape of pieceLayout(object).solid) {
      const grow = 2 * SHADOW_MARGIN;
      if (shape.type === 'box') patches.push({ round: false, x: cx + shape.x, z: cz + shape.z, w: shape.w + grow, d: shape.d + grow });
      else if (shape.type === 'ellipse') patches.push({ round: true, x: cx + shape.x, z: cz + shape.z, w: 2 * shape.rx + grow, d: 2 * shape.rz + grow });
      else patches.push({ round: true, x: cx + shape.x, z: cz + shape.z, w: 2 * shape.r + grow, d: 2 * shape.r + grow });
    }
  }
  return patches;
}
