import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { TOKEN_KEY, forgetPlayerToken, getLoginEnd, getPlayerToken, savePlayerLogin, setLoginEnd } from '../../lib/playerToken';
import { SESSION_EXPIRES_KEY } from '../../lib/session';

// SRS-103.4: only one browser tab or window can use an account at a time. A
// login lives in the sessionStorage of the tab it was made in, which no
// other tab can read: a second tab starts as a guest, and logging in there
// replaces the first tab's session on the server (SRS-103.5). Before, the
// token was in localStorage, which every tab shared.

/** A tab's storage: what sessionStorage or localStorage is to that tab. */
class TabStorage {
  private items = new Map<string, string>();
  getItem(key: string) {
    return this.items.has(key) ? (this.items.get(key) as string) : null;
  }
  setItem(key: string, value: string) {
    this.items.set(key, String(value));
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
  get size() {
    return this.items.size;
  }
}

const globals = globalThis as { sessionStorage?: unknown; localStorage?: unknown };
/** Makes `tab` the tab the code is running in. All tabs share one localStorage. */
const sharedLocal = new TabStorage();
function inTab(tab: TabStorage) {
  globals.sessionStorage = tab;
  globals.localStorage = sharedLocal;
}

afterEach(() => {
  delete globals.sessionStorage;
  delete globals.localStorage;
});

describe('One tab at a time (SRS-103.4)', () => {
  it('keeps a login in the tab it was made in, and nowhere the other tabs can read', () => {
    const first = new TabStorage();
    inTab(first);
    savePlayerLogin('token-of-the-first-tab', '2026-12-01T23:00:00.000Z');
    expect(first.getItem(TOKEN_KEY)).toBe('token-of-the-first-tab');
    expect(first.getItem(SESSION_EXPIRES_KEY)).toBe('2026-12-01T23:00:00.000Z');
    expect(sharedLocal.size).toBe(0);

    // A second tab, or window, opened on the site: a guest, who can't use the account.
    inTab(new TabStorage());
    expect(getPlayerToken()).toBeNull();
    expect(getLoginEnd()).toBeNull();

    // Back in the first, still logged in.
    inTab(first);
    expect(getPlayerToken()).toBe('token-of-the-first-tab');
  });

  it('gives a second tab a login of its own only by logging in there, which ends the first one on the server (SRS-103.5)', () => {
    const first = new TabStorage();
    const second = new TabStorage();
    inTab(first);
    savePlayerLogin('first-token', null);
    inTab(second);
    savePlayerLogin('second-token', null);
    // Each tab holds only its own token; the server keeps one session per
    // account (player_sessions.player_id is UNIQUE), so the first one is refused.
    expect(getPlayerToken()).toBe('second-token');
    inTab(first);
    expect(getPlayerToken()).toBe('first-token');
    expect(readFileSync(join(__dirname, '../../supabase/schema.sql'), 'utf8')).toMatch(/CREATE TABLE player_sessions \([\s\S]*?player_id[^,]*UNIQUE/);
  });

  it('forgets the login, and its end, in this tab only', () => {
    const first = new TabStorage();
    const second = new TabStorage();
    inTab(second);
    savePlayerLogin('other-account', null);
    inTab(first);
    savePlayerLogin('token', '2026-12-01T23:00:00.000Z');
    setLoginEnd('2026-12-02T02:00:00.000Z');
    expect(getLoginEnd()).toBe('2026-12-02T02:00:00.000Z');
    forgetPlayerToken();
    expect([getPlayerToken(), getLoginEnd()]).toEqual([null, null]);
    inTab(second);
    expect(getPlayerToken()).toBe('other-account');
  });

  it('counts a tab whose storage is blocked as a guest', () => {
    globals.sessionStorage = {
      getItem() {
        throw new Error('blocked');
      },
      setItem() {
        throw new Error('blocked');
      },
      removeItem() {
        throw new Error('blocked');
      },
    };
    expect(() => savePlayerLogin('token', null)).not.toThrow();
    expect(getPlayerToken()).toBeNull();
    expect(() => forgetPlayerToken()).not.toThrow();
  });

  it('reads and clears the login only through lib/playerToken.ts, on every page', () => {
    const root = join(__dirname, '../..');
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
      });
    const offenders = ['app', 'components', 'lib']
      .flatMap((dir) => files(join(root, dir)))
      .filter((path) => !path.endsWith(join('lib', 'playerToken.ts')))
      .filter((path) => {
        const code = readFileSync(path, 'utf8').replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '');
        return /localStorage\.\w+\(\s*['"]player_token|['"]player_token['"]|SESSION_EXPIRES_KEY/.test(code);
      })
      .map((path) => relative(root, path));
    expect(offenders).toEqual(['lib/session.ts']); // where the key's name is defined
  });
});
