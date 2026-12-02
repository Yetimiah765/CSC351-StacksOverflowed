import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { roulette, slots, statsOf } from '../helpers/gameResults';
import { scratchDatabase, signUp } from '../helpers/scratchDatabase';

// SRS-117.3: when an outcome comes out ahead, only the profit is added to
// money won, never the whole payout. A roulette or slots payout includes the
// stake coming back, so what's added is the payout less everything staked on
// the spin (fn_spin_roulette(), fn_spin_slots(), SRS-118.1's migration).
// Blackjack (blackjack.test.ts), poker (pokerResults.test.ts) and sports
// betting already add only the profit.

describe('Only the profit counts as money won (SRS-117.3)', () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await scratchDatabase();
  }, 30_000);

  it('adds a roulette win\'s profit, not the stake paid back with it', async () => {
    const id = await signUp(db, 'Pro', 'pro11731');
    // 35:1 on a number: 10 staked, 360 paid back.
    expect(await roulette(db, id, [{ type: 'Number', number: 17, amount: 10 }], 17)).toMatchObject({ staked: 10, returned: 360 });
    expect(await statsOf(db, id)).toEqual([{ game_code: 'roulette', money_won: 350, money_lost: 0 }]);
  });

  it('counts a spin as one outcome: the bets that lost come off the ones that won', async () => {
    const id = await signUp(db, 'Net', 'net11731');
    // 19: Red wins 200 on 100; Black and the 1st dozen lose 50 + 30.
    const spin = await roulette(db, id, [{ type: 'Red', amount: 100 }, { type: 'Black', amount: 50 }, { type: 'Dozen1', amount: 30 }], 19);
    expect(spin).toMatchObject({ staked: 180, returned: 200 });
    expect(await statsOf(db, id)).toEqual([{ game_code: 'roulette', money_won: 20, money_lost: 0 }]);
  });

  it('adds a slots win\'s profit, not the payout, which includes the bet', async () => {
    const id = await signUp(db, 'Bel', 'bel11731');
    // Three bells pay 50 times the bet: 25 bet, 1,250 paid.
    expect(await slots(db, id, 25, [24, 25, 26])).toMatchObject({ payout: 1250 });
    expect(await statsOf(db, id)).toEqual([{ game_code: 'slots', money_won: 1225, money_lost: 0 }]);
  });
});
