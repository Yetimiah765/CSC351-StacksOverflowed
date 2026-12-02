// SRS-NFR-105: walks the website's main flows (lib/mainFlows.ts) in one
// browser, through the pages themselves (their buttons, fields and keys), as
// a new player: signing up, logging in, the casino floor, every game, the
// shop, profiles, logging out. The account it signs up is deleted at the end.
//
//   npm run test:browsers -- <browser> [site]
//     browser: chrome | chrome-previous | edge | safari     site: default http://localhost:3000
//
// - chrome, edge: headless over the DevTools protocol (scripts/chrome.ts),
//   with software WebGL so the 3D floor draws. EDGE_PATH if Edge isn't in
//   /Applications.
// - chrome-previous: the major version before the current one, as Google's
//   Chrome for Testing: `npx @puppeteer/browsers install chrome@<version>`,
//   then CHROME_PREVIOUS_PATH=<its program file>.
// - safari: a real Safari window, over WebDriver. Once: Safari > Settings >
//   Advanced > "Show features for web developers", Develop > "Allow Remote
//   Automation", and `safaridriver --enable` in Terminal.
//
// Needs .env / .env.local (the service-role key) to find another player's
// public profile to open. Plays for real on the site it's pointed at: a poker
// seat for a few seconds, small bets, the Daily Login Box and one blind box,
// all on the throwaway account. Screenshots of each step go to a folder it
// prints. Exits 1 if any flow fails.

import { randomInt } from 'crypto';
import { spawn } from 'child_process';
import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { config } from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import { BROWSERS, MAIN_FLOWS, judgeMainFlows, type BrowserName, type FlowResult } from '../lib/mainFlows';
import { launchChrome, sleep } from './chrome';

config({ path: '.env', quiet: true });
config({ path: '.env.local', quiet: true });

const browser = (process.argv[2] ?? 'chrome') as BrowserName;
const site = (process.argv[3] ?? 'http://localhost:3000').replace(/\/$/, '');
if (!(browser in BROWSERS)) {
  console.error(`Unknown browser "${browser}". Use one of: ${Object.keys(BROWSERS).join(', ')}.`);
  process.exit(2);
}
const username = `flows${randomInt(10000, 100000)}`;
const password = `Check${randomInt(10000, 100000)}x`;
const shots = mkdtempSync(join(tmpdir(), `main-flows-${browser}-`));
const C = { g: '\x1b[32m', r: '\x1b[31m', b: '\x1b[1m', d: '\x1b[2m', x: '\x1b[0m' };

async function api(path: string, method: string, body?: object, token?: string) {
  const res = await fetch(site + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: (await res.json().catch(() => null)) as Record<string, unknown> | null };
}

/** One browser, however it's driven: run(body) runs an async function body in the page and returns its value. */
interface Driver {
  version: string;
  goto(url: string): Promise<void>;
  run<T>(body: string): Promise<T>;
  shot(file: string): Promise<void>;
  close(): Promise<void>;
}

