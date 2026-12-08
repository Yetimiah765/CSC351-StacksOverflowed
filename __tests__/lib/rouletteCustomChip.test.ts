import { readFileSync } from 'fs';
import { join } from 'path';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { CHIP_VALUES, MIN_CUSTOM_CHIP, parseCustomChip } from '../../lib/roulette/bets';
import { roulette } from '../helpers/gameResults';
import { balanceOf, scratchDatabase, signUp } from '../helpers/scratchDatabase';

// SRS-301.5 (revised 2026-12-08): besides the 5/10/25/50/100 chips, a custom
// chip lets the player bet any whole number of coins of at least 1 on a spot.

const MIGRATION = join(__dirname, '../../supabase/migrations/2026-12-08_roulette_custom_chip.sql');

describe('the custom chip (SRS-301.5)', () => {
  it('keeps the five fixed chips', () => {
    expect([...CHIP_VALUES]).toEqual([5, 10, 25, 50, 100]);
  });

  it('reads any whole number of at least 1 coin', () => {
    expect(MIN_CUSTOM_CHIP).toBe(1);
    expect(parseCustomChip('1')).toBe(1);
    expect(parseCustomChip('7')).toBe(7);
    expect(parseCustomChip(' 333 ')).toBe(333);
    expect(parseCustomChip('12345')).toBe(12_345);
  });

  it('reads nothing from a blank, zero, fraction, negative or huge amount', () => {
    for (const text of ['', '   ', '0', '2.5', '-3', 'abc', '1e3', '99999999999999999999']) {
      expect(parseCustomChip(text), text).toBeNull();
    }
  });
});

describe('roulette bets of any whole number on the database (SRS-301.5)', () => {
  let db: PGlite;

  beforeAll(async () => {
    db = await scratchDatabase();
  });

  it('spins and records bets that are not multiples of 5', async () => {
    const id = await signUp(db, 'Seven', 'seven301');
    // 7 on 17 wins 35 to 1: 1,000 - 7 - 3 + 7 * 36. The 3 on Red loses (17 is black).
    expect(
      await roulette(db, id, [{ type: 'Number', number: 17, amount: 7 }, { type: 'Red', amount: 3 }], 17),
    ).toMatchObject({ status: 'spun' });
    expect(await balanceOf(db, id)).toBe(1000 - 7 - 3 + 7 * 36);
    const { rows } = await db.query<{ amount: string }>(
      `SELECT b.amount FROM roulette_bets b JOIN roulette_spins s USING (spin_id)
        WHERE s.player_id = $1 ORDER BY b.bet_id`,
      [id],
    );
    expect(rows.map((row) => Number(row.amount))).toEqual([7, 3]);
  });

  it('takes a 1-coin bet', async () => {
    const id = await signUp(db, 'One', 'one301');
    expect(await roulette(db, id, [{ type: 'Even', amount: 1 }], 3)).toMatchObject({ status: 'spun' });
    expect(await balanceOf(db, id)).toBe(999);
  });

  it('still refuses a fraction, zero, or more than the balance (SRS-301.7)', async () => {
    const id = await signUp(db, 'Refused', 'refused301');
    expect((await roulette(db, id, [{ type: 'Red', amount: 1.5 }], 7)).status).toBe('invalid_bets');
    expect((await roulette(db, id, [{ type: 'Red', amount: 0 }], 7)).status).toBe('invalid_bets');
    expect((await roulette(db, id, [{ type: 'Red', amount: 1001 }], 7)).status).toBe('insufficient_balance');
    expect(await balanceOf(db, id)).toBe(1000);
  });

  it('has a migration that can run again on a database already up to date', async () => {
    const sql = readFileSync(MIGRATION, 'utf8').replace(/NOTIFY[^;]*;/, '');
    await db.exec(sql);
    await db.exec(sql);
    const id = await signUp(db, 'Again', 'again301c');
    expect(await roulette(db, id, [{ type: 'Red', amount: 13 }], 7)).toMatchObject({ status: 'spun' });
    expect(await balanceOf(db, id)).toBe(1013);
  });
});
