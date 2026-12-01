// SRS-NFR-110 (npm run test:home-load [url] [runs]): how quickly the home page
// renders. Each run opens the page in a fresh headless Chrome (an empty cache,
// as on a first visit) on an emulated 25 Mbps connection (BROADBAND in
// lib/homePageLoad.ts) and times, from navigation, the first paint, the
// largest paint and when the casino floor is drawn (the 3D scene replaces its
// "Opening the casino…" message). The runs are judged against
// lib/homePageLoad.ts; exits 1 if the requirement isn't met.
//
// Measure a production build: the deployed site, or `npm run build && npm
// start` (the dev server compiles pages on request and is far slower). Needs
// Google Chrome; set CHROME_PATH if it isn't in the usual place.

import { HOME_LOAD_LIMIT_MS, BROADBAND, judgeHomeLoad, networkConditions, type HomeLoadRun } from '../lib/homePageLoad';
import { launchChrome, sleep } from './chrome';

const url = process.argv[2] ?? 'http://localhost:3000/';
const runs = Number(process.argv[3] ?? 5);
const GIVE_UP_MS = 30_000;

// Runs in the page before anything else: notes the largest paint, and the
// first animation frame on which the casino floor's canvas is there and no
// "Opening the casino…" message is left.
const PROBE = `
  window.__homeLoad = {};
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) window.__homeLoad.largestPaint = entry.startTime;
  }).observe({ type: 'largest-contentful-paint', buffered: true });
  const check = () => {
    const waiting = document.body && document.body.innerText.includes('Opening the casino');
    if (document.querySelector('canvas') && document.body && !waiting) {
      window.__homeLoad.casinoDrawn = performance.now();
      return;
    }
    requestAnimationFrame(check);
  };
  requestAnimationFrame(check);
`;

async function measureOnce(): Promise<HomeLoadRun> {
  const page = await launchChrome();
  try {
    await page.send('Network.enable');
    await page.send('Network.setCacheDisabled', { cacheDisabled: true });
    await page.send('Network.emulateNetworkConditions', networkConditions());
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: PROBE });
    await page.send('Page.navigate', { url });
    const start = Date.now();
    while (Date.now() - start < GIVE_UP_MS) {
      if (await page.evaluate<boolean>('Boolean(window.__homeLoad && window.__homeLoad.casinoDrawn)').catch(() => false)) break;
      await sleep(100);
    }
    return await page.evaluate<HomeLoadRun>(`(() => {
      const paint = performance.getEntriesByName('first-contentful-paint')[0];
      const at = (ms) => (typeof ms === 'number' ? Math.round(ms) : null);
      const seen = window.__homeLoad || {};
      return { firstPaintMs: at(paint && paint.startTime), largestPaintMs: at(seen.largestPaint), casinoDrawnMs: at(seen.casinoDrawn) };
    })()`);
  } finally {
    await page.close();
  }
}

const show = (ms: number | null) => (ms === null ? 'never' : `${ms} ms`);

async function main() {
  // eslint-disable-next-line no-console
  console.log(`Home page: ${url}\nConnection: ${BROADBAND.downloadMbps} Mbps down, ${BROADBAND.uploadMbps} Mbps up, ${BROADBAND.latencyMs} ms latency; empty cache each run.\n`);
  const results: HomeLoadRun[] = [];
  for (let i = 1; i <= runs; i++) {
    const run = await measureOnce();
    results.push(run);
    // eslint-disable-next-line no-console
    console.log(`Run ${i}: first paint ${show(run.firstPaintMs)} · largest paint ${show(run.largestPaintMs)} · casino floor drawn ${show(run.casinoDrawnMs)}`);
  }
  const result = judgeHomeLoad(results);
  // eslint-disable-next-line no-console
  console.log(`\nSlowest casino floor drawn: ${Number.isNaN(result.slowestMs) ? 'never' : `${result.slowestMs} ms`} (limit ${HOME_LOAD_LIMIT_MS} ms, ${result.count} runs)`);
  // eslint-disable-next-line no-console
  console.log(result.meets ? 'SRS-NFR-110 met.' : 'SRS-NFR-110 NOT met.');
  process.exit(result.meets ? 0 : 1);
}

main().catch((error) => {
  // eslint-disable-next-line no-console
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
