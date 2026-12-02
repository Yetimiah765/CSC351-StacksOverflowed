import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { sumMoney } from '../../lib/playerStats';
import { roulette, slots, statsOf } from '../helpers/gameResults';
import { call, scratchDatabase, signUp, upcomingGame } from '../helpers/scratchDatabase';

// SRS-117.4: the player's cumulative losses from completed gameplay and sports
// betting are stored: per game in player_game_stats (SRS-118.3), the total
// being their sum (sumMoney()). With roulette and slots recording (SRS-118.1's
// migration), every game now adds to it; blackjack's addToStats() is
// TypeScript (blackjack.test.ts), so its row is written here as it writes it.

describe('Storing total money lost (SRS-117.4)', () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await scratchDatabase();
  }, 30_000);

  it('adds up the losses from every game into the total', async () => {
    const id = await signUp(db, 'Los', 'los11741');
    await roulette(db, id, [{ type: 'High', amount: 40 }], 4); // -40
    await slots(db, id, 50, [12, 20, 25]); // -50
    await call(db, 'fn_poker_record_results($1::jsonb)', [JSON.stringify([{ playerId: id, net: -90 }])]); // -90
    const game = await upcomingGame(db);
    const { wager_id } = await call<{ wager_id: number }>(db, 'fn_place_wager($1, $2, 100, $3)', [id, game.optionId, game.odds]);
    expect(await call(db, "fn_settle_wager($1, 'Lost')", [wager_id])).toMatchObject({ status: 'settled' }); // -100
    await db.query("INSERT INTO player_game_stats (player_id, game_code, money_won, money_lost) VALUES ($1, 'blackjack', 0, 25)", [id]);

    const rows = await statsOf(db, id);
    expect(rows.map((row) => [row.game_code, row.money_lost])).toEqual([
      ['blackjack', 25],
      ['poker', 90],
      ['roulette', 40],
      ['slots', 50],
      ['sports_betting', 100],
    ]);
    expect(sumMoney(rows, 'money_lost')).toBe(305);
  });

  it('keeps it across spins: each loss adds to what is stored, and wins don\'t take it back', async () => {
    const id = await signUp(db, 'Kep', 'kep11741');
    await roulette(db, id, [{ type: 'Even', amount: 30 }], 1); // -30
    await roulette(db, id, [{ type: 'Even', amount: 30 }], 2); // +30
    await slots(db, id, 10, [0, 31, 0]); // -10
    const rows = await statsOf(db, id);
    expect(sumMoney(rows, 'money_lost')).toBe(40);
    expect(sumMoney(rows, 'money_won')).toBe(30);
  });
});
