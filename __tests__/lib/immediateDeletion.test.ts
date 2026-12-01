import { readFileSync } from 'fs';
import { join } from 'path';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { blackjackRoundInPlay, call, deleteAccount, scratchDatabase, signUp, upcomingGame } from '../helpers/scratchDatabase';
import { functionDefinitions } from '../helpers/sql';

// SRS-106.6: after the player confirms the deletion and their password is
// checked, the account is deleted at once, without waiting for unresolved
// activity, unless they're seated at poker (SRS-106.10). DELETE /api/profile
// makes one fn_delete_account call (its route test is deleteAccount.test.ts);
// here that function runs on a database built from supabase/schema.sql, and
// the profile page's part is checked in its source.

let db: PGlite;

beforeAll(async () => {
  db = await scratchDatabase();
}, 30_000);

afterAll(async () => {
  await db?.close();
});

async function exists(playerId: number): Promise<boolean> {
  const { rows } = await db.query('SELECT 1 FROM players WHERE player_id = $1', [playerId]);
  return rows.length === 1;
}

describe('Immediate deletion (SRS-106.6)', () => {
  it('deletes the account in the same call while the player has an unsettled bet and a hand in play', async () => {
    const alice = await signUp(db, 'Alice', 'alice01');
    const { optionId, odds } = await upcomingGame(db);
    expect(await call(db, 'fn_place_wager($1, $2, 100, $3)', [alice, optionId, odds])).toMatchObject({ status: 'placed' });
    await blackjackRoundInPlay(db, alice, 50);
    // The game hasn't started and the hand isn't finished: both are unresolved.
    const { rows } = await db.query<{ open: number }>(
      `SELECT (SELECT count(*) FROM wagers WHERE player_id = $1 AND result IS NULL)
            + (SELECT count(*) FROM blackjack_hands WHERE player_id = $1 AND completed_at IS NULL) AS open`,
      [alice],
    );
    expect(Number(rows[0].open)).toBe(2);

    expect(await deleteAccount(db, alice)).toEqual({ status: 'deleted' });
    // Gone straight away: no "pending deletion" account is left waiting for them to settle.
    expect(await exists(alice)).toBe(false);
  });

  it('is stopped only by a poker seat, and goes through once the player leaves the table (SRS-106.10)', async () => {
    const bob = await signUp(db, 'Bob', 'bobby01');
    expect(await call(db, "fn_poker_join('low-1', $1, 1, 250)", [bob])).toMatchObject({ status: 'joined' });

    expect(await deleteAccount(db, bob)).toEqual({ status: 'seated', table_key: 'low-1' });
    expect(await exists(bob)).toBe(true);

    expect(await call(db, "fn_poker_leave('low-1', $1, 250)", [bob])).toMatchObject({ status: 'left' });
    expect(await deleteAccount(db, bob)).toEqual({ status: 'deleted' });
    expect(await exists(bob)).toBe(false);
  });

  it('can never leave an account marked as waiting to be deleted, in schema.sql or any migration', () => {
    // fn_delete_account deletes the row or refuses; it never sets a status.
    const definitions = functionDefinitions('fn_delete_account');
    expect(definitions.length).toBeGreaterThanOrEqual(2);
    for (const { file, body } of definitions) {
      expect(body, file).toContain('DELETE FROM players WHERE player_id = p_player_id');
      expect(body, file).not.toMatch(/UPDATE\s+players/i);
      expect(body, file).not.toContain('Pending Deletion');
    }
  });

  it('logs the player out and leaves the profile page as soon as the account is deleted', () => {
    const page = readFileSync(join(__dirname, '../../app/profile/page.tsx'), 'utf8');
    const confirm = page.match(/async function confirmDeletion\(\) \{([\s\S]*?)\n  \}/)![1];
    // After a successful deleteAccount(), in this order: forget the login,
    // ask the home page to show them walking out (SRS-105.6), go home.
    const success = confirm.slice(confirm.lastIndexOf('return;'));
    const steps = ["localStorage.removeItem('player_token')", 'askToWalkOut()', "router.push('/')"].map((step) => success.indexOf(step));
    expect(steps.every((at) => at > 0)).toBe(true);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });
});
