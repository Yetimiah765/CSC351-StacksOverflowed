import { readFileSync } from 'fs';
import { join } from 'path';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { balanceOf, call, scratchDatabase, signUp } from '../helpers/scratchDatabase';

// SRS-306.1/306.2 (revised 2026-12-08): a slot spin may bet any whole number
// of coins of at least 1, up to the balance (SRS-306.3), not only the quick
// picks in slot_bet_amounts. Runs the real fn_spin_slots on PGlite.

const MIGRATION = join(__dirname, '../../supabase/migrations/2026-12-08_slots_any_bet.sql');

interface Spin {
  status: string;
  bet?: number;
  payout?: number;
  balance?: number;
}

// Rolls: 0 is Cherry, 12 Lemon, 20 Orange, 26 Bell (see SYMBOL_WEIGHTS).
const LOSE = [0, 12, 20];
const BELLS = [26, 26, 26];

describe('slot spins of any bet amount (SRS-306.1, SRS-306.2)', () => {
  let db: PGlite;

  beforeAll(async () => {
    db = await scratchDatabase();
  });

  const spin = (playerId: number, bet: number, rolls: number[]) =>
    call<Spin>(db, 'fn_spin_slots($1, $2, $3::int[])', [playerId, bet, rolls]);

  it('spins a bet that is none of the quick picks, and settles it on that bet', async () => {
    const id = await signUp(db, 'Odd', 'odd306');
    expect(await spin(id, 7, LOSE)).toMatchObject({ status: 'spun', bet: 7, payout: 0, balance: 993 });
    expect(await spin(id, 13, BELLS)).toMatchObject({ status: 'spun', bet: 13, payout: 650, balance: 993 - 13 + 650 });
    const { rows } = await db.query<{ bet_amount: number }>(
      'SELECT bet_amount FROM slot_spins WHERE player_id = $1 ORDER BY spin_id',
      [id],
    );
    expect(rows.map((row) => row.bet_amount)).toEqual([7, 13]);
  });

  it('takes a bet of 1 coin, and one of the whole balance', async () => {
    const id = await signUp(db, 'Edge', 'edge306');
    expect(await spin(id, 1, LOSE)).toMatchObject({ status: 'spun', balance: 999 });
    expect(await spin(id, 999, LOSE)).toMatchObject({ status: 'spun', balance: 0 });
  });

  it('refuses a bet under 1 coin, or over the balance (SRS-306.3), and changes nothing', async () => {
    const id = await signUp(db, 'Nope', 'nope306');
    expect((await spin(id, 0, LOSE)).status).toBe('invalid_bet');
    expect((await spin(id, -10, LOSE)).status).toBe('invalid_bet');
    expect((await spin(id, 1001, LOSE)).status).toBe('insufficient_balance');
    expect(await balanceOf(db, id)).toBe(1000);
  });

  it('never records a spin with a bet under 1 coin', async () => {
    const id = await signUp(db, 'Row', 'row306');
    await expect(
      db.query("INSERT INTO slot_spins (player_id, bet_amount, reel_1, reel_2, reel_3) VALUES ($1, 0, 'Bell', 'Bell', 'Bell')", [id]),
    ).rejects.toThrow();
  });

  it('has a migration that can run again on a database already up to date', async () => {
    const sql = readFileSync(MIGRATION, 'utf8').replace(/NOTIFY[^;]*;/, '');
    await db.exec(sql);
    await db.exec(sql);
    const id = await signUp(db, 'Again', 'again306');
    expect(await spin(id, 7, LOSE)).toMatchObject({ status: 'spun', balance: 993 });
  });
});
