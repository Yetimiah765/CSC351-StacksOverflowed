import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative, sep } from 'path';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sqlFiles } from '../helpers/sql';
import {
  balanceOf,
  blackjackRoundInPlay,
  call,
  deleteAccount,
  rowsBelongingTo,
  scratchDatabase,
  signUp,
  upcomingGame,
} from '../helpers/scratchDatabase';

// SRS-106.4: the system shall not provide a method for recovering a
// permanently deleted account. Deleting an account (fn_delete_account, run by
// DELETE /api/profile) removes the player's row and everything tied to it,
// on a database built from supabase/schema.sql, and nothing in the app can
// bring an account back: no page or route restores one, and the only way to
// get a players row is to sign up, which makes a new account.

const ROOT = join(__dirname, '../..');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

/** The app's own code (pages, API routes, libraries, the poker server), with '/' paths. */
function appCode(): { path: string; code: string }[] {
  return ['app', 'lib', 'server', 'components']
    .flatMap((dir) => files(join(ROOT, dir)))
    .filter((path) => /\.(ts|tsx)$/.test(path))
    .map((path) => ({ path: relative(ROOT, path).split(sep).join('/'), code: readFileSync(path, 'utf8') }));
}

let db: PGlite;
let alice: number;
let bob: number;

beforeAll(async () => {
  db = await scratchDatabase();
  alice = await signUp(db, 'Alice', 'alice01');
  bob = await signUp(db, 'Bob', 'bobby01');

  // Alice uses every part of the app, so her account has rows all over the database.
  const { optionId, odds } = await upcomingGame(db);
  expect(await call(db, 'fn_change_username($1, $2)', [alice, 'alice02'])).toMatchObject({ status: 'changed' });
  await db.query("INSERT INTO player_sessions (player_id, token_hash) VALUES ($1, 'alice-session')", [alice]);
  await call(db, 'fn_record_login($1, false, 5, 900)', [alice]);
  expect(await call(db, 'fn_open_daily_login_box($1, 250)', [alice])).toMatchObject({ status: 'opened' });
  expect(await call(db, 'fn_make_wish($1, 2)', [alice])).toMatchObject({ status: 'wished' });
  await db.query("INSERT INTO player_game_stats (player_id, game_code, money_won, money_lost) VALUES ($1, 'blackjack', 40, 10)", [alice]);
  expect(await call(db, 'fn_place_wager($1, $2, 100, $3)', [alice, optionId, odds])).toMatchObject({ status: 'placed' });
  await blackjackRoundInPlay(db, alice, 50);
}, 30_000);

afterAll(async () => {
  await db?.close();
});

describe('No deleted-account recovery (SRS-106.4)', () => {
  it('keeps nothing of a deleted account to recover it from', async () => {
    const before = await rowsBelongingTo(db, alice);
    const bobBefore = await rowsBelongingTo(db, bob);
    // The control: Alice's account has rows in at least ten tables before it's deleted.
    expect(Object.values(before).filter((n) => n > 0).length).toBeGreaterThanOrEqual(10);

    expect(await deleteAccount(db, alice)).toEqual({ status: 'deleted' });

    const after = await rowsBelongingTo(db, alice);
    expect(Object.entries(after).filter(([, n]) => n > 0)).toEqual([]);
    // Her usernames are gone too, so neither finds an account to log in to.
    const { rows } = await db.query("SELECT 1 FROM usernames WHERE lower(username) IN ('alice01', 'alice02')");
    expect(rows).toEqual([]);
    // Only her account went.
    expect(await rowsBelongingTo(db, bob)).toEqual(bobBefore);
  });

  it('makes a new account, not the old one, when someone signs up with the same name', async () => {
    const again = await signUp(db, 'Alice', 'alice01');
    expect(again).not.toBe(alice);
    // A new account's starting coins, not what Alice had, and none of her history.
    expect(await balanceOf(db, again)).toBe(1000);
    const rows = await rowsBelongingTo(db, again);
    for (const table of ['wagers.player_id', 'blackjack_hands.player_id', 'daily_login_box_claims.player_id', 'fountain_wishes.player_id', 'player_game_stats.player_id', 'player_sessions.player_id']) {
      expect(rows[table], table).toBe(0);
    }
  });

  it('has no page or route that restores an account', () => {
    // Every page and API route lives under app/. (lib/pokerRecovery.ts is the
    // poker server restarting after a crash, SRS-NFR-025, not an account.)
    const named = appCode().filter(({ path }) => path.startsWith('app/') && /restor|recover|undelet|reactivat/i.test(path));
    expect(named.map(({ path }) => path)).toEqual([]);
  });

  it('creates a players row only by signing up, so an account can only be made new', () => {
    // supabase-js inserts into players only in the sign-up route...
    const inserts = appCode().filter(({ code }) => /from\(\s*'players'\s*\)\s*\.insert\(/.test(code));
    expect(inserts.map(({ path }) => path)).toEqual(['app/api/auth/register/route.ts']);
    // ...and no SQL function or migration puts a players row back.
    const sqlInserts = sqlFiles().filter(({ sql }) => /INSERT\s+INTO\s+(?:public\.)?players\b/i.test(sql));
    expect(sqlInserts.map(({ name }) => name)).toEqual([]);
  });

  it('deletes accounts rather than marking them, so there is nothing to switch back on', () => {
    // No code sets account_status (e.g. to 'Pending Deletion' and back to 'Active').
    const writes = appCode().filter(({ code }) => /account_status\s*:/.test(code) && /\.(update|insert|upsert)\(/.test(code));
    expect(writes.map(({ path }) => path)).toEqual([]);
  });
});
