// The casino floor and lobby's graphics quality (SRS-107.13). They start at
// high, with the richer lighting (SRS-107.14 and SRS-107.16), and watch how
// smoothly the device draws them: if the frame rate stays below LOW_FPS for
// SLOW_SECONDS in a row, they turn the richer lighting down without
// reloading or rebuilding shaders, and this browser remembers it, so later
// visits start at low. A remembered low lasts REMEMBER_LOW_DAYS, then the
// next visit tries high again, in case the device was only busy that day.
// Pure, so it's unit-tested in __tests__/lib/graphicsQuality.test.ts; the
// scene feeds FrameRateWatch each frame's length.

export type GraphicsQuality = 'high' | 'low';

/** Where this browser remembers a step down to low (localStorage: it's a per-device setting). */
export const QUALITY_KEY = 'casino-floor-graphics';
/** Below this many frames a second, the floor is too slow for the richer lighting. */
export const LOW_FPS = 45;
/** How many whole seconds in a row it must be that slow before stepping down. */
export const SLOW_SECONDS = 4;
/** Seconds ignored once the floor starts drawing, while textures upload and models arrive. */
export const GRACE_SECONDS = 3;
/** A frame longer than this (the tab was hidden, or the page was busy elsewhere) restarts the count. */
export const HITCH_SECONDS = 0.5;
/** How long a step down is remembered. */
export const REMEMBER_LOW_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The quality to start at, from what this browser remembered (`raw`) at `now`. */
export function startingQuality(raw: string | null, now: number): GraphicsQuality {
  if (!raw) return 'high';
  try {
    const saved = JSON.parse(raw) as { quality?: unknown; at?: unknown };
    if (saved.quality !== 'low' || typeof saved.at !== 'number') return 'high';
    // A step down remembered from the future (a changed clock) or too long ago is forgotten.
    return saved.at <= now && now - saved.at < REMEMBER_LOW_DAYS * DAY_MS ? 'low' : 'high';
  } catch {
    return 'high';
  }
}

/** What to remember after stepping down to low at `now`. */
export function rememberLow(now: number): string {
  return JSON.stringify({ quality: 'low', at: now });
}

/**
 * Watches the frame rate, one frame at a time. `frame()` returns true once,
 * on the frame that completes SLOW_SECONDS slow seconds in a row (after the
 * first GRACE_SECONDS), and never again.
 */
export class FrameRateWatch {
  private started = 0;
  private windowTime = 0;
  private windowFrames = 0;
  private slowInARow = 0;
  private decided = false;

  /** `delta` is the frame's length in seconds. */
  frame(delta: number): boolean {
    if (this.decided || !(delta > 0)) return false;
    if (delta > HITCH_SECONDS) {
      // Not the scene being slow: start the current second, and the run of slow ones, over.
      this.windowTime = 0;
      this.windowFrames = 0;
      this.slowInARow = 0;
      return false;
    }
    if (this.started < GRACE_SECONDS) {
      this.started += delta;
      return false;
    }
    this.windowTime += delta;
    this.windowFrames += 1;
    if (this.windowTime < 1) return false;
    const fps = this.windowFrames / this.windowTime;
    this.windowTime = 0;
    this.windowFrames = 0;
    this.slowInARow = fps < LOW_FPS ? this.slowInARow + 1 : 0;
    if (this.slowInARow < SLOW_SECONDS) return false;
    this.decided = true;
    return true;
  }
}

/** The canvas's pixel ratio range at each quality: low draws fewer pixels, which costs no shader rebuild. */
export const PIXEL_RATIO: Record<GraphicsQuality, [number, number]> = {
  high: [1, 1.75],
  low: [1, 1.25],
};
