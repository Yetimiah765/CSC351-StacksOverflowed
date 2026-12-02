import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { roulette, slots, statsOf } from '../helpers/gameResults';
import { scratchDatabase, signUp } from '../helpers/scratchDatabase';

// SRS-118.3: virtual-currency losses are tracked separately for each game.
// Roulette's and slots' go to the player's row for that game in
// player_game_stats, added by fn_spin_roulette() and fn_spin_slots() with the
// spin (SRS-118.1's migration, 2026-12-01_roulette_slots_results.sql).

describe('Roulette and slots keep their losses in their own rows (SRS-118.3)', () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await scratchDatabase();
  }, 30_000);

  it('adds a roulette loss to the player\'s roulette row', async () => {
    const id = await signUp(db, 'Rex', 'rex11831');
    expect(await roulette(db, id, [{ type: 'Black', amount: 100 }], 1)).toMatchObject({ status: 'spun', staked: 100, returned: 0 });
    expect(await statsOf(db, id)).toEqual([{ game_code: 'roulette', money_won: 0, money_lost: 100 }]);
  });

  it('adds a slots loss to the player\'s slots row', async () => {
    const id = await signUp(db, 'Sal', 'sal11831');
    // Cherry, Lemon, Seven: no paytable row matches.
    expect(await slots(db, id, 25, [0, 12, 31])).toMatchObject({ status: 'spun', payout: 0 });
    expect(await statsOf(db, id)).toEqual([{ game_code: 'slots', money_won: 0, money_lost: 25 }]);
  });

  it('keeps each game\'s losses apart, beside its winnings, adding up spin after spin', async () => {
    const id = await signUp(db, 'Mix', 'mix11831');
    await roulette(db, id, [{ type: 'Odd', amount: 50 }], 0); // zero: the bet is lost
    await roulette(db, id, [{ type: 'Low', amount: 30 }], 20); // lost
    await roulette(db, id, [{ type: 'Even', amount: 40 }], 20); // won 40
    await slots(db, id, 10, [31, 30, 29]); // lost
    await slots(db, id, 5, [31, 0, 0]); // lost
    expect(await statsOf(db, id)).toEqual([
      { game_code: 'roulette', money_won: 40, money_lost: 80 },
      { game_code: 'slots', money_won: 0, money_lost: 15 },
    ]);
  });

  it('leaves the other games\' rows alone', async () => {
    const id = await signUp(db, 'Pok', 'pok11831');
    await db.query("INSERT INTO player_game_stats (player_id, game_code, money_won, money_lost) VALUES ($1, 'poker', 70, 30)", [id]);
    await roulette(db, id, [{ type: 'Red', amount: 20 }], 2);
    await slots(db, id, 10, [12, 0, 0]);
    expect(await statsOf(db, id)).toEqual([
      { game_code: 'poker', money_won: 70, money_lost: 30 },
      { game_code: 'roulette', money_won: 0, money_lost: 20 },
      { game_code: 'slots', money_won: 0, money_lost: 10 },
    ]);
  });
});
