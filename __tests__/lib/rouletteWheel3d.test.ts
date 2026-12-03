import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { WHEEL_ORDER } from '../../lib/roulette/bets';
import { SPIN_MS } from '../../lib/roulette/wheel';
import {
  MARKER_ANGLE,
  POCKET_ANGLE,
  SEAT_VIEW,
  SPIN_TURNS,
  TABLE,
  blendPose,
  closeUpView,
  landingAngle,
  numberUnderMarker,
  pocketAngle,
  wheelRotationAt,
  winningPocketPosition,
  type CameraPose,
} from '../../lib/roulette/wheel3d';
import { LAYOUT_HEIGHT, LAYOUT_SPOTS, layoutToWorld } from '../../lib/roulette/layout3d';

const TAU = Math.PI * 2;
const wrap = (a: number) => ((a % TAU) + TAU) % TAU;

/** Where a world point lands on screen (-1..1 each way, +y up) from `pose`, as the 3D table's camera sees it. */
function onScreen(pose: CameraPose, point: [number, number, number], aspect = 1280 / 736) {
  const camera = new THREE.PerspectiveCamera(42, aspect, 0.05, 60);
  camera.position.set(...pose.position);
  camera.lookAt(new THREE.Vector3(...pose.target));
  camera.updateMatrixWorld();
  return new THREE.Vector3(...point).project(camera);
}

describe('the 3D wheel lands on the server’s number (SRS-302.9)', () => {
  it('leaves every number under the marker', () => {
    for (const n of WHEEL_ORDER) {
      expect(numberUnderMarker(landingAngle(0, n))).toBe(n);
    }
  });

  it('turns the painted pocket itself to the marker, not just the number lookup', () => {
    // Turning by `rotation` moves a pocket painted at angle a to a - rotation.
    for (const n of WHEEL_ORDER) {
      const rotation = landingAngle(1.234, n);
      const landed = wrap(pocketAngle(WHEEL_ORDER.indexOf(n)) - rotation);
      expect(Math.abs(landed - wrap(MARKER_ANGLE))).toBeLessThan(1e-9);
    }
  });

  it('always spins forwards at least four full turns from wherever the last spin left it', () => {
    let rotation = 0;
    for (const n of [17, 0, 36, 5, 5, 26]) {
      const next = landingAngle(rotation, n);
      expect(numberUnderMarker(next)).toBe(n);
      expect(next - rotation).toBeGreaterThanOrEqual(SPIN_TURNS * TAU - 1e-9);
      expect(next - rotation).toBeLessThan((SPIN_TURNS + 1) * TAU);
      rotation = next;
    }
  });

  it('refuses a number that is not on the wheel', () => {
    expect(() => landingAngle(0, 37)).toThrow();
  });

  it('paints 37 pockets evenly round the wheel', () => {
    expect(POCKET_ANGLE * WHEEL_ORDER.length).toBeCloseTo(TAU);
  });
});

describe('the 3D wheel keeps the 2D wheel’s timing (SRS-302.7)', () => {
  it('starts where it was and stops exactly on the landing at SPIN_MS', () => {
    const to = landingAngle(2, 17);
    expect(wheelRotationAt(2, to, 0)).toBe(2);
    expect(wheelRotationAt(2, to, SPIN_MS)).toBe(to);
    expect(wheelRotationAt(2, to, SPIN_MS + 5000)).toBe(to);
    expect(numberUnderMarker(wheelRotationAt(2, to, SPIN_MS))).toBe(17);
  });

  it('only ever moves forwards, slowing to a stop', () => {
    const to = landingAngle(0, 26);
    let last = 0;
    let lastStep = Infinity;
    for (let ms = 100; ms <= SPIN_MS; ms += 100) {
      const now = wheelRotationAt(0, to, ms);
      expect(now).toBeGreaterThanOrEqual(last);
      expect(now - last).toBeLessThanOrEqual(lastStep + 1e-9);
      lastStep = now - last;
      last = now;
    }
  });

  it('jumps straight to the landing when there is no time to spin (reduced motion)', () => {
    expect(wheelRotationAt(0, 9, 0, 0)).toBe(9);
  });
});

describe('the camera (SRS-302.9, SRS-303.4)', () => {
  // The page's top bar covers about the top 10% of the view and the controls
  // strip about the bottom 22% (-1 to -0.55 on screen), so what the player
  // needs must fall between them.
  const clearOfOverlays = (p: THREE.Vector3) => Math.abs(p.x) < 0.98 && p.y < 0.8 && p.y > -0.55;

  it('from the seat, shows the whole wheel clear of the bar and the controls strip', () => {
    const [x, y, z] = TABLE.wheel;
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * TAU;
      expect(clearOfOverlays(onScreen(SEAT_VIEW, [x + Math.cos(a) * 0.62, y + 0.1, z + Math.sin(a) * 0.62]))).toBe(true);
    }
  });

  it('from the seat, shows every betting spot on the felt, so each can be clicked', () => {
    for (const spot of LAYOUT_SPOTS) {
      for (const [px, py] of [
        [spot.x, spot.y],
        [spot.x + spot.w, spot.y + spot.h],
      ]) {
        const [wx, wz] = layoutToWorld(px, py);
        expect(clearOfOverlays(onScreen(SEAT_VIEW, [wx, LAYOUT_HEIGHT, wz]))).toBe(true);
      }
    }
  });

  it('keeps the wheel off the printed layout', () => {
    const [wx] = TABLE.wheel;
    const [layoutLeft] = layoutToWorld(Math.min(...LAYOUT_SPOTS.map((s) => s.x)), 0);
    expect(wx + 0.62).toBeLessThan(layoutLeft);
    const [layoutRight] = layoutToWorld(Math.max(...LAYOUT_SPOTS.map((s) => s.x + s.w)), 0);
    expect(layoutRight).toBeLessThan(TABLE.width / 2);
    expect(wx - 0.62).toBeGreaterThan(-TABLE.width / 2);
  });

  it('closes in on the winning pocket, above it, with the pocket in the top half of the view', () => {
    const pocket = winningPocketPosition();
    const view = closeUpView();
    expect(view.position[1]).toBeGreaterThan(pocket[1]);
    const seen = onScreen(view, pocket);
    expect(Math.abs(seen.x)).toBeLessThan(0.05);
    expect(seen.y).toBeGreaterThan(0.1);
    expect(seen.y).toBeLessThan(0.9);
  });

  it('puts the winning pocket under the marker, on the player’s side of the wheel', () => {
    const [x, , z] = winningPocketPosition();
    expect(x).toBeCloseTo(TABLE.wheel[0]);
    expect(z).toBeGreaterThan(TABLE.wheel[2]);
  });

  it('moves smoothly from one view to the other and ends exactly on each', () => {
    const close = closeUpView();
    expect(blendPose(SEAT_VIEW, close, 0)).toEqual(SEAT_VIEW);
    expect(blendPose(SEAT_VIEW, close, 1)).toEqual(close);
    const half = blendPose(SEAT_VIEW, close, 0.5);
    expect(half.position[1]).toBeCloseTo((SEAT_VIEW.position[1] + close.position[1]) / 2);
  });
});
