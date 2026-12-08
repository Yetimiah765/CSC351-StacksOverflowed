import { readFileSync } from 'fs';
import { join } from 'path';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { roulette } from '../helpers/gameResults';
import { balanceOf, scratchDatabase, signUp } from '../helpers/scratchDatabase';

// SRS-301.6 was removed on 2026-12-08: a roulette spin's bets are no longer
// limited to 500 coins in total, only by the player's balance (SRS-301.7).
// Runs the real fn_spin_roulette on PGlite.

const MIGRATION = join(__dirname, '../../supabase/migrations/2026-12-08_roulette_bet_up_to_balance.sql');

describe('roulette bets up to the balance (SRS-301.6 removed, SRS-301.7)', () => {
  let db: PGlite;

  beforeAll(async () => {
    db = await scratchDatabase();
  });

  it('spins bets over 500 coins in total', async () => {
    const id = await signUp(db, 'Big', 'big301');
    // 600 on Red; 7 is red, so it pays even money: 1,000 - 600 + 1,200.
    expect(await roulette(db, id, [{ type: 'Red', amount: 600 }], 7)).toMatchObject({ status: 'spun' });
    expect(await balanceOf(db, id)).toBe(1600);
  });

  it('takes the whole balance across several bets', async () => {
    const id = await signUp(db, 'All', 'all301');
    const bets = [
      { type: 'Black', amount: 500 },
      { type: 'Dozen1', amount: 300 },
      { type: 'Number', number: 17, amount: 200 },
    ];
    // 0 loses every outside bet and the 17 (SRS-301.4).
    expect(await roulette(db, id, bets, 0)).toMatchObject({ status: 'spun' });
    expect(await balanceOf(db, id)).toBe(0);
  });

  it('still refuses bets over the balance (SRS-301.7), changing nothing', async () => {
    const id = await signUp(db, 'Over', 'over301');
    expect(await roulette(db, id, [{ type: 'Red', amount: 1005 }], 7)).toMatchObject({ status: 'insufficient_balance' });
    expect(await roulette(db, id, [{ type: 'Red', amount: 600 }, { type: 'Black', amount: 405 }], 7)).toMatchObject({
      status: 'insufficient_balance',
    });
    expect(await balanceOf(db, id)).toBe(1000);
  });

  it('still refuses a bet that is not a chip-sized amount (SRS-301.5)', async () => {
    const id = await signUp(db, 'Odd', 'odd301');
    expect(await roulette(db, id, [{ type: 'Red', amount: 7 }], 7)).toMatchObject({ status: 'invalid_bets' });
    expect(await balanceOf(db, id)).toBe(1000);
  });

  it('has a migration that can run again on a database already up to date', async () => {
    const sql = readFileSync(MIGRATION, 'utf8').replace(/NOTIFY[^;]*;/, '');
    expect(sql).not.toContain("RETURN jsonb_build_object('status', 'over_limit')");
    await db.exec(sql);
    await db.exec(sql);
    const id = await signUp(db, 'Again', 'again301');
    expect(await roulette(db, id, [{ type: 'Red', amount: 800 }], 7)).toMatchObject({ status: 'spun' });
    expect(await balanceOf(db, id)).toBe(1800);
  });
});
