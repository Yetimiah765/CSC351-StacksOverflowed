import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { REEL_STOP_MS } from '../../lib/slotReels';
import { PAYTABLE, SYMBOL_WEIGHTS, type SlotSymbolName } from '../../lib/slots';
import {
  CABINET,
  DECK,
  FACE_ANGLE,
  LEVER,
  MESSAGE_BOARD,
  PAYTABLE_STAND,
  REEL_FACES,
  REEL_OVERSHOOT,
  REEL_SPINS,
  REEL_STRIP,
  REEL_WINDOW,
  STOOL_VIEW,
  deckButtonX,
  faceRotation,
  landingRotation,
  leverPullAt,
  reelAxisZ,
  reelRotationAt,
  reelSymbol,
  reelX,
  boardMessage,
  symbolAt,
  type CameraPose,
} from '../../lib/slots3d';

const TAU = Math.PI * 2;
const SYMBOLS = SYMBOL_WEIGHTS.map(([s]) => s);

/**
 * Where face `face` of a drum turned by `rotation` ends up, built the way the
 * 3D reel is: the drum turns about x by `rotation`, each face is turned back by
 * faceRotation(face) and stands out from the axis by the radius.
 */
function faceInWorld(face: number, rotation: number) {
  const drum = new THREE.Group();
  drum.rotation.x = rotation;
  const holder = new THREE.Group();
  holder.rotation.x = -faceRotation(face);
  const point = new THREE.Object3D();
  point.position.set(0, 0, CABINET.reelRadius);
  drum.add(holder);
  holder.add(point);
  drum.updateMatrixWorld(true);
  return point.getWorldPosition(new THREE.Vector3());
}

/** The face nearest the player (furthest out along +z) at `rotation`. */
function frontFace(rotation: number) {
  let best = 0;
  for (let f = 1; f < REEL_FACES; f++) if (faceInWorld(f, rotation).z > faceInWorld(best, rotation).z) best = f;
  return best;
}

describe('the 3D reels stop on the server’s symbols (SRS-307.8, SRS-307.3)', () => {
  it('has every symbol on every reel, and the three reels start at different places on the strip', () => {
    for (const reel of [0, 1, 2]) {
      const faces = Array.from({ length: REEL_FACES }, (_, f) => reelSymbol(reel, f));
      expect(new Set(faces)).toEqual(new Set(SYMBOLS));
    }
    expect(reelSymbol(0, 0)).not.toBe(reelSymbol(1, 0));
    expect(REEL_STRIP).toHaveLength(REEL_FACES);
  });

  it('lands each reel on every symbol, and that symbol’s painted face is the one at the front, on the payline', () => {
    for (const reel of [0, 1, 2]) {
      for (const symbol of SYMBOLS) {
        const rotation = landingRotation(reel, 0.7, symbol, 3);
        expect(symbolAt(reel, rotation)).toBe(symbol);
        const face = frontFace(rotation);
        expect(reelSymbol(reel, face)).toBe(symbol);
        // Square to the payline: straight out in front of the axis.
        const at = faceInWorld(face, rotation);
        expect(at.y).toBeCloseTo(0, 9);
        expect(at.z).toBeCloseTo(CABINET.reelRadius, 9);
      }
    }
  });

  it('always turns forwards, at least its whole turns, from wherever the last spin left it', () => {
    for (const reel of [0, 1, 2]) {
      let rotation = landingRotation(reel, 0, 'Seven', 0);
      for (const symbol of ['Cherry', 'Seven', 'Seven', 'Bar', 'Lemon'] as SlotSymbolName[]) {
        const { turns } = REEL_SPINS[reel];
        const next = landingRotation(reel, rotation, symbol, turns);
        expect(symbolAt(reel, next)).toBe(symbol);
        expect(next - rotation).toBeGreaterThanOrEqual(turns * TAU - 1e-9);
        expect(next - rotation).toBeLessThan((turns + 1) * TAU);
        rotation = next;
      }
    }
  });

  it('scrolls the symbols down the window as it turns, like a real reel', () => {
    const face = 5;
    const before = faceInWorld(face, faceRotation(face));
    const after = faceInWorld(face, faceRotation(face) + 0.1);
    expect(after.y).toBeLessThan(before.y);
    // The next face round comes into the window from above.
    expect(faceInWorld(face + 1, faceRotation(face)).y).toBeGreaterThan(0);
  });

  it('refuses a symbol that isn’t on the reel', () => {
    expect(() => landingRotation(0, 0, 'Diamond' as SlotSymbolName, 1)).toThrow();
  });
});

