import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, deleteAccount, scratchDatabase, signUp } from '../helpers/scratchDatabase';

// SRS-106.5: after an account is permanently deleted, its username is free
// for anyone to sign up with or change to. A player's usernames (the current
// one, and an old one held for 24 hours after a change, SRS-112.7) are rows in
// `usernames`, which the database keeps unique ignoring case and deletes with
// the account (ON DELETE CASCADE). Checked on a database built from
// supabase/schema.sql, with the real fn_delete_account and fn_change_username.

let db: PGlite;
let alice: number;
let bob: number;

/** Signs up the way the sign-up route does; returns the new id, or the database's refusal. */
async function trySignUp(firstName: string, username: string): Promise<number | string> {
  try {
    return await signUp(db, firstName, username);
  } catch (error) {
    return (error as Error).message;
  }
}

beforeAll(async () => {
  db = await scratchDatabase();
  alice = await signUp(db, 'Alice', 'alice01');
  bob = await signUp(db, 'Bob', 'bobby01');
  // Alice changes her name, so 'alice01' is held for her for 24 hours.
  expect(await call(db, 'fn_change_username($1, $2)', [alice, 'alice02'])).toMatchObject({ status: 'changed' });
}, 30_000);

afterAll(async () => {
  await db?.close();
});

describe('Username release after deletion (SRS-106.5)', () => {
  it('keeps both of her names from everyone else while the account exists', async () => {
    expect(await trySignUp('Carol', 'ALICE02')).toMatch(/uq_usernames_username_ci/);
    expect(await call(db, 'fn_change_username($1, $2)', [bob, 'alice01'])).toMatchObject({ status: 'taken' });
  });

  it('frees her current username and her held old one as soon as the account is deleted', async () => {
    expect(await deleteAccount(db, alice)).toEqual({ status: 'deleted' });
    const { rows } = await db.query("SELECT username FROM usernames WHERE lower(username) IN ('alice01', 'alice02')");
    expect(rows).toEqual([]);
  });

  it('lets someone sign up with the deleted account\'s username, in any capitals', async () => {
    const carol = await trySignUp('Carol', 'ALICE02');
    expect(typeof carol).toBe('number');
    const { rows } = await db.query<{ username: string; is_current: boolean }>(
      'SELECT username, is_current FROM usernames WHERE player_id = $1',
      [carol],
    );
    expect(rows).toEqual([{ username: 'ALICE02', is_current: true }]);
  });

  it('lets another player change to the name she was holding, without waiting out the 24 hours', async () => {
    expect(await call(db, 'fn_change_username($1, $2)', [bob, 'alice01'])).toMatchObject({ status: 'changed' });
    const { rows } = await db.query<{ username: string }>(
      'SELECT username FROM usernames WHERE player_id = $1 AND is_current',
      [bob],
    );
    expect(rows).toEqual([{ username: 'alice01' }]);
  });
});
