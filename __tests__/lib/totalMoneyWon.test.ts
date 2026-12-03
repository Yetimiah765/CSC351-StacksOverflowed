import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { GAMES } from '../../lib/games';
import { sumMoney } from '../../lib/playerStats';
import { roulette, slots, statsOf } from '../helpers/gameResults';
import { call, scratchDatabase, signUp, upcomingGame } from '../helpers/scratchDatabase';

// SRS-117.1: the player's cumulative profit from completed gameplay and sports
// betting is stored. It's stored per game in player_game_stats (one row each,
// SRS-118.1) and the total is their sum (sumMoney(), used by GET
// /api/profile/stats and the public profile alike). With roulette and slots
// recording (SRS-118.1's migration), every game now adds to it:
// - roulette and slots: fn_spin_roulette(), fn_spin_slots() (here);
// - poker: fn_poker_record_results() (here, and pokerResults.test.ts);
// - sports betting: fn_settle_wager() and the other settlements (here);
// - blackjack: addToStats() in app/api/blackjack/record.ts, in TypeScript,
//   not SQL (blackjack.test.ts), so here its row is written as it writes it.

describe('Storing total money won (SRS-117.1)', () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await scratchDatabase();
  }, 30_000);

  it('records every game\'s results now, so none shows "Not recorded yet"', () => {
    expect(GAMES.map((game) => [game.statsCode, game.recordsResults])).toEqual([
      ['poker', true],
      ['blackjack', true],
      ['roulette', true],
      ['slots', true],
      ['sports_betting', true],
    ]);
  });

  it('adds up the profit from every game into the total', async () => {
    const id = await signUp(db, 'Tot', 'tot11711');
    await roulette(db, id, [{ type: 'Red', amount: 100 }], 3); // +100
    await slots(db, id, 10, [0, 0, 0]); // pays 60: +50
    await call(db, 'fn_poker_record_results($1::jsonb)', [JSON.stringify([{ playerId: id, net: 240 }])]); // +240
    // A 100-coin bet at 2.5 that wins pays 250: +150.
    const game = await upcomingGame(db);
    const { wager_id } = await call<{ wager_id: number }>(db, 'fn_place_wager($1, $2, 100, $3)', [id, game.optionId, game.odds]);
    expect(await call(db, "fn_settle_wager($1, 'Won')", [wager_id])).toMatchObject({ status: 'settled' });
    // Blackjack's row, as addToStats() writes it.
    await db.query("INSERT INTO player_game_stats (player_id, game_code, money_won, money_lost) VALUES ($1, 'blackjack', 75, 0)", [id]);

    const rows = await statsOf(db, id);
    expect(rows.map((row) => [row.game_code, row.money_won])).toEqual([
      ['blackjack', 75],
      ['poker', 240],
      ['roulette', 100],
      ['slots', 50],
      ['sports_betting', 150],
    ]);
    expect(sumMoney(rows, 'money_won')).toBe(615);
  });

  it('keeps it across spins and sessions: each win adds to what is stored', async () => {
    const id = await signUp(db, 'Acc', 'acc11711');
    for (const n of [1, 3, 5]) await roulette(db, id, [{ type: 'Red', amount: 20 }], n); // +20 each
    expect(sumMoney(await statsOf(db, id), 'money_won')).toBe(60);
    await slots(db, id, 5, [31, 31, 31]); // three sevens pay 200 times: +995
    expect(sumMoney(await statsOf(db, id), 'money_won')).toBe(1055);
  });
});
