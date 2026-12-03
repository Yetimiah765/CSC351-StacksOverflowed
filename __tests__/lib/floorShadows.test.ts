import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import { COLS, FLOOR_OBJECTS, LEFT_WALL, RIGHT_WALL, ROWS, TILE_METRES, pieceLayout } from '../../lib/casinoFloor';
import { SHADOW_HEIGHT, SHADOW_MARGIN, SHADOW_STRENGTH, floorShadowPatches, hasFloorShadow } from '../../lib/floorShadows';

// SRS-107.16: soft shadows on the casino floor under each game (its table or
// machine, each chair and its dealer), and under the pillars and plants,
// painted once from the shapes that block the way rather than cast by the
// games' lights in real time (which cost the lobby 35 of its 89 frames a
// second).

const patchesFor = (id: string) => {
  const object = FLOOR_OBJECTS.find((candidate) => candidate.id === id)!;
  return floorShadowPatches([object]);
};

describe('Soft shadows under the games (SRS-107.16)', () => {
  it('lie under every game, pillar and plant: one under each part that stands on the floor', () => {
    for (const object of FLOOR_OBJECTS.filter(hasFloorShadow)) {
      expect(floorShadowPatches([object]).length, object.id).toBe(pieceLayout(object).solid.length);
    }
    const games = FLOOR_OBJECTS.filter((object) => ['poker', 'blackjack', 'roulette', 'slots', 'sports-betting'].includes(object.kind));
    expect(games.length).toBeGreaterThanOrEqual(5);
    for (const game of games) expect(floorShadowPatches([game]).length, game.id).toBeGreaterThan(1);
  });

  it("put a shadow under the poker table, each of its six chairs and its dealer", () => {
    const poker = FLOOR_OBJECTS.find((object) => object.kind === 'poker')!;
    const layout = pieceLayout(poker);
    expect(layout.chairs).toHaveLength(6);
    expect(patchesFor(poker.id).length).toBe(layout.solid.length);
    // The table's own shadow is round, centred under it, and reaches past its edge by the margin.
    const table = layout.solid.find((shape) => shape.type === 'ellipse')!;
    const [cx, cz] = [(poker.x + poker.w / 2 - COLS / 2) * TILE_METRES, (poker.y + poker.h / 2 - ROWS / 2) * TILE_METRES];
    const under = patchesFor(poker.id).find((patch) => patch.round && Math.abs(patch.x - cx) < 1e-9 && Math.abs(patch.z - cz) < 1e-9)!;
    expect(under).toBeDefined();
    if (table.type === 'ellipse') {
      expect(under.w).toBeCloseTo(2 * table.rx + 2 * SHADOW_MARGIN);
      expect(under.d).toBeCloseTo(2 * table.rz + 2 * SHADOW_MARGIN);
    }
  });

  it("leave the bar and the shop alone: they stand in their own alcoves", () => {
    for (const object of FLOOR_OBJECTS.filter((candidate) => candidate.kind === 'bar' || candidate.kind === 'shop')) {
      expect(hasFloorShadow(object)).toBe(false);
    }
    const all = floorShadowPatches();
    const inside = all.length;
    expect(inside).toBe(FLOOR_OBJECTS.filter(hasFloorShadow).reduce((sum, object) => sum + pieceLayout(object).solid.length, 0));
  });

  it('stay on the casino floor, between its walls', () => {
    const left = (LEFT_WALL - COLS / 2) * TILE_METRES;
    const right = (RIGHT_WALL - COLS / 2) * TILE_METRES;
    for (const patch of floorShadowPatches()) {
      expect(patch.x - patch.w / 2).toBeGreaterThanOrEqual(left - SHADOW_MARGIN - 1e-9);
      expect(patch.x + patch.w / 2).toBeLessThanOrEqual(right + SHADOW_MARGIN + 1e-9);
    }
  });

  it('sit just above the rugs and darken without blacking out', () => {
    expect(SHADOW_HEIGHT).toBeGreaterThan(0.006);
    expect(SHADOW_HEIGHT).toBeLessThan(0.02);
    expect(SHADOW_STRENGTH).toBeGreaterThan(0.3);
    expect(SHADOW_STRENGTH).toBeLessThan(1);
  });

  it('are two instanced meshes on the floor, shown at the high graphics quality (SRS-107.13)', () => {
    const scene = readFileSync(join(__dirname, '../../components/casinoFloor/Scene.tsx'), 'utf8');
    expect(scene).toContain('<FloorShadows />');
    expect(scene).toContain("<group visible={quality === 'high'}>");
    expect(scene.match(/<ShadowPatches patches=/g)).toHaveLength(2);
    expect(scene).toContain('<instancedMesh ref={mesh} args={[undefined, undefined, patches.length]}>');
  });
});