describe('the 3D reels keep the 2D reels’ timing (SRS-307.6)', () => {
  it('stops the reels left to right, the last within 1.5 seconds', () => {
    const stops = REEL_SPINS.map((s) => s.ms);
    expect(stops).toEqual([...REEL_STOP_MS]);
    expect(stops[0]).toBeLessThan(stops[1]);
    expect(stops[1]).toBeLessThan(stops[2]);
    expect(stops[2]).toBeLessThanOrEqual(1500);
  });

  it('starts where it was and ends exactly on the landing', () => {
    const to = landingRotation(1, 2, 'Bell', 4);
    expect(reelRotationAt(2, to, 0, 1200)).toBe(2);
    expect(reelRotationAt(2, to, 1200, 1200)).toBe(to);
    expect(reelRotationAt(2, to, 5000, 1200)).toBe(to);
    expect(symbolAt(1, reelRotationAt(2, to, 1200, 1200))).toBe('Bell');
  });

  it('only turns forwards until it swings a little past the stop, then settles back onto it', () => {
    const to = landingRotation(2, 0, 'Orange', 5);
    let last = 0;
    let furthest = 0;
    for (let ms = 10; ms <= 1500; ms += 10) {
      const now = reelRotationAt(0, to, ms, 1500);
      if (now < last) expect(last).toBeGreaterThan(to); // only ever back while past the stop
      furthest = Math.max(furthest, now);
      last = now;
    }
    expect(furthest).toBeGreaterThan(to);
    expect(furthest - to).toBeLessThanOrEqual(REEL_OVERSHOOT * FACE_ANGLE + 1e-9);
  });

  it('jumps straight to the landing when there is no time to spin (reduced motion)', () => {
    expect(reelRotationAt(0, 9, 0, 0)).toBe(9);
  });

  it('swings the lever down and springs it back up', () => {
    expect(leverPullAt(0)).toBe(0);
    expect(leverPullAt(LEVER.pullMs)).toBeCloseTo(1);
    expect(leverPullAt(LEVER.pullMs / 2)).toBeGreaterThan(0);
    expect(leverPullAt(LEVER.pullMs / 2)).toBeLessThan(1);
    expect(leverPullAt(LEVER.pullMs * 3)).toBe(0);
  });
});

