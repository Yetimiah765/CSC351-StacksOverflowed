import type { PGlite } from '@electric-sql/pglite';
import { call } from './scratchDatabase';

// Spins and results for the tests of roulette's and slots' money won and
// lost (SRS-117, SRS-118), on a scratchDatabase().

export type Row = { game_code: string; money_won: number; money_lost: number };

export async function statsOf(db: PGlite, playerId: number): Promise<Row[]> {
  const { rows } = await db.query<{ game_code: string; money_won: string; money_lost: string }>(
    'SELECT game_code, money_won, money_lost FROM player_game_stats WHERE player_id = $1 ORDER BY game_code',
    [playerId],
  );
  return rows.map((row) => ({ game_code: row.game_code, money_won: Number(row.money_won), money_lost: Number(row.money_lost) }));
}

export const roulette = (db: PGlite, playerId: number, bets: { type: string; number?: number; amount: number }[], winningNumber: number) =>
  call<{ status: string; staked?: number; returned?: number }>(db, 'fn_spin_roulette($1, $2::jsonb, $3)', [playerId, JSON.stringify(bets), winningNumber]);

// Rolls 0-9 are Cherry, 10-17 Lemon, 18-23 Orange, 24-27 Bell, 28-30 Bar, 31 Seven (lib/slots.ts).
export const slots = (db: PGlite, playerId: number, bet: number, rolls: [number, number, number]) =>
  call<{ status: string; payout?: number }>(db, 'fn_spin_slots($1, $2, $3::int[])', [playerId, bet, rolls]);
