import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';
import { describe, expect, it, vi } from 'vitest';

// SRS-103.8: once a duplicated tab and its original have been logged out
// (SRS-103.6, SRS-103.7), the player has to log in again to use the account.
// Ending the login deletes its session on the server, so the token both tabs
// had (and any other copy of it: a third copy frozen in the background, or
// storage restored) is refused everywhere; only a new login, through the
// login form, gives a token that works. Run here through the real logout and
// check-in routes, over a sessions table kept in memory.

type Row = { player_id: number; token_hash: string; created_at: string; last_seen_at: string | null; closing_at: string | null };
const table: Row[] = [];

/** Just enough of supabase-js for player_sessions: select/eq/maybeSingle, update/eq, delete/eq. */
function sessionsTable() {
  const filters: [keyof Row, unknown][] = [];
  const matches = () => table.filter((row) => filters.every(([column, value]) => row[column] === value));
  let action: 'select' | 'update' | 'delete' = 'select';
  let values: Partial<Row> = {};
  const builder = {
    select: () => builder,
    update: (next: Partial<Row>) => ((action = 'update'), (values = next), builder),
    delete: () => ((action = 'delete'), builder),
    eq: (column: keyof Row, value: unknown) => (filters.push([column, value]), builder),
    maybeSingle: () => Promise.resolve({ data: matches()[0] ?? null, error: null }),
    then: (resolve: (result: { error: null }) => void) => {
      if (action === 'update') for (const row of matches()) Object.assign(row, values);
      if (action === 'delete') for (const row of matches()) table.splice(table.indexOf(row), 1);
      resolve({ error: null });
    },
  };
  return builder;
}
vi.mock('../../lib/supabase', () => ({ getSupabaseClient: vi.fn(() => ({ from: vi.fn(() => sessionsTable()) })) }));

import { getPlayerIdForToken, hashSessionToken } from '../../lib/auth';
import { getSupabaseClient } from '../../lib/supabase';
import { POST as logout } from '../../app/api/auth/logout/route';
import { POST as heartbeat } from '../../app/api/auth/heartbeat/route';

const bearer = (url: string, token: string) => new Request(`http://localhost${url}`, { method: 'POST', headers: { authorization: `Bearer ${token}` } });
/** A login, as POST /api/auth/login records it: the account's one session row. */
function logIn(playerId: number, token: string) {
  const at = table.findIndex((row) => row.player_id === playerId);
  if (at >= 0) table.splice(at, 1);
  table.push({ player_id: playerId, token_hash: hashSessionToken(token), created_at: new Date().toISOString(), last_seen_at: null, closing_at: null });
}

describe('A new login is needed after duplicated tabs are logged out (SRS-103.8)', () => {
  it('refuses the duplicated token everywhere once the tabs have logged it out, and lets in only a new login', async () => {
    logIn(42, 'token-in-both-tabs');
    const supabase = getSupabaseClient()!;
    expect(await getPlayerIdForToken(supabase, 'token-in-both-tabs')).toBe(42);

    // The two tabs find each other and both log the login out (TabCopyGuard).
    expect((await logout(bearer('/api/auth/logout', 'token-in-both-tabs'))).status).toBe(200);
    expect((await logout(bearer('/api/auth/logout', 'token-in-both-tabs'))).status).toBe(200);
    expect(table).toHaveLength(0);

    // Any copy of the token, in any tab, is refused: by every route...
    expect(await getPlayerIdForToken(supabase, 'token-in-both-tabs')).toBeNull();
    // ...and by the check-in, which sends a tab still holding it to the login page.
    const res = await heartbeat(bearer('/api/auth/heartbeat', 'token-in-both-tabs'));
    expect(res.status).toBe(401);

    // Logging in again is the way back in, with a new token.
    logIn(42, 'token-from-logging-in-again');
    expect(await getPlayerIdForToken(supabase, 'token-from-logging-in-again')).toBe(42);
    expect(await getPlayerIdForToken(supabase, 'token-in-both-tabs')).toBeNull();
  });

  it('can\'t be got round by logging out the token again, or in another order', async () => {
    logIn(7, 'new-token');
    // A late logout from a duplicated tab, with the old token, doesn't touch the new login.
    expect((await logout(bearer('/api/auth/logout', 'old-duplicated-token'))).status).toBe(200);
    expect(await getPlayerIdForToken(getSupabaseClient()!, 'new-token')).toBe(7);
  });

  it('only ever saves a login from the login form, after the server has accepted the password', () => {
    const read = (path: string) => readFileSync(join(__dirname, '../..', path), 'utf8');
    const form = read('components/auth/LoginScreen.tsx');
    expect(form).toMatch(/if \(response\.ok\) \{[\s\S]*?if \(data\?\.token\) savePlayerLogin\(data\.token, data\.expiresAt\);/);
    // Nowhere else: no other file saves a login.
    const root = join(__dirname, '../..');
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
      });
    const savers = ['app', 'components', 'lib']
      .flatMap((dir) => files(join(root, dir)))
      .filter((path) => /savePlayerLogin\(/.test(readFileSync(path, 'utf8')))
      .map((path) => relative(root, path))
      .sort();
    expect(savers).toEqual(['components/auth/LoginScreen.tsx', 'lib/playerToken.ts']);
    // The duplicated tabs forget theirs and keep nothing that would let them back in.
    const guard = read('components/TabCopyGuard.tsx');
    expect(guard).not.toContain('savePlayerLogin');
    expect(guard).toMatch(/forgetPlayerToken\(\);[\s\S]*?window\.location\.assign\('\/login'\);/);
  });
});
