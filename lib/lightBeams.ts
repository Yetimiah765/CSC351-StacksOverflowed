// Light beams over the games on the casino floor (SRS-107.17): each game's
// lamp shows as a soft beam of light through faintly hazy air, down to the
// game, with specks of dust drifting slowly through it. Where each beam is,
// its shape, and where every speck of dust is at any moment are worked out
// here; components/casinoFloor/LightBeams.tsx draws them. Pure, so it's
// unit-tested in __tests__/lib/lightBeams.test.ts.
//
// The dust is moved on the CPU from these functions each frame (a few hundred
// points, a moment's work), so what the tests check is what's drawn. With
// reduced motion it holds still: the scene asks for it at time 0 once.

import { COLS, FLOOR_OBJECTS, ROWS, TILE_METRES, type FloorObject } from './casinoFloor';

/** How high each game's lamp hangs (its lens, where its spotlight shines from), in metres. */
export const LAMP_HEIGHT = 4.4;
/** Half the angle of the cone each game's spotlight lights (radians). */
export const SPOT_ANGLE = 0.62;
/** The beam's radius at the lamp: the lens. */
export const BEAM_TOP_RADIUS = 0.12;
/**
 * How far the beam's edge leans out from straight down (radians). Narrower
 * than the spotlight's own cone, which fades out over a wide penumbra: the
 * beam shows the bright middle of the light.
 */
export const BEAM_ANGLE = 0.26;
/** How bright the beam is at the lamp, 0 to 1 (it fades towards the floor). */
export const BEAM_STRENGTH = 0.16;
/** Specks of dust in each beam. */
export const MOTES_PER_BEAM = 64;
/** The dust stays between these heights: above the table tops, below the lamp. */
export const DUST_LOW = 0.95;
export const DUST_HIGH = 4.05;
/** How far a speck can bob up or down from its own height, in metres. */
export const DUST_BOB = 0.16;

export type LampKind = FloorObject['kind'];

/** The colour of the light over each kind of floor object: warm white over the tables, a little pink over the slots, amber at the bar and the shop. */
export function lampColor(kind: LampKind): string {
  if (kind === 'bar' || kind === 'shop') return '#ffc27a';
  if (kind === 'slots') return '#ffd1e8';
  return '#ffe8c2';
}

/** The games that get a beam: every game standing out on the floor (the bar and the shop are in their own alcoves, under their own ceilings). */
export function hasBeam(object: Pick<FloorObject, 'kind' | 'interactive'>): boolean {
  return Boolean(object.interactive) && object.kind !== 'bar' && object.kind !== 'shop';
}

/** A beam of light: straight down from the lamp at x, z (world metres) to the floor. */
export interface Beam {
  id: string;
  x: number;
  z: number;
  color: string;
}

/** Every beam on the casino floor, one over each game, in world metres. */
export function lightBeams(objects: FloorObject[] = FLOOR_OBJECTS): Beam[] {
  return objects.filter(hasBeam).map((object) => ({
    id: object.id,
    x: (object.x + object.w / 2 - COLS / 2) * TILE_METRES,
    z: (object.y + object.h / 2 - ROWS / 2) * TILE_METRES,
    color: lampColor(object.kind),
  }));
}

/** The beam's radius at `height` metres above the floor: the lens at the lamp, widening towards the floor. */
export function beamRadiusAt(height: number): number {
  const below = Math.min(LAMP_HEIGHT, Math.max(0, LAMP_HEIGHT - height));
  return BEAM_TOP_RADIUS + below * Math.tan(BEAM_ANGLE);
}

/** How brightly the beam shows at `height`, 0 to 1: full at the lamp, fading towards the floor without quite going out. */
export function beamGlowAt(height: number): number {
  const down = Math.min(1, Math.max(0, (LAMP_HEIGHT - height) / LAMP_HEIGHT));
  return 0.15 + 0.85 * Math.pow(1 - down, 1.6);
}

/** One speck of dust: where it starts in its beam and how it drifts. */
export interface Mote {
  /** Which way from the beam's middle (radians). */
  around: number;
  /** How far out, as a share of the beam's radius at its height (0 to 0.9). */
  out: number;
  /** Its height before bobbing, in metres. */
  height: number;
  /** How fast it circles the beam's middle (radians a second, either way). */
  spin: number;
  /** How fast it bobs up and down (radians a second). */
  bobRate: number;
  /** Where it is in its bob and twinkle at time 0 (radians). */
  phase: number;
  /** How fast it catches the light and loses it again (radians a second). */
  twinkleRate: number;
}

/** A small seeded random number generator (mulberry32), so the dust is laid out the same way on every visit. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The specks of dust in the beam numbered `beamIndex`. */
export function beamMotes(beamIndex: number, count: number = MOTES_PER_BEAM): Mote[] {
  const random = seededRandom(0x5eed + beamIndex * 7919);
  const between = (low: number, high: number) => low + (high - low) * random();
  return Array.from({ length: count }, () => ({
    around: between(0, Math.PI * 2),
    // The square root spreads them evenly over the beam's cross-section, not bunched in the middle.
    out: 0.9 * Math.sqrt(random()),
    height: between(DUST_LOW + DUST_BOB, DUST_HIGH - DUST_BOB),
    spin: between(0.03, 0.11) * (random() < 0.5 ? -1 : 1),
    bobRate: between(0.25, 0.6),
    phase: between(0, Math.PI * 2),
    twinkleRate: between(0.6, 1.6),
  }));
}

/** The time the dust is drawn at: the scene's clock, or always 0 with reduced motion, so it holds still. */
export function dustTime(seconds: number, reducedMotion: boolean): number {
  return reducedMotion ? 0 : seconds;
}

/** Where a speck of dust is at time `t` (seconds), in world metres. */
export function motePosition(beam: Pick<Beam, 'x' | 'z'>, mote: Mote, t: number): { x: number; y: number; z: number } {
  // Bobbing on two slow waves, which together never reach past DUST_BOB.
  const y = mote.height + DUST_BOB * (0.75 * Math.sin(mote.bobRate * t + mote.phase) + 0.25 * Math.sin(2.3 * mote.bobRate * t + 1.7 * mote.phase));
  const angle = mote.around + mote.spin * t;
  // Swaying a little in and out as it circles, never past where it started.
  const out = mote.out * (0.9 + 0.1 * Math.sin(0.7 * mote.bobRate * t + mote.phase));
  const radius = out * beamRadiusAt(y);
  return { x: beam.x + radius * Math.cos(angle), y, z: beam.z + radius * Math.sin(angle) };
}

/** How brightly a speck at `height` shows at time `t`, 0 to 1: it catches the light now and then, more near the lamp and less near the beam's edge. */
export function moteBrightness(mote: Mote, height: number, t: number): number {
  const twinkle = 0.55 + 0.45 * Math.sin(mote.twinkleRate * t + mote.phase);
  return twinkle * beamGlowAt(height) * (1 - 0.5 * (mote.out / 0.9));
}
