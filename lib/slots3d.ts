// SRS-307.8: the 3D slot machine's reels, cabinet and camera, kept out of the
// component so they can be tested. Pure and DB-free (no three.js).
//
// Each reel is a drum of REEL_FACES flat faces turning about the x axis. Face
// k is painted at angle k * FACE_ANGLE round the drum; turning the drum by
// `rotation` brings the face at angle `rotation` to the front, on the payline.
// The rotation only ever grows, which scrolls the symbols down the window, the
// way a real reel turns.

import { REEL_CYCLES, REEL_STOP_MS } from './slotReels';
import { PAYTABLE, type SlotSymbolName } from './slots';

const TAU = Math.PI * 2;

/**
 * The symbols round each reel, in order. Every symbol is on it, the common
 * ones more than once, so a spin passes plenty of fruit and few sevens; which
 * symbol a reel stops on is always the server's (SRS-307.3), never the strip's.
 */
export const REEL_STRIP: readonly SlotSymbolName[] = [
  'Seven',
  'Cherry',
  'Lemon',
  'Bar',
  'Cherry',
  'Orange',
  'Bell',
  'Lemon',
  'Cherry',
  'Orange',
  'Bar',
  'Bell',
];

export const REEL_FACES = REEL_STRIP.length;
export const FACE_ANGLE = TAU / REEL_FACES;

/** How far round the strip each reel's faces start, so the three reels don't show the same rows. */
export const REEL_OFFSET = [0, 4, 8] as const;

/** The symbol painted on face `face` of reel `reel` (0-2). */
export function reelSymbol(reel: number, face: number): SlotSymbolName {
  return REEL_STRIP[(((face + REEL_OFFSET[reel]) % REEL_FACES) + REEL_FACES) % REEL_FACES];
}

const wrap = (a: number) => ((a % TAU) + TAU) % TAU;

/** The rotation that puts face `face` on the payline. */
export function faceRotation(face: number) {
  return face * FACE_ANGLE;
}

/** The face on the payline at `rotation`. */
export function faceAt(rotation: number) {
  return ((Math.round(rotation / FACE_ANGLE) % REEL_FACES) + REEL_FACES) % REEL_FACES;
}

/** The symbol on reel `reel`'s payline at `rotation`. */
export function symbolAt(reel: number, rotation: number): SlotSymbolName {
  return reelSymbol(reel, faceAt(rotation));
}

/**
 * Where a reel stops to show `symbol` on the payline: at least `turns` whole
 * turns forward from `current`, on the nearest face after that showing the
 * symbol.
 */
export function landingRotation(reel: number, current: number, symbol: SlotSymbolName, turns: number) {
  const faces = REEL_STRIP.flatMap((_, i) => (reelSymbol(reel, i) === symbol ? [i] : []));
  if (faces.length === 0) throw new Error(`Not on the reel: ${symbol}`);
  const from = current + turns * TAU;
  const ahead = (face: number) => wrap(faceRotation(face) - from);
  return from + Math.min(...faces.map(ahead));
}

/** Each reel's spin: how long it turns (SRS-307.6, the last within 1.5 s) and how many whole turns at least. */
export const REEL_SPINS = REEL_STOP_MS.map((ms, i) => ({ ms, turns: REEL_CYCLES[i] }));

/** How far past its stop a reel swings before settling back, as a share of a face (the CSS reels' small bounce). */
export const REEL_OVERSHOOT = 0.18;

/**
 * A reel's rotation `elapsedMs` into its spin from `from` to `to`: fast at
 * first, slowing, swinging a little past and settling back exactly on `to`
 * at `spinMs`. With no time to spin (reduced motion) it's at `to` at once.
 */
export function reelRotationAt(from: number, to: number, elapsedMs: number, spinMs: number) {
  if (spinMs <= 0 || elapsedMs >= spinMs) return to;
  if (elapsedMs <= 0) return from;
  const k = elapsedMs / spinMs;
  // Most of the way out with a strong ease-out, then the swing past and back.
  const settle = 0.82;
  const past = to + REEL_OVERSHOOT * FACE_ANGLE;
  if (k < settle) {
    const t = k / settle;
    return from + (past - from) * (1 - (1 - t) ** 3);
  }
  const t = (k - settle) / (1 - settle);
  return past + (to - past) * (t * t * (3 - 2 * t));
}

/**
 * The cabinet, in metres, standing on the floor with its front at z = 0 and
 * the player's stool in front of it (+z). The reels sit behind the glass in a
 * window `reelWindow` across, their middle (the payline) at `paylineHeight`.
 */
export const CABINET = {
  width: 0.86,
  height: 1.8,
  depth: 0.62,
  paylineHeight: 1.16,
  reelRadius: 0.25,
  reelWidth: 0.2,
  reelGap: 0.03,
  /** How far behind the cabinet's front the reels' front faces sit. */
  reelInset: 0.07,
  deckHeight: 0.8,
};

/** The middle of reel `i` (0-2) across the cabinet. */
export function reelX(i: number) {
  return (i - 1) * (CABINET.reelWidth + CABINET.reelGap);
}

