// How quickly the home page renders (SRS-NFR-110): within 3 seconds of
// navigation, measured with the browser's performance metrics on a 25 Mbps
// broadband connection. scripts/homePageLoad.ts (npm run test:home-load)
// loads the page in Chrome on that connection with an empty cache and times
// it; these say what it emulates and judge the runs.
//
// "Initial rendering" is taken at its strictest: not just the first paint,
// but the casino floor itself drawn, i.e. the 3D scene's shaders compiled and
// its "Opening the casino…" message replaced by the room.

/** SRS-NFR-110: the home page renders within this long of navigation. */
export const HOME_LOAD_LIMIT_MS = 3_000;

/** The broadband connection the SRS names, as Chrome's network emulation takes it. */
export const BROADBAND = {
  downloadMbps: 25,
  // The SRS gives only the download speed; these are ordinary for a 25 Mbps line.
  uploadMbps: 5,
  latencyMs: 40,
} as const;

/** BROADBAND in the units Chrome's Network.emulateNetworkConditions wants (bytes per second). */
export function networkConditions() {
  return {
    offline: false,
    latency: BROADBAND.latencyMs,
    downloadThroughput: (BROADBAND.downloadMbps * 1_000_000) / 8,
    uploadThroughput: (BROADBAND.uploadMbps * 1_000_000) / 8,
  };
}

/** One load of the home page, in ms from navigation (null if it never happened). */
export interface HomeLoadRun {
  firstPaintMs: number | null;
  largestPaintMs: number | null;
  casinoDrawnMs: number | null;
}

/** Whether every run drew the casino within the limit, with the figures to report. */
export function judgeHomeLoad(runs: HomeLoadRun[], limitMs = HOME_LOAD_LIMIT_MS) {
  const drawn = runs.map((run) => run.casinoDrawnMs).filter((ms): ms is number => ms !== null);
  const slowest = drawn.length ? Math.max(...drawn) : Number.NaN;
  return {
    count: runs.length,
    slowestMs: slowest,
    // A run that never drew the casino counts as a failure, not as a missing sample.
    meets: runs.length > 0 && drawn.length === runs.length && slowest <= limitMs,
  };
}
