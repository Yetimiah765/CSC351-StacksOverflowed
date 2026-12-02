// A fresh headless Google Chrome driven over the DevTools protocol, for the
// scripts that check the running website in a real browser
// (scripts/homePageLoad.ts, scripts/accessibilityCheck.ts, scripts/mainFlows.ts,
// which also runs Edge and an older Chrome through `binary`). Each launch gets
// its own empty profile, so nothing is cached or remembered between runs.
// Uses Node's built-in WebSocket (Node 22+, as package.json requires). Set
// CHROME_PATH if Chrome isn't in the usual place.

import { spawn } from 'child_process';
import { existsSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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

export interface Chrome {
  /** Sends a DevTools command and resolves with its result. */
  send: (method: string, params?: object) => Promise<Record<string, unknown>>;
  /** Evaluates an expression in the page (awaiting a promise) and returns its value. */
  evaluate: <T>(expression: string) => Promise<T>;
  /** Navigates and waits for the page's load event. */
  goto: (url: string) => Promise<void>;
  /** The browser's name and version, e.g. "Chrome/157.0.8103.81". */
  version: () => Promise<string>;
  close: () => Promise<void>;
}

/**
 * Starts Chrome with an empty profile, `webgl` off to see what a browser
 * without it gets. `binary` runs another Chromium browser over the same
 * protocol (Edge, an older Chrome), with `extraArgs` added to its start.
 */
export async function launchChrome({ webgl = true, binary, extraArgs = [] }: { webgl?: boolean; binary?: string; extraArgs?: string[] } = {}): Promise<Chrome> {
  const profile = mkdtempSync(join(tmpdir(), 'site-check-'));
  const port = 9300 + Math.floor(Math.random() * 600);
  const args = ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--window-size=1400,900', ...extraArgs, 'about:blank'];
  if (!webgl) args.unshift('--disable-webgl', '--disable-3d-apis');
  const process_ = spawn(binary ?? chromePath(), args, { stdio: 'ignore' });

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
  if (!pageSocket) {
    process_.kill();
    throw new Error('Chrome did not start.');
  }
  const socket = new WebSocket(pageSocket);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  let nextId = 0;
  const pending = new Map<number, (message: { result?: unknown; error?: { message: string } }) => void>();
  const loads: (() => void)[] = [];
  socket.onmessage = (event) => {
    const message = JSON.parse(String(event.data));
    if (message.method === 'Page.loadEventFired') loads.splice(0).forEach((done) => done());
    pending.get(message.id)?.(message);
    pending.delete(message.id);
  };
  const send = (method: string, params: object = {}) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, (message) => (message.error ? reject(new Error(message.error.message)) : resolve((message.result ?? {}) as Record<string, unknown>)));
      socket.send(JSON.stringify({ id, method, params }));
    });
  await send('Page.enable');
  await send('Runtime.enable');

  return {
    send,
    async evaluate<T>(expression: string): Promise<T> {
      const { result, exceptionDetails } = (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })) as {
        result: { value: T };
        exceptionDetails?: { exception?: { description?: string } };
      };
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? 'The page threw an error.');
      return result.value;
    },
    async version() {
      return ((await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()) as { Browser: string }).Browser;
    },
    async goto(url: string) {
      const loaded = new Promise<void>((resolve) => loads.push(resolve));
      await send('Page.navigate', { url });
      await Promise.race([loaded, sleep(30_000)]);
    },
    async close() {
      socket.close();
      process_.kill();
      await sleep(300);
      rmSync(profile, { recursive: true, force: true });
    },
  };
}
