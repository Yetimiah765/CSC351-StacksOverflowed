import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import {
  FrameRateWatch,
  GRACE_SECONDS,
  LOW_FPS,
  PIXEL_RATIO,
  REMEMBER_LOW_DAYS,
  SLOW_SECONDS,
  rememberLow,
  startingQuality,
} from '../../lib/graphicsQuality';

// SRS-107.13: the casino floor and lobby start at high quality, step down to
// low if the frame rate stays below 45 frames a second, without reloading,
// and remember it in this browser, so later visits start at low.

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 3, 18);

/** Feeds `watch` `seconds` of frames at `fps`; returns the second (from the start of this run) it stepped down at, or null. */
function run(watch: FrameRateWatch, fps: number, seconds: number): number | null {
  const delta = 1 / fps;
  let stepped: number | null = null;
  for (let t = 0; t < seconds; t += delta) {
    if (watch.frame(delta)) {
      if (stepped !== null) throw new Error('stepped down twice');
      stepped = t;
    }
  }
  return stepped;
}

describe('Graphics quality (SRS-107.13)', () => {
  describe('where a visit starts', () => {
    it('starts at high on a browser that has never stepped down', () => {
      expect(startingQuality(null, NOW)).toBe('high');
    });

    it('starts at low on a browser that stepped down lately', () => {
      expect(startingQuality(rememberLow(NOW - 2 * DAY), NOW)).toBe('low');
      expect(startingQuality(rememberLow(NOW), NOW)).toBe('low');
    });

    it(`tries high again once a step down is ${REMEMBER_LOW_DAYS} days old, in case the device was only busy that day`, () => {
      expect(startingQuality(rememberLow(NOW - REMEMBER_LOW_DAYS * DAY), NOW)).toBe('high');
    });

    it('starts at high when what was remembered is unreadable, or from the future', () => {
      for (const raw of ['', 'low', '{', '{"quality":"low"}', '{"quality":"medium","at":1}', JSON.stringify({ quality: 'low', at: '2026' })]) {
        expect(startingQuality(raw, NOW), raw).toBe('high');
      }
      expect(startingQuality(rememberLow(NOW + DAY), NOW)).toBe('high');
    });
  });

  describe('watching the frame rate', () => {
    it('never steps down while the floor draws smoothly', () => {
      expect(run(new FrameRateWatch(), 60, 120)).toBeNull();
      expect(run(new FrameRateWatch(), LOW_FPS + 2, 120)).toBeNull();
    });

    it(`steps down after ${SLOW_SECONDS} slow seconds in a row, once the first ${GRACE_SECONDS} have passed, and only once`, () => {
      const watch = new FrameRateWatch();
      const at = run(watch, 30, 60);
      expect(at).not.toBeNull();
      expect(at!).toBeGreaterThanOrEqual(GRACE_SECONDS + SLOW_SECONDS - 0.1);
      expect(at!).toBeLessThan(GRACE_SECONDS + SLOW_SECONDS + 1);
      expect(run(watch, 20, 60)).toBeNull();
    });

    it("doesn't count slowness while the floor is still settling in", () => {
      const watch = new FrameRateWatch();
      expect(run(watch, 20, GRACE_SECONDS - 0.1)).toBeNull();
      expect(run(watch, 60, 30)).toBeNull();
    });

    it('needs the slow seconds in a row: a smooth second in between starts the count again', () => {
      const watch = new FrameRateWatch();
      run(watch, 60, GRACE_SECONDS + 0.5);
      for (let i = 0; i < 5; i++) {
        expect(run(watch, 30, SLOW_SECONDS - 1)).toBeNull();
        expect(run(watch, 60, 1)).toBeNull();
      }
    });

    it("starts the count again after one very long frame (a hidden tab, or a busy moment that isn't the scene)", () => {
      const watch = new FrameRateWatch();
      run(watch, 60, GRACE_SECONDS + 0.5);
      expect(run(watch, 30, SLOW_SECONDS - 1)).toBeNull();
      expect(watch.frame(2)).toBe(false);
      expect(run(watch, 30, SLOW_SECONDS - 1.2)).toBeNull();
      expect(run(watch, 30, 2)).not.toBeNull();
    });

    it('ignores frames of no length', () => {
      const watch = new FrameRateWatch();
      for (const delta of [0, -1, Number.NaN]) expect(watch.frame(delta)).toBe(false);
    });
  });

  it('draws fewer pixels at low, which needs no shaders rebuilt', () => {
    expect(PIXEL_RATIO.low[1]).toBeLessThan(PIXEL_RATIO.high[1]);
  });

  it('is what the casino floor uses: its resolution follows the quality, and it only watches at high', () => {
    const scene = readFileSync(join(__dirname, '../../components/casinoFloor/Scene.tsx'), 'utf8');
    expect(scene).toContain('dpr={PIXEL_RATIO[quality]}');
    expect(scene).toContain("{ready && quality === 'high' ? <QualityWatch onSlow={stepDown} /> : null}");
    expect(scene).toContain('localStorage.setItem(QUALITY_KEY, rememberLow(Date.now()))');
  });
});