describe('the machine and the camera (SRS-307.8)', () => {
  /** Where a world point lands on screen (-1..1 each way, +y up) from `pose`, as the 3D machine's camera sees it on a laptop. */
  function onScreen(pose: CameraPose, point: THREE.Vector3 | [number, number, number], aspect = 1280 / 736) {
    const camera = new THREE.PerspectiveCamera(40, aspect, 0.05, 40);
    camera.position.set(...pose.position);
    camera.lookAt(new THREE.Vector3(...pose.target));
    camera.updateMatrixWorld();
    return (Array.isArray(point) ? new THREE.Vector3(...point) : point.clone()).project(camera);
  }

  // The page's top bar covers about the top 10% of the view and its controls
  // strip about the bottom 12% (-1 to -0.76 on screen).
  const clearOfOverlays = (p: THREE.Vector3) => Math.abs(p.x) < 0.98 && p.y < 0.8 && p.y > -0.74;

  /** Where a bet button's top sits in the world, on the tipped deck. */
  function deckPoint(x: number) {
    const deck = new THREE.Group();
    deck.position.set(0, DECK.y, DECK.z);
    deck.rotation.x = DECK.tilt;
    const point = new THREE.Object3D();
    point.position.set(x, 0.04, 0);
    deck.add(point);
    deck.updateMatrixWorld(true);
    return point.getWorldPosition(new THREE.Vector3());
  }

  it('shows the whole reel window, the message board and the displays from the stool', () => {
    const halfW = REEL_WINDOW.width / 2;
    for (const [x, y] of [
      [-halfW, CABINET.paylineHeight - REEL_WINDOW.height / 2 - 0.1],
      [halfW, CABINET.paylineHeight - REEL_WINDOW.height / 2 - 0.1],
      [-halfW, MESSAGE_BOARD.top],
      [halfW, MESSAGE_BOARD.top],
    ]) {
      expect(clearOfOverlays(onScreen(STOOL_VIEW, [x, y, 0]))).toBe(true);
    }
  });

  it('shows the whole paytable stand beside the machine, turned towards the stool (SRS-309.4)', () => {
    const stand = new THREE.Group();
    stand.position.set(PAYTABLE_STAND.x, 0, PAYTABLE_STAND.z);
    stand.rotation.y = PAYTABLE_STAND.turn;
    stand.updateMatrixWorld(true);
    const corner = (x: number, y: number) => new THREE.Vector3(x, y, 0).applyMatrix4(stand.matrixWorld);
    const w = PAYTABLE_STAND.width / 2;
    for (const [x, y] of [
      [-w, PAYTABLE_STAND.bottom],
      [w, PAYTABLE_STAND.bottom],
      [-w, PAYTABLE_STAND.top],
      [w, PAYTABLE_STAND.top],
    ]) {
      expect(clearOfOverlays(onScreen(STOOL_VIEW, corner(x, y)))).toBe(true);
    }
    // Its face points towards the stool, not off across the room.
    const facing = new THREE.Vector3(0, 0, 1).applyQuaternion(stand.quaternion);
    const toStool = new THREE.Vector3(...STOOL_VIEW.position).sub(corner(0, 1.3)).normalize();
    expect(facing.dot(toStool)).toBeGreaterThan(0.9);
    // And it stands clear of the machine.
    expect(corner(w, 1).x).toBeLessThan(-CABINET.width / 2);
  });

  it('shows every button on the deck, so each can be clicked, and the lever', () => {
    for (let i = 0; i < 5; i++) expect(clearOfOverlays(onScreen(STOOL_VIEW, deckPoint(deckButtonX(i, 5))))).toBe(true);
    expect(clearOfOverlays(onScreen(STOOL_VIEW, deckPoint(DECK.spin.x)))).toBe(true);
    const [lx, ly, lz] = LEVER.pivot;
    expect(clearOfOverlays(onScreen(STOOL_VIEW, [lx, ly + LEVER.length + 0.04, lz]))).toBe(true);
  });

  it('tips the deck so its buttons face up and out towards the stool', () => {
    const top = new THREE.Vector3(0, 1, 0).applyEuler(new THREE.Euler(DECK.tilt, 0, 0));
    expect(top.y).toBeGreaterThan(0);
    expect(top.z).toBeGreaterThan(0);
  });

  it('keeps the bet buttons apart, left of Spin, and all on the deck', () => {
    for (const n of [1, 5]) {
      const xs = Array.from({ length: n }, (_, i) => deckButtonX(i, n));
      for (let i = 1; i < n; i++) expect(xs[i] - xs[i - 1]).toBeGreaterThan(2 * DECK.buttonRadius);
      expect(Math.min(...xs) - DECK.buttonRadius).toBeGreaterThan(-DECK.width / 2);
      expect(Math.max(...xs) + DECK.buttonRadius).toBeLessThan(DECK.spin.x - DECK.spin.radius);
    }
    expect(DECK.spin.x + DECK.spin.radius).toBeLessThan(DECK.width / 2);
  });

  it('fits the reels in the cabinet: inside the window, behind the glass, and the paytable above them', () => {
    expect(reelX(2) + CABINET.reelWidth / 2).toBeLessThan(REEL_WINDOW.width / 2);
    expect(reelX(0) - CABINET.reelWidth / 2).toBeGreaterThan(-REEL_WINDOW.width / 2);
    expect(reelAxisZ() + CABINET.reelRadius).toBeLessThan(0);
    expect(reelAxisZ() - CABINET.reelRadius).toBeGreaterThan(-CABINET.depth);
    expect(MESSAGE_BOARD.bottom).toBeGreaterThan(CABINET.paylineHeight + REEL_WINDOW.height / 2);
    expect(MESSAGE_BOARD.top).toBeLessThanOrEqual(CABINET.height);
    expect(CABINET.paylineHeight - REEL_WINDOW.height / 2).toBeGreaterThan(DECK.y);
  });
});

describe('the machine’s message board says how the spin went (SRS-307.8, SRS-308.2)', () => {
  it('shows the amount won and the paytable row that paid it', () => {
    const bells = PAYTABLE.findIndex((r) => r.label === 'Bell, Bell, Bell');
    const message = boardMessage({ kind: 'win', payout: 1250, multiplier: 50, row: bells });
    expect(message.tone).toBe('win');
    expect(message.headline).toBe('WIN 1,250!');
    expect(message.detail).toBe('BELL · BELL · BELL  ×50');
  });

  it('names "any other symbol" in the cherry row', () => {
    const cherries = PAYTABLE.findIndex((r) => r.reels[2] === null);
    expect(boardMessage({ kind: 'win', payout: 20, multiplier: 4, row: cherries }).detail).toBe('CHERRY · CHERRY · ANY  ×4');
  });

  it('says plainly when a spin doesn’t win, and while the reels turn', () => {
    expect(boardMessage({ kind: 'lose' })).toEqual({ headline: 'NO WIN', detail: 'TRY AGAIN', tone: 'lose' });
    expect(boardMessage({ kind: 'spinning' }).tone).toBe('spinning');
    expect(boardMessage({ kind: 'idle' }).tone).toBe('idle');
  });
});