async function chromium(binary?: string): Promise<Driver> {
  const chrome = await launchChrome({ binary, extraArgs: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  await chrome.send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  return {
    version: await chrome.version(),
    goto: (url) => chrome.goto(url),
    run: (body) => chrome.evaluate(`(async () => { ${body} })()`),
    async shot(file) {
      const { data } = (await chrome.send('Page.captureScreenshot', { format: 'png' })) as { data: string };
      writeFileSync(file, Buffer.from(data, 'base64'));
    },
    close: () => chrome.close(),
  };
}

async function safari(): Promise<Driver> {
  const port = 4444 + randomInt(0, 400);
  const driver = spawn('safaridriver', ['-p', String(port)], { stdio: 'ignore' });
  await sleep(1500);
  const wd = async (method: string, path: string, body?: object) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const { value } = (await res.json()) as { value: { error?: string; message?: string } & Record<string, unknown> };
    if (value && value.error) throw new Error(`${value.error}: ${value.message}`);
    return value as never;
  };
  const session = (await wd('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } })) as { sessionId: string; capabilities: { browserVersion: string } };
  const at = `/session/${session.sessionId}`;
  await wd('POST', `${at}/timeouts`, { script: 90_000, pageLoad: 60_000 });
  await wd('POST', `${at}/window/rect`, { width: 1400, height: 900, x: 40, y: 40 });
  return {
    version: `Safari/${session.capabilities.browserVersion}`,
    async goto(url) {
      await wd('POST', `${at}/url`, { url });
    },
    async run<T>(body: string) {
      const script = `const done = arguments[arguments.length - 1]; (async () => { ${body} })().then((value) => done({ ok: value === undefined ? null : value }), (e) => done({ err: String((e && e.message) || e) }));`;
      const value = (await wd('POST', `${at}/execute/async`, { script, args: [] })) as { ok?: T; err?: string } | null;
      if (value?.err) throw new Error(value.err);
      return value?.ok as T;
    },
    async shot(file) {
      writeFileSync(file, Buffer.from((await wd('GET', `${at}/screenshot`)) as string, 'base64'));
    },
    async close() {
      try {
        await wd('DELETE', at);
      } catch {
        // Already gone.
      }
      driver.kill();
    },
  };
}

// Helpers every step's body can use, in the page. Buttons are found by their
// own text (not as CSS capitalizes it) or label; keys are pressed where a real
// key press lands (the focused element, or the page), never on window.
const HELPERS = `
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const visible = (el) => !!el && !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  const until = async (test, ms = 30000, step = 250) => { for (let t = 0; t < ms; t += step) { const v = await test(); if (v) return v; await sleep(step); } throw new Error('timed out waiting'); };
  const byText = (sel, re) => { const r = new RegExp(re.source, re.flags.includes('i') ? re.flags : re.flags + 'i'); return [...document.querySelectorAll(sel)].find((el) => visible(el) && r.test(el.textContent.replace(/\\s+/g, ' ').trim())); };
  const byLabel = (re) => [...document.querySelectorAll('[aria-label]')].find((el) => visible(el) && re.test(el.getAttribute('aria-label')));
  const setValue = (el, value) => { const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
  const field = (label) => { const l = [...document.querySelectorAll('label')].find((x) => visible(x) && x.textContent.trim().startsWith(label)); return l && (l.querySelector('input, textarea') || (l.htmlFor && document.getElementById(l.htmlFor))); };
  const coins = () => Number(((document.querySelector('nav, header')?.innerText.match(/[\\d,]+/) || ['0'])[0]).replace(/,/g, ''));
  const key = (type, k, code) => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent(type, { key: k, code, bubbles: true }));
`;

/** Each flow: where it starts (if it goes somewhere new) and what it does there, returning what it saw. */
function steps(otherPlayer: number): Record<string, { path?: string; body: string }> {
  const U = JSON.stringify(username);
  const P = JSON.stringify(password);
  return {
    // The plain page hands over to the lobby's check-in tablet where WebGL draws (SRS-103.16).
    'sign-up': {
      path: '/register',
      body: `
        await until(async () => { if (!field('First name')) { key('keydown', 'x', 'KeyX'); key('keyup', 'x', 'KeyX'); return false; } return true; }, 90000, 500);
        await sleep(500);
        setValue(field('First name'), 'Flow'); setValue(field('Last name'), 'Check'); setValue(field('Birthday'), '1990-01-15');
        setValue(field('Username'), ${U}); setValue(field('Password'), ${P}); setValue(field('Confirm password'), ${P});
        await sleep(300);
        byText('button', /^Register$/).click();
        await until(() => byText('h1', /Welcome back/), 30000);
        return 'account made; the login form opened with ' + field('Username').value + ' filled in';`,
    },
    'log-in': {
      body: `
        setValue(field('Password'), ${P});
        await sleep(300);
        byText('button[type=submit]', /^Log in$/).click();
        await until(() => sessionStorage.getItem('player_token'), 30000);
        await sleep(4000);
        return 'logged in; the nav shows ' + coins().toLocaleString('en-US') + ' coins';`,
    },
    floor: {
      path: '/',
      body: `
        const canvas = await until(() => document.querySelector('canvas'), 60000);
        await until(() => !/Opening the casino/.test(document.body.innerText), 60000);
        await sleep(3000);
        for (let i = 0; i < 6; i++) { key('keydown', 'x', 'KeyX'); key('keyup', 'x', 'KeyX'); await sleep(300); }
        await sleep(1500);
        const before = sessionStorage.getItem('casino-floor-spot');
        key('keydown', 'w', 'KeyW'); await sleep(1800); key('keyup', 'w', 'KeyW');
        await sleep(1500);
        const after = sessionStorage.getItem('casino-floor-spot');
        if (!after || after === before) throw new Error('the player did not move');
        return '3D view drawn (' + canvas.width + 'x' + canvas.height + '); W walked the player';`,
    },
    poker: {
      path: '/poker',
      body: `
        (await until(() => [...document.querySelectorAll('a[href^="/poker/"]')].find(visible), 30000)).click();
        (await until(() => byLabel(/^Pick seat \\d$/), 30000)).click();
        const join = await until(() => byText('button', /^Sit in seat \\d+ with/), 20000);
        await sleep(1500);
        join.click();
        await until(() => byText('button', /^Leave/), 30000);
        await sleep(2500);
        const where = location.pathname;
        byText('button', /^Leave/).click();
        await until(() => location.pathname === '/poker', 30000);
        return 'sat down at ' + where + ' with the minimum buy-in, then left for the lobby';`,
    },
    blackjack: {
      path: '/blackjack',
      body: `
        await until(() => coins() > 0, 30000);
        const before = coins();
        // Once the balance has loaded, a chip adds to the bet.
        await until(async () => { byLabel(/^Add 10 coins$/)?.click(); await sleep(700); return /YOUR BET\\s*[1-9]\\d*\\s*coins/i.test(document.body.innerText); }, 30000, 100);
        byText('button', /^Deal$/).click();
        await until(() => byText('button', /^New hand$/) || byText('button', /^Stand/), 30000);
        if (!byText('button', /^New hand$/)) { await sleep(800); byText('button', /^Stand/).click(); }
        await until(() => byText('button', /^New hand$/), 30000);
        await sleep(2500);
        return 'round played to its result; balance ' + before + ' → ' + coins();`,
    },
    roulette: {
      path: '/roulette',
      body: `
        await until(() => coins() > 0, 30000);
        const before = coins();
        (await until(() => byLabel(/^Red/), 30000)).click();
        await sleep(500);
        byText('button', /^Spin/).click();
        await until(() => /RECENT NUMBERS/i.test(document.body.innerText), 30000);
        await sleep(2500);
        return 'spun: ' + (document.body.innerText.match(/(Won|Lost|Got back)[^\\n]*/)?.[0] ?? 'result shown') + '; balance ' + before + ' → ' + coins();`,
    },
    slots: {
      path: '/slots',
      body: `
        await until(() => coins() > 0, 30000);
        const before = coins();
        (await until(() => byText('button', /^5$/), 30000)).click();
        await sleep(500);
        const spin = byText('button', /^SPIN$/);
        spin.click();
        await sleep(500);
        await until(() => !spin.disabled && byText('button', /^SPIN$/), 30000);
        await sleep(2500);
        return 'spun the reels to a stop with a 5-coin bet; balance ' + before + ' → ' + coins();`,
    },
    sports: {
      path: '/sports',
      body: `
        const pick = await until(() => byLabel(/ at \\d+\\.\\d+$/), 30000);
        const what = pick.getAttribute('aria-label');
        pick.click();
        await sleep(800);
        const slip = byLabel(/^Bet slip$/) || document;
        const stake = await until(() => [...slip.querySelectorAll('input')].find((i) => visible(i) && i.type !== 'checkbox' && i.type !== 'range'), 10000);
        setValue(stake, '50');
        await sleep(500);
        const before = coins();
        byText('button', /^Place bet$/).click();
        (await until(() => byText('button', /^Confirm bet$/), 10000)).click();
        await until(() => stake.value === '' || !document.contains(stake), 20000);
        await sleep(2500);
        if (coins() !== before - 50) throw new Error('balance ' + before + ' → ' + coins() + ', not 50 less');
        return 'bet 50 on ' + what + ', confirmed; balance ' + before + ' → ' + coins();`,
    },
    'daily-box': {
      path: '/shop',
      body: `
        (await until(() => byText('button', /^Spin$/), 30000)).click();
        (await until(() => byLabel(/^Pull the lever$/), 20000)).click();
        const result = await until(() => [...document.querySelectorAll('[role=group][aria-label]')].find((g) => /coins/.test(g.getAttribute('aria-label'))), 20000);
        await sleep(800);
        const said = result.getAttribute('aria-label');
        byText('button', /^Close$/)?.click();
        return said;`,
    },
    'blind-box': {
      body: `
        await sleep(1500);
        (await until(() => [...document.querySelectorAll('main button')].find((x) => visible(x) && /^Buy for [\\d,]+ coins$/.test(x.textContent.trim()) && x.getAttribute('aria-disabled') !== 'true' && !x.disabled), 20000)).click();
        const dialog = await until(() => document.querySelector('[role=dialog]'), 10000);
        [...dialog.querySelectorAll('button')].find((x) => /^Buy for/.test(x.textContent.trim())).click();
        const result = await until(() => [...document.querySelectorAll('[role=group][aria-label]')].find((g) => /Added to your collection|refunded/.test(g.getAttribute('aria-label'))), 30000);
        await sleep(800);
        const said = result.getAttribute('aria-label');
        byText('button', /^Close$/)?.click();
        return said;`,
    },
    profile: {
      path: '/profile',
      body: `
        (await until(() => byLabel(/^Edit bio$/), 30000)).click();
        const box = await until(() => document.querySelector('[role=dialog] textarea'), 10000);
        setValue(box, 'Testing every browser.');
        await sleep(300);
        byText('[role=dialog] button', /^Save$/).click();
        await until(() => !document.querySelector('[role=dialog]') && /Testing every browser\\./.test(document.body.innerText), 15000);
        return 'bio saved and shown';`,
    },
    'own-public': {
      body: `
        byText('a', /^View your public profile$/).click();
        await until(() => byText('h1', new RegExp('^' + ${U} + '$')), 20000);
        return 'opened ' + location.pathname;`,
    },
    'other-public': {
      path: `/players/${otherPlayer}`,
      body: `
        const h1 = await until(() => [...document.querySelectorAll('h1')].find((h) => visible(h) && h.innerText.trim() && !/Player not found/.test(h.innerText)), 20000);
        return 'opened ' + location.pathname + ' (' + h1.innerText.trim() + ')';`,
    },
    'log-out': {
      path: '/profile',
      body: `
        (await until(() => byText('button', /^Log out$/), 30000)).click();
        await until(() => !sessionStorage.getItem('player_token') && location.pathname === '/', 20000);
        await sleep(2000);
        return 'logged out and back on the home page';`,
    },
  };
}

async function main() {
  const db = createClient(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '', process.env.SUPABASE_SERVICE_ROLE_KEY || '', { auth: { persistSession: false } });
  const { data: someone } = await db.from('players').select('player_id').order('player_id').limit(1);
  const otherPlayer = someone?.[0]?.player_id;
  if (!otherPlayer) throw new Error('No other player to open a public profile of (check .env).');

  const driver =
    browser === 'safari'
      ? await safari()
      : await chromium(
          browser === 'edge'
            ? process.env.EDGE_PATH ?? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
            : browser === 'chrome-previous'
              ? process.env.CHROME_PREVIOUS_PATH ?? (() => { throw new Error('Set CHROME_PREVIOUS_PATH (see the top of scripts/mainFlows.ts).'); })()
              : undefined
        );
  const results: FlowResult[] = [];
  try {
    console.log(`${C.b}SRS-NFR-105 main flows · ${driver.version} · ${site.replace(/^https?:\/\//, '')} · throwaway account ${username}${C.x}`);
    console.log(`${C.d}${new Date().toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short' })} Eastern · each step done through the page: its buttons, fields and keys${C.x}\n`);
    const plan = steps(otherPlayer);
    for (const [index, flow] of MAIN_FLOWS.entries()) {
      const { path, body } = plan[flow.id];
      try {
        if (path) await driver.goto(site + path);
        const detail = await driver.run<string>(HELPERS + body);
        results.push({ id: flow.id, ok: true, detail });
        console.log(`  ${C.g}✓${C.x} ${flow.name.padEnd(46)} ${C.d}${detail ?? ''}${C.x}`);
      } catch (error) {
        const detail = String((error as Error).message ?? error).split('\n')[0];
        results.push({ id: flow.id, ok: false, detail });
        console.log(`  ${C.r}✗ ${flow.name.padEnd(46)} ${detail}${C.x}`);
      }
      try {
        await driver.shot(join(shots, `${String(index + 1).padStart(2, '0')}-${flow.id}.png`));
      } catch {
        // No screenshot for this step.
      }
    }
  } finally {
    await driver.close();
    // Delete the throwaway account, leaving a poker seat first if a step stopped while seated (SRS-106.10).
    const login = await api('/api/auth/login', 'POST', { username, password });
    const token = login.data?.token as string | undefined;
    if (token) {
      let deleted = await api('/api/profile', 'DELETE', { password }, token);
      if (deleted.status === 409) {
        for (const tableId of ['low-1', 'low-2', 'mid-1', 'mid-2', 'high-1', 'high-2']) {
          await api('/api/poker/action', 'POST', { tableId, requestId: `cleanup-${tableId}-${Date.now()}`, action: 'leave' }, token);
        }
        await sleep(5000);
        deleted = await api('/api/profile', 'DELETE', { password }, token);
      }
      console.log(`\n${C.d}throwaway account ${username} deleted: ${deleted.status === 200 ? 'yes' : `no (${deleted.status})`}${C.x}`);
    }
  }
  const verdict = judgeMainFlows(results);
  console.log(`${C.b}${verdict.passed ? C.g : C.r}${results.filter((r) => r.ok).length} of ${MAIN_FLOWS.length} main flows passed${C.x}`);
  console.log(`${C.d}screenshots: ${shots}${C.x}`);
  if (!verdict.passed) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
