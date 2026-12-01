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

import { spawn } from 'child_process';
import { existsSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { HOME_LOAD_LIMIT_MS, BROADBAND, judgeHomeLoad, networkConditions, type HomeLoadRun } from '../lib/homePageLoad';

const url = process.argv[2] ?? 'http://localhost:3000/';
const runs = Number(process.argv[3] ?? 5);
const GIVE_UP_MS = 30_000;

function chromePath(): string {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ];
  const found = candidates.find((path) => path && existsSync(path));
  if (!found) throw new Error('Google Chrome was not found. Set CHROME_PATH to its program file.');
  return found;
}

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

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A Chrome DevTools connection: send a command, get its result. */
async function connect(port: number) {
  let pageSocket: string | undefined;
  for (let i = 0; i < 100 && !pageSocket; i++) {
    try {
      const targets = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as { type: string; webSocketDebuggerUrl: string }[];
      pageSocket = targets.find((target) => target.type === 'page')?.webSocketDebuggerUrl;
    } catch {
      // Chrome is still starting.
    }
    if (!pageSocket) await sleep(100);
  }
  if (!pageSocket) throw new Error('Chrome did not start.');
  const socket = new WebSocket(pageSocket);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  let nextId = 0;
  const pending = new Map<number, (result: { result?: unknown; error?: { message: string } }) => void>();
  socket.onmessage = (event) => {
    const message = JSON.parse(String(event.data));
    pending.get(message.id)?.(message);
    pending.delete(message.id);
  };
  const send = (method: string, params: object = {}) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, (message) => (message.error ? reject(new Error(message.error.message)) : resolve((message.result ?? {}) as Record<string, unknown>)));
      socket.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async <T>(expression: string): Promise<T> => {
    const { result } = (await send('Runtime.evaluate', { expression, returnByValue: true })) as { result: { value: T } };
    return result.value;
  };
  return { send, evaluate, close: () => socket.close() };
}

async function measureOnce(): Promise<HomeLoadRun> {
  const profile = mkdtempSync(join(tmpdir(), 'home-load-'));
  const port = 9300 + Math.floor(Math.random() * 600);
  const chrome = spawn(chromePath(), ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--window-size=1400,900', 'about:blank'], { stdio: 'ignore' });
  try {
    const page = await connect(port);
    await page.send('Page.enable');
    await page.send('Runtime.enable');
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
    const run = await page.evaluate<HomeLoadRun>(`(() => {
      const paint = performance.getEntriesByName('first-contentful-paint')[0];
      const at = (ms) => (typeof ms === 'number' ? Math.round(ms) : null);
      const seen = window.__homeLoad || {};
      return { firstPaintMs: at(paint && paint.startTime), largestPaintMs: at(seen.largestPaint), casinoDrawnMs: at(seen.casinoDrawn) };
    })()`);
    page.close();
    return run;
  } finally {
    chrome.kill();
    await sleep(300);
    rmSync(profile, { recursive: true, force: true });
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
