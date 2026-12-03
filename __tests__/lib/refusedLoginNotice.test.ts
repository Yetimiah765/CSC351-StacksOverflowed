import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REFUSED_TOKEN_KEY, TOKEN_KEY, forgetPlayerToken, forgetRefusedLogin, savePlayerLogin, takeRefusedLoginReason } from '../../lib/playerToken';

// SRS-105.3 (with SRS-105.2, SRS-103.5, SRS-105.7): when a tab's login has
// ended on the server, the login form says why. A tab restored after its
// login ended was told nothing: the nav bar (or the page) heard the 401
// first and dropped the login, so the check-in that would have said why
// found none. Now every 401 drops it through forgetRefusedLogin(), which keeps
// the refused token aside, and the login form asks the server why it was
// refused (takeRefusedLoginReason()) and says so.

const globals = globalThis as { sessionStorage?: unknown; fetch: typeof fetch };
const realFetch = globals.fetch;
let items: Map<string, string>;
let fetchMock: ReturnType<typeof vi.fn>;
const reply = (status: number, body: object) => Promise.resolve(new Response(JSON.stringify(body), { status }));

beforeEach(() => {
  items = new Map();
  globals.sessionStorage = {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
  fetchMock = vi.fn(() => reply(401, { error: 'This login has ended.', reason: 'closed' }));
  globals.fetch = fetchMock as unknown as typeof fetch;
});
afterEach(() => {
  delete globals.sessionStorage;
  globals.fetch = realFetch;
});

describe('Saying why a refused login ended (SRS-105.3)', () => {
  it('keeps the refused token aside when a 401 drops the login, and only then', () => {
    savePlayerLogin('restored-token', null);
    forgetRefusedLogin();
    expect([items.get(TOKEN_KEY), items.get(REFUSED_TOKEN_KEY)]).toEqual([undefined, 'restored-token']);

    items.clear();
    savePlayerLogin('logged-out-on-purpose', null);
    forgetPlayerToken();
    expect(items.get(REFUSED_TOKEN_KEY)).toBeUndefined();
  });

  it('forgets a refused token once the player logs in again', () => {
    items.set(REFUSED_TOKEN_KEY, 'old');
    savePlayerLogin('new-login', null);
    expect(items.get(REFUSED_TOKEN_KEY)).toBeUndefined();
  });

  it('asks the server why, once, with the refused token, then throws it away', async () => {
    items.set(REFUSED_TOKEN_KEY, 'restored-token');
    expect(await takeRefusedLoginReason()).toBe('closed');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/auth/heartbeat');
    expect(init).toMatchObject({ method: 'POST', headers: { Authorization: 'Bearer restored-token' } });
    expect(items.has(REFUSED_TOKEN_KEY)).toBe(false);
    expect(await takeRefusedLoginReason()).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('passes on each reason, and says nothing when the server can\'t say', async () => {
    const reasonFor = async (response: () => Promise<Response>) => {
      items.set(REFUSED_TOKEN_KEY, 't');
      fetchMock.mockImplementationOnce(response);
      return takeRefusedLoginReason();
    };
    expect(await reasonFor(() => reply(401, { reason: 'expired' }))).toBe('expired');
    expect(await reasonFor(() => reply(401, { reason: 'replaced' }))).toBe('replaced');
    expect(await reasonFor(() => reply(401, {}))).toBe('replaced');
    expect(await reasonFor(() => reply(200, { ok: true }))).toBeNull();
    expect(await reasonFor(() => reply(500, { error: 'x' }))).toBeNull();
    expect(await reasonFor(() => Promise.reject(new Error('offline')))).toBeNull();
  });

  it('is asked by the login form when nothing else has said why', () => {
    const form = readFileSync(join(__dirname, '../../components/auth/LoginScreen.tsx'), 'utf8');
    expect(form).toMatch(/\} else \{[\s\S]*?takeRefusedLoginReason\(\)\.then\(\(reason\) => \{\s*if \(reason === 'closed'\) setNotice\(CLOSED_NOTICE\);/);
  });

  it('drops a login through forgetRefusedLogin() wherever a 401 refuses it, on every page', () => {
    const root = join(__dirname, '../..');
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
      });
    const plainAfter401: string[] = [];
    const refusalHandlers: string[] = [];
    for (const path of ['app', 'components'].flatMap((dir) => files(join(root, dir)))) {
      const lines = readFileSync(path, 'utf8').split('\n');
      lines.forEach((line, i) => {
        const before = lines.slice(Math.max(0, i - 6), i).join('\n');
        const after401 = /status === 401|result\.expired/.test(before);
        if (after401 && line.includes('forgetPlayerToken()')) plainAfter401.push(`${relative(root, path)}:${i + 1}`);
        if (line.includes('forgetRefusedLogin()')) refusalHandlers.push(relative(root, path));
      });
    }
    expect(plainAfter401).toEqual([]);
    expect([...new Set(refusalHandlers)].sort()).toEqual([
      'app/blackjack/page.tsx',
      'app/poker/usePoker.ts',
      'app/profile/page.tsx',
      'app/roulette/page.tsx',
      'app/slots/page.tsx',
      'app/sports/page.tsx',
      'app/sports/showdown/page.tsx',
      'components/NavBar.tsx',
      'components/casinoFloor/CasinoFloor.tsx',
    ]);
  });
});
