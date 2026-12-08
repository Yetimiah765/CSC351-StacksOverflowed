import { readFileSync } from 'fs';
import { join } from 'path';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { GAMES } from '../../lib/games';
import { roulette, slots, statsOf } from '../helpers/gameResults';
import { balanceOf, call, scratchDatabase, signUp } from '../helpers/scratchDatabase';

// SRS-118.1: virtual-currency profit is tracked separately for each game.
// Sports betting, blackjack and poker already kept theirs; roulette and
// slots now do too: fn_spin_roulette() and fn_spin_slots() add each spin's
// result to the player's row for that game in player_game_stats, in the same
// transaction as the spin (migration 2026-12-01_roulette_slots_results.sql).
// Run against the real schema on PGlite.

const MIGRATIONS = join(__dirname, '../../supabase/migrations');
/** A function as it was before this change, from the migration that made it, under another name. */
function before(file: string, name: string): string {
  const sql = readFileSync(join(MIGRATIONS, file), 'utf8');
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`);
  const end = sql.indexOf('\n$$;', start) + '\n$$;'.length;
  return sql.slice(start, end).replace(`FUNCTION ${name}(`, `FUNCTION ${name}_before(`);
}

describe('Roulette and slots keep their winnings in their own rows (SRS-118.1)', () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await scratchDatabase();
  }, 30_000);

  it('adds a roulette win to the player\'s roulette row', async () => {
    const id = await signUp(db, 'Ruby', 'ruby1181');
    expect(await roulette(db, id, [{ type: 'Red', amount: 100 }], 1)).toMatchObject({ status: 'spun', staked: 100, returned: 200 });
    expect(await statsOf(db, id)).toEqual([{ game_code: 'roulette', money_won: 100, money_lost: 0 }]);
  });

  it('adds a slots win to the player\'s slots row', async () => {
    const id = await signUp(db, 'Sly', 'sly11811');
    // Three cherries pay 6 times the bet.
    expect(await slots(db, id, 10, [0, 0, 0])).toMatchObject({ status: 'spun', payout: 60 });
    expect(await statsOf(db, id)).toEqual([{ game_code: 'slots', money_won: 50, money_lost: 0 }]);
  });

  it('keeps each game apart, and adds up spin after spin in the same row', async () => {
    const id = await signUp(db, 'Both', 'both1181');
    await roulette(db, id, [{ type: 'Dozen1', amount: 20 }], 5); // pays 60 on 20: +40
    await roulette(db, id, [{ type: 'Number', number: 7, amount: 10 }], 7); // pays 360 on 10: +350
    await slots(db, id, 25, [0, 0, 31]); // two cherries pay 4 times: +75
    expect(await statsOf(db, id)).toEqual([
      { game_code: 'roulette', money_won: 390, money_lost: 0 },
      { game_code: 'slots', money_won: 75, money_lost: 0 },
    ]);
  });

  it('records nothing for a spin that is refused', async () => {
    const id = await signUp(db, 'Nope', 'nope1181');
    expect((await roulette(db, id, [{ type: 'Red', amount: 5_000 }], 1)).status).not.toBe('spun');
    expect((await slots(db, id, 0, [0, 0, 0])).status).toBe('invalid_bet');
    expect((await slots(db, id, 100, [0, 0, 0])).status).toBe('spun');
    await db.query("UPDATE players SET balance = 0 WHERE player_id = $1", [id]);
    expect((await slots(db, id, 5, [0, 0, 0])).status).toBe('insufficient_balance');
    expect(await statsOf(db, id)).toEqual([{ game_code: 'slots', money_won: 500, money_lost: 0 }]);
  });

  it('changes nothing else: the same replies and balances as before, spin for spin', async () => {
    await db.exec(before('2026-10-19_roulette_spin.sql', 'fn_spin_roulette'));
    await db.exec(before('2026-11-02_slot_spin.sql', 'fn_spin_slots'));
    const now = await signUp(db, 'Now', 'now11811');
    const then = await signUp(db, 'Then', 'then1181');
    const rouletteSpins: [object[], number][] = [
      [[{ type: 'Red', amount: 100 }], 1],
      [[{ type: 'Number', number: 0, amount: 10 }, { type: 'Odd', amount: 40 }], 0],
      [[{ type: 'Column2', amount: 30 }, { type: 'High', amount: 20 }], 26],
    ];
    const slotSpins: [number, [number, number, number]][] = [
      [10, [31, 31, 31]],
      [50, [0, 12, 31]],
      [5, [0, 0, 20]],
    ];
    const strip = (reply: Record<string, unknown>) => ({ ...reply, spin_id: undefined });
    for (const [bets, n] of rouletteSpins) {
      const after = await call(db, 'fn_spin_roulette($1, $2::jsonb, $3)', [now, JSON.stringify(bets), n]);
      const old = await call(db, 'fn_spin_roulette_before($1, $2::jsonb, $3)', [then, JSON.stringify(bets), n]);
      expect(strip(after)).toEqual(strip(old));
    }
    for (const [bet, rolls] of slotSpins) {
      const after = await call(db, 'fn_spin_slots($1, $2, $3::int[])', [now, bet, rolls]);
      const old = await call(db, 'fn_spin_slots_before($1, $2, $3::int[])', [then, bet, rolls]);
      expect(strip(after)).toEqual(strip(old));
    }
    expect(await balanceOf(db, now)).toBe(await balanceOf(db, then));
    // Only the new versions record results.
    expect(await statsOf(db, then)).toEqual([]);
    expect((await statsOf(db, now)).map((row) => row.game_code)).toEqual(['roulette', 'slots']);
  });

  it('is the same in the migration as in schema.sql, and only the server may call either function', () => {
    const read = (file: string) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
    const migration = read(join(MIGRATIONS, '2026-12-01_roulette_slots_results.sql'));
    // Both functions changed again on 2026-12-08 (slots: any whole-number bet,
    // SRS-306.1; roulette: no 500-coin limit, SRS-301.6 removed), so schema.sql
    // matches those migrations' versions of them, which keep the stats.
    const latest = {
      fn_spin_roulette: read(join(MIGRATIONS, '2026-12-08_roulette_bet_up_to_balance.sql')),
      fn_spin_slots: read(join(MIGRATIONS, '2026-12-08_slots_any_bet.sql')),
    };
    const schema = read(join(__dirname, '../../supabase/schema.sql'));
    for (const name of ['fn_spin_roulette', 'fn_spin_slots'] as const) {
      const body = (sql: string) => sql.slice(sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`), sql.indexOf('\n$$;', sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`)));
      expect(body(latest[name]), name).toBe(body(schema));
      expect(body(migration), name).toContain('INSERT INTO player_game_stats');
      expect(body(latest[name]), name).toContain('INSERT INTO player_game_stats');
    }
    expect(migration).toContain('REVOKE EXECUTE ON FUNCTION fn_spin_roulette(INTEGER, JSONB, INTEGER) FROM PUBLIC;');
    expect(migration).toContain('REVOKE EXECUTE ON FUNCTION fn_spin_slots(INTEGER, INTEGER, INTEGER[]) FROM PUBLIC;');
  });

  it('shows roulette and slots on the profile as recorded games', () => {
    expect(GAMES.find((game) => game.id === 'roulette')).toMatchObject({ statsCode: 'roulette', recordsResults: true });
    expect(GAMES.find((game) => game.id === 'slots')).toMatchObject({ statsCode: 'slots', recordsResults: true });
  });
});
