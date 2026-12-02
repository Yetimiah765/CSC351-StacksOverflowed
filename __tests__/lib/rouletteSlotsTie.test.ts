import { readFileSync } from 'fs';
import { join } from 'path';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { roulette, slots, statsOf } from '../helpers/gameResults';
import { balanceOf, scratchDatabase, signUp } from '../helpers/scratchDatabase';

// SRS-117.7: an outcome that comes out even adds nothing to money won or
// money lost. A roulette spin can: bets that win back exactly what the
// losing ones cost. fn_spin_roulette() (SRS-118.1's migration) then writes
// nothing to player_game_stats. A slots spin can't come out even: it pays 0
// or at least 4 times the bet. The other games already add nothing for an
// even outcome: blackjack's addToStats() returns on a push, poker's
// fn_poker_record_results() skips a net of 0, and fn_settle_wager() writes
// nothing for a refunded sports bet.

describe('Breaking even adds nothing to money won or lost (SRS-117.7)', () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await scratchDatabase();
  }, 30_000);

  it('adds nothing for a roulette spin that pays back exactly what was staked', async () => {
    const id = await signUp(db, 'Eve', 'eve11771');
    // 14 is red: Red pays 100 on 50, Black's 50 is lost. 100 staked, 100 back.
    expect(await roulette(db, id, [{ type: 'Red', amount: 50 }, { type: 'Black', amount: 50 }], 14)).toMatchObject({
      status: 'spun',
      staked: 100,
      returned: 100,
    });
    expect(await statsOf(db, id)).toEqual([]);
    expect(await balanceOf(db, id)).toBe(1000);
  });

  it('leaves the figures already there as they were', async () => {
    const id = await signUp(db, 'Lev', 'lev11771');
    await roulette(db, id, [{ type: 'Red', amount: 30 }], 1); // +30
    await roulette(db, id, [{ type: 'Red', amount: 30 }], 2); // -30
    const before = await statsOf(db, id);
    // 6: the 1st dozen pays 30 on 10, Column1 (10) and Odd (10) lose. 30 staked, 30 back.
    expect(await roulette(db, id, [{ type: 'Dozen1', amount: 10 }, { type: 'Column1', amount: 10 }, { type: 'Odd', amount: 10 }], 6)).toMatchObject({
      staked: 30,
      returned: 30,
    });
    expect(await statsOf(db, id)).toEqual(before);
    expect(before).toEqual([{ game_code: 'roulette', money_won: 30, money_lost: 30 }]);
  });

  it('has no slots spin that comes out even: every paytable row pays 0 or at least 4 times the bet', async () => {
    const schema = readFileSync(join(__dirname, '../../supabase/schema.sql'), 'utf8');
    const start = schema.indexOf('CREATE OR REPLACE FUNCTION fn_spin_slots(');
    const body = schema.slice(start, schema.indexOf('\n$$;', start));
    const multipliers = [...body.matchAll(/(?:THEN|ELSE) (\d+)\b/g)].map((match) => Number(match[1]));
    expect(multipliers.length).toBeGreaterThan(0);
    expect(multipliers.every((multiplier) => multiplier === 0 || multiplier >= 4)).toBe(true);
    // And so every spin is a win or a loss, and lands in one column or the other.
    const id = await signUp(db, 'Ods', 'ods11771');
    await slots(db, id, 5, [0, 0, 18]); // two cherries: 4 times, +15
    await slots(db, id, 5, [18, 0, 0]); // nothing: -5
    expect(await statsOf(db, id)).toEqual([{ game_code: 'slots', money_won: 15, money_lost: 5 }]);
  });
});
