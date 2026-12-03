import { readFileSync } from 'fs';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TOKEN_KEY, endOldSharedLogin, getPlayerToken } from '../../lib/playerToken';
import { tabClosed } from '../../lib/auth';
import { CLOSE_GRACE_MS, SESSION_EXPIRES_KEY } from '../../lib/session';

// SRS-105.3: reopening the website after the tab was closed doesn't bring
// the login back. Three ways it could come back, and what stops each:
// - a new tab: the login lived in the closed tab's own storage (SRS-103.4),
//   so the new one starts as a guest;
// - the browser restoring the closed tab, storage and all: the server ended
//   that login CLOSE_GRACE_MS after the tab said it was closing (SRS-105.2),
//   so its first check-in is refused and it goes to the login form;
// - a login an older version of the site kept in localStorage, which every
//   tab shared and which outlived the browser: ended and forgotten on load
//   (endOldSharedLogin(), from LoginHeartbeat).

class Storage {
  items = new Map<string, string>();
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.items.set(key, value);
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
}
const globals = globalThis as { sessionStorage?: unknown; localStorage?: unknown; fetch: typeof fetch };
const realFetch = globals.fetch;
let local: Storage;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  local = new Storage();
  globals.localStorage = local;
  globals.sessionStorage = new Storage();
  fetchMock = vi.fn(() => Promise.resolve(new Response('{}')));
  globals.fetch = fetchMock as unknown as typeof fetch;
});
afterEach(() => {
  delete globals.localStorage;
  delete globals.sessionStorage;
  globals.fetch = realFetch;
});

describe('Reopening the site asks for a login (SRS-105.3)', () => {
  it('starts a new tab as a guest: the closed tab\'s login went with it', () => {
    expect(getPlayerToken()).toBeNull();
  });

  it('refuses a restored tab\'s login once its closing has gone through', () => {
    const session = { created_at: new Date(Date.now() - 10 * 60_000).toISOString(), last_seen_at: new Date(Date.now() - 60_000).toISOString() };
    const closedAt = (ms: number) => ({ ...session, closing_at: new Date(Date.now() - ms).toISOString() });
    // Reopened at once (a reload): still live. Reopened after the grace: ended.
    expect(tabClosed(closedAt(2_000))).toBe(false);
    expect(tabClosed(closedAt(CLOSE_GRACE_MS + 1_000))).toBe(true);
    // And the tab, refused, forgets it and goes to the login form saying why.
    const tab = readFileSync(join(__dirname, '../../components/LoginHeartbeat.tsx'), 'utf8');
    expect(tab).toMatch(/beat\(\);\s*const timer = window\.setInterval\(beat, HEARTBEAT_MS\);/);
    expect(tab).toContain("reason === 'closed' ? LOGIN_CLOSED_KEY");
  });

  it('ends and forgets a login an older version of the site left in localStorage', async () => {
    local.setItem(TOKEN_KEY, 'old-shared-token');
    local.setItem(SESSION_EXPIRES_KEY, '2026-12-01T23:00:00.000Z');
    await endOldSharedLogin();
    expect(local.items.size).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/auth/logout');
    expect(init).toMatchObject({ method: 'POST', headers: { Authorization: 'Bearer old-shared-token' }, keepalive: true });
    // It's never picked up as this tab's login.
    expect(getPlayerToken()).toBeNull();
  });

  it('does nothing when there is no old login, or storage is blocked', async () => {
    await endOldSharedLogin();
    expect(fetchMock).not.toHaveBeenCalled();
    globals.localStorage = {
      getItem() {
        throw new Error('blocked');
      },
    };
    await expect(endOldSharedLogin()).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('still forgets the old login if logging it out fails', async () => {
    local.setItem(TOKEN_KEY, 'old-shared-token');
    fetchMock.mockImplementationOnce(() => Promise.reject(new Error('offline')));
    await expect(endOldSharedLogin()).resolves.toBeUndefined();
    expect(local.items.size).toBe(0);
  });

  it('does it on every page as it loads', () => {
    const tab = readFileSync(join(__dirname, '../../components/LoginHeartbeat.tsx'), 'utf8');
    expect(tab).toMatch(/useEffect\(\(\) => \{\s*let leaving = false;[\s\S]*?endOldSharedLogin\(\);/);
    expect(readFileSync(join(__dirname, '../../app/layout.tsx'), 'utf8')).toContain('<LoginHeartbeat />');
  });
});
