// Geometry and timing for the 3D roulette wheel (SRS-302.9), kept out of the
// component so they can be tested. Pure and DB-free; angles are in radians.
//
// The wheel lies flat and turns about its upright axis. A pocket's angle is
// measured round that axis from +x towards +z (the player's side), the way
// the pockets are painted on its texture, so pocket i sits at
// MARKER_ANGLE + i * POCKET_ANGLE when the wheel hasn't turned. Turning the
// wheel by `rotation` (three.js rotation.y, anticlockwise seen from above)
// moves every pocket to its angle minus `rotation`.

import { WHEEL_ORDER } from './bets';
import { SPIN_MS } from './wheel';

export const POCKET_ANGLE = (Math.PI * 2) / WHEEL_ORDER.length;

/** The marker on the bowl, nearest the player: the winning pocket stops under it. */
export const MARKER_ANGLE = Math.PI / 2;

/** Full turns the wheel makes on each spin before it settles. */
export const SPIN_TURNS = 4;

const TAU = Math.PI * 2;
const wrap = (a: number) => ((a % TAU) + TAU) % TAU;

/** Where pocket `index` is painted, round the wheel. */
export function pocketAngle(index: number): number {
  return MARKER_ANGLE + index * POCKET_ANGLE;
}

/** The rotation that turns the wheel SPIN_TURNS full turns past `current` and leaves `target` under the marker. */
export function landingAngle(current: number, target: number): number {
  const index = WHEEL_ORDER.indexOf(target);
  if (index === -1) throw new Error(`Not a roulette number: ${target}`);
  const offset = wrap(index * POCKET_ANGLE - wrap(current));
  return current + SPIN_TURNS * TAU + offset;
}

/** Which number is under the marker at a given rotation. */
export function numberUnderMarker(rotation: number): number {
  const index = Math.round(wrap(rotation) / POCKET_ANGLE) % WHEEL_ORDER.length;
  return WHEEL_ORDER[index];
}

/** Fast at first, then easing gently to rest, like the 2D wheel's curve. */
export function spinEase(k: number): number {
  const t = Math.min(1, Math.max(0, k));
  return 1 - Math.pow(1 - t, 4);
}

/**
 * The wheel's rotation `elapsedMs` into a spin from `from` to `to`. It reaches
 * `to` at SPIN_MS (SRS-302.7) and stays there.
 */
export function wheelRotationAt(from: number, to: number, elapsedMs: number, spinMs = SPIN_MS): number {
  if (spinMs <= 0) return to;
  return from + (to - from) * spinEase(elapsedMs / spinMs);
}

type Vec3 = [number, number, number];

/** The table's measurements, in metres, shared by the scene and the camera. */
export const TABLE = {
  width: 3.0,
  depth: 1.25,
  height: 0.78,
  /** The wheel's middle, at the table's left end. */
  wheel: [-0.85, 0.86, 0] as Vec3,
  /** The radius the pockets' middles sit at, and the height of their floor. */
  pocketRadius: 0.38,
  pocketHeight: 0.985,
};

/** Where the winning pocket is once the wheel has stopped: under the marker. */
export function winningPocketPosition(): Vec3 {
  const [x, , z] = TABLE.wheel;
  return [
    x + Math.cos(MARKER_ANGLE) * TABLE.pocketRadius,
    TABLE.pocketHeight,
    z + Math.sin(MARKER_ANGLE) * TABLE.pocketRadius,
  ];
}

export interface CameraPose {
  position: Vec3;
  target: Vec3;
}

/**
 * Seated at the table on the player's side, looking down over the whole of
 * it: the wheel on the left and the betting layout, where bets are placed by
 * clicking, on the right. The page keeps its controls to a strip along the
 * bottom of the view and the corners above the table.
 */
export const SEAT_VIEW: CameraPose = {
  position: [0, 2.95, 1.5],
  target: [0, 0.78, 0.04],
};

/**
 * SRS-303.4: close in over the winning pocket, the ball in it, looking down.
 * The camera aims a little nearer than the pocket, so the pocket sits in the
 * top half of the view, clear of the betting board.
 */
export function closeUpView(): CameraPose {
  const [x, y, z] = winningPocketPosition();
  return { position: [x, y + 0.42, z + 0.3], target: [x, y, z + 0.08] };
}

/** Partway (0–1) from one camera pose to another, eased at both ends. */
export function blendPose(from: CameraPose, to: CameraPose, k: number): CameraPose {
  const t = Math.min(1, Math.max(0, k));
  const s = t * t * (3 - 2 * t);
  const mix = (a: Vec3, b: Vec3): Vec3 => [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s];
  return { position: mix(from.position, to.position), target: mix(from.target, to.target) };
}
