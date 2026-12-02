import { readFileSync } from 'fs';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LOGIN_ID_KEY, TOKEN_KEY, forgetPlayerToken, getLoginId, savePlayerLogin } from '../../lib/playerToken';
import { answerTabMessage, type TabMessage } from '../../lib/tabCopies';

// SRS-103.6: if a logged-in tab is duplicated, so that the account's login is
// in two tabs, both tabs' login ends. Duplicating a tab copies its storage;
// every logged-in page says it's here on the site's broadcast channel, and a
// page that hears its own login from another page ends it, telling that page
// to as well (lib/tabCopies.ts, components/TabCopyGuard.tsx).

/** A page on the broadcast channel, as TabCopyGuard runs it: once it ends
 * its login it has none, but it keeps answering for the one it ended. */
type Page = { loginId: string | null; pageId: string; ended: boolean; endedLoginId?: string; frozen?: boolean; deaf?: boolean };

/** The channel: a message from one page reaches every other open page that isn't frozen (or, for one message, deaf). */
function channel(pages: Page[]) {
  const post = (from: Page, message: TabMessage) => {
    for (const page of pages) {
      if (page === from || page.frozen || page.deaf) continue;
      const loginId = page.loginId ?? page.endedLoginId ?? null;
      const answer = answerTabMessage(message, { loginId, pageId: page.pageId });
      if (answer.reply) post(page, answer.reply);
      if (answer.endLogin && !page.ended && loginId) {
        page.ended = true;
        page.endedLoginId = loginId;
        page.loginId = null;
      }
    }
  };
  return { sayHere: (page: Page) => page.loginId && post(page, { type: 'here', loginId: page.loginId, pageId: page.pageId }) };
}

describe('Finding a duplicated tab (SRS-103.6)', () => {
  it('ends the login in both the copy and the original as the copy loads', () => {
    const original: Page = { loginId: 'login-1', pageId: 'page-a', ended: false };
    const copy: Page = { loginId: 'login-1', pageId: 'page-b', ended: false }; // its storage copied from the original
    const pages = [original, copy];
    channel(pages).sayHere(copy);
    expect([original.ended, copy.ended]).toEqual([true, true]);
  });

  it('never takes a reload for a copy: the page before it has gone', () => {
    const before: Page = { loginId: 'login-1', pageId: 'page-a', ended: false };
    const pages = [before];
    pages.splice(0, 1); // unloaded
    const reloaded: Page = { loginId: 'login-1', pageId: 'page-a2', ended: false };
    pages.push(reloaded);
    channel(pages).sayHere(reloaded);
    expect(reloaded.ended).toBe(false);
  });

  it('leaves other logins and guests alone', () => {
    const mine: Page = { loginId: 'login-1', pageId: 'page-a', ended: false };
    const someoneElse: Page = { loginId: 'login-2', pageId: 'page-b', ended: false };
    const guest: Page = { loginId: null, pageId: 'page-c', ended: false };
    const pages = [mine, someoneElse, guest];
    channel(pages).sayHere(someoneElse);
    channel(pages).sayHere(mine);
    expect(pages.map((page) => page.ended)).toEqual([false, false, false]);
  });

  it('finds the copy once a frozen original is brought back into view', () => {
    const original: Page = { loginId: 'login-1', pageId: 'page-a', ended: false, frozen: true };
    const copy: Page = { loginId: 'login-1', pageId: 'page-b', ended: false };
    const pages = [original, copy];
    channel(pages).sayHere(copy); // the frozen original hears nothing
    expect([original.ended, copy.ended]).toEqual([false, false]);
    original.frozen = false;
    channel(pages).sayHere(original); // it says it's here on becoming visible
    expect([original.ended, copy.ended]).toEqual([true, true]);
  });

  it('still tells a copy whose first word crossed the answer, once it speaks again', () => {
    const original: Page = { loginId: 'login-1', pageId: 'page-a', ended: false };
    const copy: Page = { loginId: 'login-1', pageId: 'page-b', ended: false };
    const pages = [original, copy];
    copy.deaf = true; // the original's answer to its first word is missed
    channel(pages).sayHere(copy);
    copy.deaf = false;
    expect([original.ended, copy.ended]).toEqual([true, false]);
    channel(pages).sayHere(copy); // its second word: the original, logged out, still answers
    expect([original.ended, copy.ended]).toEqual([true, true]);
  });

  it('answers only a message about its own login from another page', () => {
    const mine = { loginId: 'login-1', pageId: 'page-a' };
    expect(answerTabMessage({ type: 'here', loginId: 'login-1', pageId: 'page-b' }, mine)).toEqual({ endLogin: true, reply: { type: 'copy', loginId: 'login-1' } });
    expect(answerTabMessage({ type: 'copy', loginId: 'login-1' }, mine)).toEqual({ endLogin: true });
    expect(answerTabMessage({ type: 'here', loginId: 'login-1', pageId: 'page-a' }, mine)).toEqual({ endLogin: false });
    expect(answerTabMessage({ type: 'copy', loginId: 'login-2' }, mine)).toEqual({ endLogin: false });
    expect(answerTabMessage('nonsense', mine)).toEqual({ endLogin: false });
    expect(answerTabMessage({ type: 'copy', loginId: 'login-1' }, { loginId: null, pageId: 'page-a' })).toEqual({ endLogin: false });
  });
});

describe('Login names (SRS-103.6)', () => {
  const globals = globalThis as { sessionStorage?: unknown };
  let items: Map<string, string>;
  beforeEach(() => {
    items = new Map();
    globals.sessionStorage = {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
      removeItem: (key: string) => void items.delete(key),
    };
  });
  afterEach(() => {
    delete globals.sessionStorage;
  });

  it('gives each login a new name, which goes with it', () => {
    savePlayerLogin('token-1', null);
    const first = getLoginId();
    expect(first).toBeTruthy();
    savePlayerLogin('token-2', null);
    expect(getLoginId()).not.toBe(first);
    forgetPlayerToken();
    expect([items.get(TOKEN_KEY), items.get(LOGIN_ID_KEY), getLoginId()]).toEqual([undefined, undefined, null]);
  });

  it('names a login from before there were names, once', () => {
    items.set(TOKEN_KEY, 'older-token');
    const id = getLoginId();
    expect(id).toBeTruthy();
    expect(getLoginId()).toBe(id);
  });
});

describe('The guard on every page (SRS-103.6)', () => {
  const guard = readFileSync(join(__dirname, '../../components/TabCopyGuard.tsx'), 'utf8');

  it('says it\'s here as it loads and when it\'s brought back into view', () => {
    expect(readFileSync(join(__dirname, '../../app/layout.tsx'), 'utf8')).toContain('<TabCopyGuard />');
    expect(guard).toMatch(/sayHere\(\);\s*const onVisible = \(\) => \{\s*if \(document\.visibilityState === 'visible'\) sayHere\(\);/);
    // And after ending its login it keeps answering for it.
    expect(guard).toContain('const loginId = getLoginId() ?? endedLoginId;');
  });

  it('ends the login on the server, so the token stops working in both tabs, and forgets it here', () => {
    expect(guard).toMatch(/const token = getPlayerToken\(\);\s*forgetPlayerToken\(\);\s*if \(token\) \{\s*fetch\('\/api\/auth\/logout', \{ method: 'POST', headers: \{ Authorization: `Bearer \$\{token\}` \}, keepalive: true \}\)/);
  });
});
