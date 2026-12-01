import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { balanceOf, blackjackRoundInPlay, call, deleteAccount, scratchDatabase, signUp, upcomingGame } from '../helpers/scratchDatabase';

// SRS-106.9: when an account is deleted, a blackjack hand in play and any
// unsettled sports wager are cancelled without paying out or refunding the
// stake. A blackjack round in play is its open blackjack_hands row (its cards
// and deck are in round_state since 2026-11-10), and a wager or parlay is its
// row; all of them are deleted with the account (ON DELETE CASCADE). Checked
// on a database built from supabase/schema.sql: the coins Alice staked go to
// no one, settling her bets later finds nothing to pay, and Bob, who bet on
// the same game, is paid as usual.

let db: PGlite;
let alice: number;
let bob: number;
let aliceWager: number;
let aliceParlay: number;
let aliceHand: number;
let bobWager: number;

beforeAll(async () => {
  db = await scratchDatabase();
  alice = await signUp(db, 'Alice', 'alice01');
  bob = await signUp(db, 'Bob', 'bobby01');
  const game = await upcomingGame(db);
  const other = await upcomingGame(db);

  // Alice stakes 100 on a game, 50 on a two-game parlay, and 25 on a blackjack hand she's still playing.
  aliceWager = (await call<{ wager_id: number }>(db, 'fn_place_wager($1, $2, 100, $3)', [alice, game.optionId, game.odds])).wager_id;
  aliceParlay = (
    await call<{ parlay_id: number }>(db, 'fn_place_parlay($1, 50, $2, $3)', [alice, [game.optionId, other.optionId], [game.odds, other.odds]])
  ).parlay_id;
  aliceHand = await blackjackRoundInPlay(db, alice, 25);
  // Bob bets 100 on the same side of the same game.
  bobWager = (await call<{ wager_id: number }>(db, 'fn_place_wager($1, $2, 100, $3)', [bob, game.optionId, game.odds])).wager_id;

  expect([aliceWager, aliceParlay, aliceHand, bobWager].every(Number.isInteger)).toBe(true);
  expect(await balanceOf(db, alice)).toBe(1000 - 100 - 50 - 25);
  expect(await balanceOf(db, bob)).toBe(900);
}, 30_000);

afterAll(async () => {
  await db?.close();
});

async function totalCoins(): Promise<number> {
  const { rows } = await db.query<{ total: string }>('SELECT COALESCE(SUM(balance), 0) AS total FROM players');
  return Number(rows[0].total);
}

describe('Forfeited single-player activity (SRS-106.9)', () => {
  it('cancels her hand in play, her unsettled wager and her parlay with the account', async () => {
    const coinsBefore = await totalCoins();
    expect(await deleteAccount(db, alice)).toEqual({ status: 'deleted' });

    const { rows } = await db.query(
      `SELECT 'hand' AS what FROM blackjack_hands WHERE hand_id = $1
       UNION ALL SELECT 'wager' FROM wagers WHERE wager_id = $2
       UNION ALL SELECT 'parlay' FROM parlays WHERE parlay_id = $3
       UNION ALL SELECT 'parlay leg' FROM parlay_legs WHERE parlay_id = $3`,
      [aliceHand, aliceWager, aliceParlay],
    );
    expect(rows).toEqual([]);
    // No refund went anywhere: the only coins that left are the 825 her account held.
    expect(await totalCoins()).toBe(coinsBefore - 825);
  });

  it('pays out or refunds nothing for them when the games are settled', async () => {
    const coinsBefore = await totalCoins();
    expect(await call(db, "fn_settle_wager($1, 'Won')", [aliceWager])).toEqual({ status: 'not_found' });
    expect(await call(db, "fn_settle_wager($1, 'Refunded')", [aliceWager])).toEqual({ status: 'not_found' });
    expect(await call(db, "fn_settle_parlay($1, ARRAY['Won', 'Won'])", [aliceParlay])).toEqual({ status: 'not_found' });
    expect(await totalCoins()).toBe(coinsBefore);
  });

  it('leaves her no open blackjack round for the refund of lost rounds to find', async () => {
    // refundLostRounds() (app/api/blackjack/record.ts) refunds open rows with no round_state.
    const { rows } = await db.query('SELECT hand_id FROM blackjack_hands WHERE completed_at IS NULL');
    expect(rows).toEqual([]);
    // And no session is left to make another move with.
    const sessions = await db.query('SELECT 1 FROM player_sessions WHERE player_id = $1', [alice]);
    expect(sessions.rows).toEqual([]);
  });

  it("still pays Bob, who bet on the same game", async () => {
    expect(await call(db, "fn_settle_wager($1, 'Won')", [bobWager])).toMatchObject({ status: 'settled' });
    // 100 at 2.5 pays 250.
    expect(await balanceOf(db, bob)).toBe(900 + 250);
  });
});
