import { describe, expect, it } from 'vitest';
import { spotKey, spotWins, type BetSpot } from '../../lib/roulette/bets';
import {
  LAYOUT_PLANE,
  LAYOUT_SIZE,
  LAYOUT_SPOTS,
  layoutToWorld,
  spotAt,
  spotAtUv,
  spotOnTable,
} from '../../lib/roulette/layout3d';

const middle = (s: (typeof LAYOUT_SPOTS)[number]) => [s.x + s.w / 2, s.y + s.h / 2] as const;

describe('the 3D table’s betting layout (SRS-302.9, SRS-301.9)', () => {
  it('has every spot the 2D board has, once each: 0–36, three columns, three dozens and six even-money spots', () => {
    const keys = LAYOUT_SPOTS.map((s) => spotKey(s.spot));
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toHaveLength(37 + 3 + 3 + 6);
    for (let n = 0; n <= 36; n++) expect(keys).toContain(spotKey({ type: 'Number', number: n }));
    for (const type of ['Column1', 'Column2', 'Column3', 'Dozen1', 'Dozen2', 'Dozen3', 'Red', 'Black', 'Odd', 'Even', 'Low', 'High'] as const) {
      expect(keys).toContain(spotKey({ type }));
    }
  });

  it('a click in the middle of a spot bets on that spot', () => {
    for (const s of LAYOUT_SPOTS) {
      const [px, py] = middle(s);
      expect(spotAt(px, py)?.spot).toEqual(s.spot);
      // The same through three.js's texture coordinates (v counts up from the bottom).
      expect(spotAtUv(px / LAYOUT_SIZE.width, 1 - py / LAYOUT_SIZE.height)?.spot).toEqual(s.spot);
    }
  });

  it('a click on the bare felt round the layout bets on nothing', () => {
    expect(spotAt(5, 5)).toBeNull();
    expect(spotAt(LAYOUT_SIZE.width - 5, LAYOUT_SIZE.height - 5)).toBeNull();
    expect(spotAtUv(0, 0)).toBeNull();
  });

  it('no two spots overlap, so a click can only mean one bet', () => {
    for (const a of LAYOUT_SPOTS) {
      for (const b of LAYOUT_SPOTS) {
        if (a === b) continue;
        const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
        expect(apart, `${spotKey(a.spot)} overlaps ${spotKey(b.spot)}`).toBe(true);
      }
    }
  });

  it('lays each line of twelve out as exactly one column bet’s numbers', () => {
    const lines = new Map<number, number[]>();
    for (const s of LAYOUT_SPOTS) {
      if (s.spot.type !== 'Number' || s.spot.number === 0) continue;
      lines.set(s.y, [...(lines.get(s.y) ?? []), s.spot.number]);
    }
    expect(lines.size).toBe(3);
    for (const [y, numbers] of lines) {
      const column = LAYOUT_SPOTS.find((s) => s.spot.type.startsWith('Column') && s.y === y)!;
      expect(numbers).toHaveLength(12);
      for (const n of numbers) expect(spotWins(column.spot as BetSpot, n)).toBe(true);
      // Ascending left to right.
      const byX = LAYOUT_SPOTS.filter((s) => s.y === y && s.spot.type === 'Number' && s.spot.number !== 0).sort((p, q) => p.x - q.x);
      expect(byX.map((s) => (s.spot as { number: number }).number)).toEqual([...numbers].sort((p, q) => p - q));
    }
  });

  it('keeps every spot on the felt it is printed on', () => {
    for (const s of LAYOUT_SPOTS) {
      expect(s.x).toBeGreaterThanOrEqual(0);
      expect(s.y).toBeGreaterThanOrEqual(0);
      expect(s.x + s.w).toBeLessThanOrEqual(LAYOUT_SIZE.width);
      expect(s.y + s.h).toBeLessThanOrEqual(LAYOUT_SIZE.height);
    }
  });

  it('puts a spot’s chips where it is printed on the table: the far edge of the felt is away from the player', () => {
    const [left, far] = layoutToWorld(0, 0);
    const [right, near] = layoutToWorld(LAYOUT_SIZE.width, LAYOUT_SIZE.height);
    expect(right - left).toBeCloseTo(LAYOUT_PLANE.width);
    expect(near - far).toBeCloseTo(LAYOUT_PLANE.depth);
    expect(near).toBeGreaterThan(far);
    const three = LAYOUT_SPOTS.find((s) => s.spot.type === 'Number' && s.spot.number === 3)!;
    const one = LAYOUT_SPOTS.find((s) => s.spot.type === 'Number' && s.spot.number === 1)!;
    expect(spotOnTable(three)[1]).toBeLessThan(spotOnTable(one)[1]);
  });
});