/** The height of a reel face: the side of a regular polygon of REEL_FACES sides round the radius. */
export function faceHeight() {
  return 2 * CABINET.reelRadius * Math.tan(FACE_ANGLE / 2);
}

/** The reel window: as wide as the three reels and a margin, tall enough for a face above and below the payline. */
export const REEL_WINDOW = {
  width: 3 * CABINET.reelWidth + 2 * CABINET.reelGap + 0.06,
  height: faceHeight() * 2.5,
};

/** Where the drum's axis is: behind the front face on the payline by the radius. */
export function reelAxisZ() {
  return -CABINET.reelInset - CABINET.reelRadius;
}

/**
 * The button deck: a sloped shelf below the reels, with a button per bet
 * amount and Spin. `deckButton(i, n)` is where the i-th of n bet buttons is
 * along it, left to right; Spin is on the right.
 */
export const DECK = {
  y: CABINET.deckHeight,
  z: 0.13,
  /** Tipped about x so its top faces up and out towards the player (front edge lower). */
  tilt: 0.42,
  width: 0.8,
  depth: 0.26,
  buttonRadius: 0.05,
  spin: { x: 0.26, radius: 0.075 },
};

export function deckButtonX(i: number, n: number) {
  const left = -DECK.width / 2 + 0.07;
  const right = DECK.spin.x - DECK.spin.radius - 0.06;
  return n <= 1 ? (left + right) / 2 : left + ((right - left) * i) / (n - 1);
}

/** The lever on the cabinet's right side: its pivot, length, and how far it swings down when pulled. */
export const LEVER = {
  pivot: [CABINET.width / 2 + 0.06, 1.0, -0.12] as [number, number, number],
  length: 0.46,
  pull: 1.15,
  pullMs: 380,
};

/** How far the lever is swung, 0 up to 1 fully down, `elapsedMs` after it was pulled: down, then springing back. */
export function leverPullAt(elapsedMs: number, pullMs = LEVER.pullMs) {
  if (elapsedMs <= 0 || elapsedMs >= pullMs * 2.4) return 0;
  if (elapsedMs < pullMs) {
    const t = elapsedMs / pullMs;
    return t * t;
  }
  const t = (elapsedMs - pullMs) / (pullMs * 1.4);
  return 1 - t * t * (3 - 2 * t);
}

export interface CameraPose {
  position: [number, number, number];
  target: [number, number, number];
}

/**
 * From the stool, a step back: the whole machine, from the button deck to its
 * topper, with the lever beside it and the paytable stand to its left,
 * between the page's top bar and its controls strip.
 */
export const STOOL_VIEW: CameraPose = {
  position: [-0.12, 1.5, 2.75],
  target: [-0.12, 1.3, 0],
};

/** The LED message board over the reels, where the machine says how the spin went: its bottom and top edges. */
export const MESSAGE_BOARD = {
  bottom: CABINET.paylineHeight + REEL_WINDOW.height / 2 + 0.05,
  top: CABINET.height - 0.04,
};

/**
 * The paytable (SRS-309.4) on its own lit stand to the left of the machine,
 * where another machine in the row would be, turned in towards the stool so it
 * reads from there and leaves the machine's glass clear for the reels and the
 * message board.
 */
export const PAYTABLE_STAND = {
  x: -1.08,
  z: 0.18,
  /** How far it's turned (about y) to face the player. */
  turn: 0.34,
  width: 0.82,
  bottom: 0.72,
  top: 1.86,
};

/** How a spin went, as the page knows it. */
export type MachineOutcome =
  | { kind: 'idle' }
  | { kind: 'spinning' }
  | { kind: 'win'; payout: number; multiplier: number; row: number | null }
  | { kind: 'lose' };

export interface BoardMessage {
  /** The big line. */
  headline: string;
  /** The line under it. */
  detail: string;
  tone: 'idle' | 'spinning' | 'win' | 'lose';
}

/**
 * What the message board over the reels says (SRS-308.2): the amount won and
 * the paytable row that paid, or that the spin didn't win, or that the reels
 * are turning.
 */
export function boardMessage(outcome: MachineOutcome): BoardMessage {
  switch (outcome.kind) {
    case 'spinning':
      return { headline: 'GOOD LUCK', detail: 'REELS SPINNING…', tone: 'spinning' };
    case 'lose':
      return { headline: 'NO WIN', detail: 'TRY AGAIN', tone: 'lose' };
    case 'win': {
      const row = outcome.row === null ? null : PAYTABLE[outcome.row];
      const symbols = row ? row.reels.map((sym) => (sym === null ? 'ANY' : sym.toUpperCase())).join(' · ') : '';
      return {
        headline: `WIN ${outcome.payout.toLocaleString('en-US')}!`,
        detail: `${symbols}${symbols ? '  ' : ''}×${outcome.multiplier}`,
        tone: 'win',
      };
    }
    default:
      return { headline: 'PULL TO PLAY', detail: 'LINE UP 3 OF A KIND', tone: 'idle' };
  }
}
