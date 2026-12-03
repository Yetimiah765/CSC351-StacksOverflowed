import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { roulette, slots, statsOf } from '../helpers/gameResults';
import { scratchDatabase, signUp } from '../helpers/scratchDatabase';

// SRS-117.6: when an outcome comes out behind, the size of that net loss is
// added to money lost. For roulette and slots (fn_spin_roulette(),
// fn_spin_slots(), SRS-118.1's migration) that's everything staked on the
// spin less whatever it paid back: the whole stake when nothing comes back,
// and only the shortfall when some of it does. Blackjack (blackjack.test.ts),
// poker (pokerResults.test.ts) and sports betting already add their losses
// this way.

describe('A loss adds the size of the net loss to money lost (SRS-117.6)', () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await scratchDatabase();
  }, 30_000);

  it('adds the whole stake of a roulette spin that pays nothing', async () => {
    const id = await signUp(db, 'Zed', 'zed11761');
    // Zero: every outside bet loses.
    expect(await roulette(db, id, [{ type: 'Red', amount: 50 }, { type: 'Odd', amount: 25 }, { type: 'Column3', amount: 10 }], 0)).toMatchObject({
      staked: 85,
      returned: 0,
    });
    expect(await statsOf(db, id)).toEqual([{ game_code: 'roulette', money_won: 0, money_lost: 85 }]);
  });

  it('adds only the shortfall of a roulette spin that paid some back', async () => {
    const id = await signUp(db, 'Sho', 'sho11761');
    // 8: the 1st dozen pays 60 on 20; Red (100) and High (40) lose. 160 staked, 60 back: -100.
    expect(await roulette(db, id, [{ type: 'Dozen1', amount: 20 }, { type: 'Red', amount: 100 }, { type: 'High', amount: 40 }], 8)).toMatchObject({
      staked: 160,
      returned: 60,
    });
    expect(await statsOf(db, id)).toEqual([{ game_code: 'roulette', money_won: 0, money_lost: 100 }]);
  });

  it('adds the whole bet of a slots spin that pays nothing', async () => {
    const id = await signUp(db, 'Lem', 'lem11761');
    // Lemon, Cherry, Cherry: cherries only pay on the first two reels.
    expect(await slots(db, id, 100, [10, 0, 0])).toMatchObject({ payout: 0 });
    expect(await statsOf(db, id)).toEqual([{ game_code: 'slots', money_won: 0, money_lost: 100 }]);
  });

  it('never adds a negative amount, or anything to money won, for a loss', async () => {
    const id = await signUp(db, 'Neg', 'neg11761');
    await roulette(db, id, [{ type: 'Black', amount: 10 }], 1);
    await slots(db, id, 5, [28, 31, 24]);
    for (const row of await statsOf(db, id)) {
      expect(row.money_lost).toBeGreaterThan(0);
      expect(row.money_won).toBe(0);
    }
  });
});
