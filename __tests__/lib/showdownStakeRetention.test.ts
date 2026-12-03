import { readFileSync } from 'fs';
import { join } from 'path';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { balanceOf, call, deleteAccount, scratchDatabase, signUp } from '../helpers/scratchDatabase';

// SRS-106.11: when an account with an unsettled Showdown entry is deleted,
// its stake stays in the pool, and when the Showdown settles the whole pool
// is shared among the remaining players who backed the winning team, the
// deleted account paid nothing; if no remaining player backed the winner,
// the remaining players get their stakes back. Run on the real schema
// (PGlite): fn_join_showdown, fn_delete_account and fn_settle_showdown.

type Entry = { player_id: number | null; team_id: number; amount: number; payout: number | null };

describe('A deleted account\'s Showdown stake stays in the pool (SRS-106.11)', () => {
  let db: PGlite;
  let n = 0;
  beforeAll(async () => {
    db = await scratchDatabase();
  }, 30_000);

  /** A Showdown on an upcoming game, open to join. */
  async function showdown() {
    const tag = ++n;
    const { rows: [event] } = await db.query<{ event_id: number; home: number; away: number }>(`
      WITH sport AS (INSERT INTO sports (sport_name) VALUES ('Sport ${tag}') RETURNING sport_id),
           league AS (INSERT INTO leagues (sport_id, league_name) SELECT sport_id, 'League' FROM sport RETURNING league_id),
           home AS (INSERT INTO teams (league_id, team_name) SELECT league_id, 'Home ${tag}' FROM league RETURNING team_id, league_id),
           away AS (INSERT INTO teams (league_id, team_name) SELECT league_id, 'Away ${tag}' FROM league RETURNING team_id)
      INSERT INTO sports_events (league_id, home_team_id, away_team_id, start_time)
      SELECT home.league_id, home.team_id, away.team_id, now() + interval '2 days' FROM home, away
      RETURNING event_id, home_team_id AS home, away_team_id AS away`);
    const { rows: [bet] } = await db.query<{ public_bet_id: number }>('INSERT INTO public_bets (event_id) VALUES ($1) RETURNING public_bet_id', [event.event_id]);
    return { id: bet.public_bet_id, home: event.home, away: event.away };
  }
  const player = async (name: string) => signUp(db, 'Show', `${name.slice(0, 6)}${String(++n).padStart(4, '0')}`);
  const enter = async (playerId: number, bet: number, team: number, amount: number) =>
    expect(await call(db, 'fn_join_showdown($1, $2, $3, $4)', [playerId, bet, team, amount])).toMatchObject({ status: expect.stringMatching(/^(joined|topped_up|ok)/) });
  const entries = async (bet: number) =>
    (await db.query<Entry>('SELECT player_id, team_id, amount::int AS amount, payout::int AS payout FROM public_bet_entries WHERE public_bet_id = $1 ORDER BY entry_id', [bet])).rows;
  const won = async (playerId: number) =>
    (await db.query<{ won: number; lost: number }>("SELECT money_won::int AS won, money_lost::int AS lost FROM player_game_stats WHERE player_id = $1 AND game_code = 'sports_betting'", [playerId])).rows[0] ?? null;

  it('keeps the stake in the pool, with no player, when the account is deleted', async () => {
    const s = await showdown();
    const a = await player('keepa');
    const b = await player('keepb');
    const d = await player('keepd');
    await enter(a, s.id, s.home, 100);
    await enter(b, s.id, s.home, 150);
    await enter(d, s.id, s.away, 75);
    expect(await deleteAccount(db, b)).toEqual({ status: 'deleted' });
    // A second deleted account on the same Showdown keeps its stake too.
    expect(await deleteAccount(db, d)).toEqual({ status: 'deleted' });
    expect(await entries(s.id)).toEqual([
      { player_id: a, team_id: s.home, amount: 100, payout: null },
      { player_id: null, team_id: s.home, amount: 150, payout: null },
      { player_id: null, team_id: s.away, amount: 75, payout: null },
    ]);
  });

  it('shares the whole pool among the remaining winners, paying the deleted account nothing', async () => {
    const s = await showdown();
    const a = await player('wina');
    const b = await player('winb');
    const c = await player('winc');
    await enter(a, s.id, s.home, 100); // stays
    await enter(b, s.id, s.home, 100); // deleted
    await enter(c, s.id, s.away, 200); // loses
    await deleteAccount(db, b);

    expect(await call(db, 'fn_settle_showdown($1, $2)', [s.id, s.home])).toEqual({ status: 'settled', outcome: 'Settled', pool: 400, entries: 3, forfeited: 1 });
    // The whole 400-coin pool, the deleted 100 included, to the one remaining winner.
    expect(await entries(s.id)).toEqual([
      { player_id: a, team_id: s.home, amount: 100, payout: 400 },
      { player_id: null, team_id: s.home, amount: 100, payout: 0 },
      { player_id: c, team_id: s.away, amount: 200, payout: 0 },
    ]);
    expect(await balanceOf(db, a)).toBe(1000 - 100 + 400);
    expect(await balanceOf(db, c)).toBe(1000 - 200);
    expect(await won(a)).toEqual({ won: 300, lost: 0 });
    expect(await won(c)).toEqual({ won: 0, lost: 200 });
  });

  it('shares it in proportion to what each remaining winner staked, the odd coin to the largest', async () => {
    const s = await showdown();
    const [a, b, gone, c] = [await player('pa'), await player('pb'), await player('pgone'), await player('pc')];
    await enter(a, s.id, s.away, 100);
    await enter(b, s.id, s.away, 200);
    await enter(gone, s.id, s.home, 300); // a losing side's stake, from a deleted account
    await enter(c, s.id, s.home, 100);
    await deleteAccount(db, gone);
    await call(db, 'fn_settle_showdown($1, $2)', [s.id, s.away]);
    // Pool 700 over 300 staked by the remaining winners: 233 and 466, the odd coin to the 200.
    const paid = await entries(s.id);
    expect(paid.find((e) => e.player_id === a)?.payout).toBe(233);
    expect(paid.find((e) => e.player_id === b)?.payout).toBe(467);
    expect(paid.reduce((sum, e) => sum + (e.payout ?? 0), 0)).toBe(700);
  });

  it('gives the remaining players their stakes back if only a deleted account backed the winner', async () => {
    const s = await showdown();
    const gone = await player('onlywin');
    const c = await player('loser');
    await enter(gone, s.id, s.home, 100);
    await enter(c, s.id, s.away, 200);
    await deleteAccount(db, gone);
    expect(await call(db, 'fn_settle_showdown($1, $2)', [s.id, s.home])).toMatchObject({ outcome: 'Refunded', pool: 300, forfeited: 1 });
    expect(await entries(s.id)).toEqual([
      { player_id: null, team_id: s.home, amount: 100, payout: 0 },
      { player_id: c, team_id: s.away, amount: 200, payout: 200 },
    ]);
    expect(await balanceOf(db, c)).toBe(1000);
    // A refund is no win or loss.
    expect(await won(c)).toBeNull();
  });

  it('refunds only the remaining players when the game has no winner', async () => {
    const s = await showdown();
    const a = await player('cana');
    const gone = await player('cangone');
    await enter(a, s.id, s.home, 100);
    await enter(gone, s.id, s.away, 100);
    await deleteAccount(db, gone);
    await call(db, 'fn_settle_showdown($1, NULL)', [s.id]);
    expect((await entries(s.id)).map((e) => e.payout)).toEqual([100, 0]);
    expect(await balanceOf(db, a)).toBe(1000);
  });

  it('settles as before when no account was deleted', async () => {
    const s = await showdown();
    const a = await player('norma');
    const c = await player('normc');
    await enter(a, s.id, s.home, 100);
    await enter(c, s.id, s.away, 300);
    expect(await call(db, 'fn_settle_showdown($1, $2)', [s.id, s.home])).toEqual({ status: 'settled', outcome: 'Settled', pool: 400, entries: 2, forfeited: 0 });
    expect((await entries(s.id)).map((e) => e.payout)).toEqual([400, 0]);
  });

  it('still deletes a deleted account\'s settled entries with it (SRS-106.3)', async () => {
    const settled = await showdown();
    const open = await showdown();
    const a = await player('hista');
    const other = await player('histo');
    await enter(a, settled.id, settled.home, 100);
    await enter(other, settled.id, settled.away, 100);
    await call(db, 'fn_settle_showdown($1, $2)', [settled.id, settled.home]);
    await enter(a, open.id, open.away, 50);
    await deleteAccount(db, a);
    // The settled Showdown's entry went with the account; the open one stayed, with no player.
    expect((await entries(settled.id)).map((e) => e.player_id)).toEqual([other]);
    expect(await entries(open.id)).toEqual([{ player_id: null, team_id: open.away, amount: 50, payout: null }]);
  });

  it('is the same in the migration as in schema.sql, and only the server may call either function', () => {
    const read = (path: string) => readFileSync(join(__dirname, '../..', path), 'utf8');
    const migration = read('supabase/migrations/2026-12-02_showdown_stake_retention.sql');
    const schema = read('supabase/schema.sql');
    const body = (sql: string, name: string) => sql.slice(sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`), sql.indexOf('\n$$;', sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`)));
    for (const name of ['fn_settle_showdown', 'fn_delete_account']) expect(body(migration, name), name).toBe(body(schema, name));
    expect(migration).toContain('ALTER TABLE public_bet_entries ALTER COLUMN player_id DROP NOT NULL;');
    expect(migration).toMatch(/FOREIGN KEY \(player_id\) REFERENCES players\(player_id\) ON DELETE SET NULL;/);
    expect(migration).toContain("EXECUTE 'GRANT EXECUTE ON FUNCTION fn_settle_showdown(INTEGER, INTEGER) TO service_role';");
    expect(migration).toContain("EXECUTE 'GRANT EXECUTE ON FUNCTION fn_delete_account(INTEGER) TO service_role';");
  });
});
