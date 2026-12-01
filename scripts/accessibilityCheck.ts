// SRS-NFR-109 (npm run test:a11y [url]): checks every page of the running
// website with axe-core against the WCAG 2.1 Level A and AA rules, and exits 1
// if any page has a critical or serious violation (lib/accessibility.ts).
//
// Pages that send guests away are checked as a logged-in player: the script
// signs up a throwaway account (named a11y plus digits), logs in with it, and
// deletes it again at the end through DELETE /api/profile, so nothing is left
// behind. That makes a real account on whichever database the site uses, so
// tell the team before running it against the shared one.
//
// Check a production build: the deployed site, or `npm run build && npm start`.
// Needs Google Chrome (scripts/chrome.ts).

import { readFileSync } from 'fs';
import { randomInt } from 'crypto';
import { CHECKED_PAGES, WCAG_21_AA_TAGS, judgeAccessibility, pathFor, type PageResult, type Violation } from '../lib/accessibility';
import { launchChrome, sleep } from './chrome';

const base = (process.argv[2] ?? 'http://localhost:3000').replace(/\/$/, '');
const AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
// Pages fetch their data after they load; this long lets them finish.
const SETTLE_MS = 5_000;

async function api(path: string, method: string, body: object, token?: string) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json().catch(() => null)) as Record<string, unknown> | null };
}

async function main() {
  const username = `a11y${randomInt(100000, 1000000)}`;
  const password = `Check${randomInt(100000, 1000000)}x`;
  const signUp = await api('/api/auth/register', 'POST', { firstName: 'Access', lastName: 'Check', birthday: '1990-01-15', username, password, confirmPassword: password });
  if (signUp.status !== 201) throw new Error(`Could not sign up the throwaway account (${signUp.status}).`);
  const login = await api('/api/auth/login', 'POST', { username, password });
  const token = login.data?.token as string;
  const expiresAt = login.data?.expiresAt as string;
  const playerId = (login.data?.player as { playerId: number }).playerId;

  const results: PageResult[] = [];
  try {
    for (const page of CHECKED_PAGES) {
      const chrome = await launchChrome({ webgl: page.webgl ?? true });
      try {
        if (page.as === 'player') {
          await chrome.goto(`${base}/api/poker/status`);
          await chrome.evaluate(`localStorage.setItem('player_token', ${JSON.stringify(token)}); localStorage.setItem('player_token_expires_at', ${JSON.stringify(expiresAt)}); true`);
        }
        const path = pathFor(page.route, { playerId, tableId: 'low-1' });
        await chrome.goto(base + path);
        await sleep(SETTLE_MS);
        await chrome.evaluate(`${AXE}; true`);
        const violations = await chrome.evaluate<Violation[]>(`axe.run(document, { runOnly: { type: 'tag', values: ${JSON.stringify(WCAG_21_AA_TAGS)} } })
          .then((r) => r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.length })))`);
        results.push({ page, violations });
        const listed = violations.map((v) => `${v.id} (${v.impact}, ${v.nodes})`).join(', ');
        // eslint-disable-next-line no-console
        console.log(`${path.padEnd(18)} ${page.as.padEnd(6)} ${violations.length === 0 ? 'no violations' : listed}`);
      } finally {
        await chrome.close();
      }
    }
  } finally {
    const removed = await api('/api/profile', 'DELETE', { password }, token);
    // eslint-disable-next-line no-console
    console.log(`\nThrowaway account ${username}: ${removed.status === 200 ? 'deleted' : `NOT deleted (${removed.status}), delete it by hand`}.`);
  }

  const result = judgeAccessibility(results);
  // eslint-disable-next-line no-console
  console.log(`${result.pages} pages checked against WCAG 2.1 A and AA; critical or serious violations: ${result.blocking.length}`);
  for (const v of result.blocking) {
    // eslint-disable-next-line no-console
    console.log(`  ${v.route} (${v.as}): ${v.id}, ${v.impact}: ${v.help} (${v.nodes} elements)`);
  }
  // eslint-disable-next-line no-console
  console.log(result.meets ? 'SRS-NFR-109 automated check passed.' : 'SRS-NFR-109 automated check FAILED.');
  process.exit(result.meets ? 0 : 1);
}

main().catch((error) => {
  // eslint-disable-next-line no-console
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
