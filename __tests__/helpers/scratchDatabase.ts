import { readFileSync } from 'fs';
import { join } from 'path';
import { PGlite } from '@electric-sql/pglite';

// A whole database built from supabase/schema.sql on PGlite (Postgres running
// in memory), so a test can run the real SQL functions against the real
// tables, constraints and cascades without touching the shared Supabase
// project. The few parts of Supabase that schema.sql relies on (its roles,
// auth.users and auth.uid()) are stubbed in first.

const SCHEMA = join(__dirname, '../../supabase/schema.sql');

export async function scratchDatabase(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users (id uuid PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
  `);
  await db.exec(readFileSync(SCHEMA, 'utf8'));
  return db;
}

/** Signs a player up the way the sign-up route does: a players row (1,000
 * coins and the default cosmetics, from the table's default and trigger),
 * then their username. Returns the new player's id. */
export async function signUp(db: PGlite, firstName: string, username: string): Promise<number> {
  const { rows } = await db.query<{ player_id: number }>(
    `INSERT INTO players (first_name, last_name, birthday, password_hash)
     VALUES ($1, 'Tester', '1990-01-15', 'not-a-real-hash') RETURNING player_id`,
    [firstName],
  );
  const id = rows[0].player_id;
  await db.query('INSERT INTO usernames (player_id, username) VALUES ($1, $2)', [id, username]);
  return id;
}

/** Deletes an account the way DELETE /api/profile does, through fn_delete_account. */
export async function deleteAccount(db: PGlite, playerId: number): Promise<{ status: string; table_key?: string }> {
  const { rows } = await db.query<{ result: { status: string; table_key?: string } }>(
    'SELECT fn_delete_account($1) AS result',
    [playerId],
  );
  return rows[0].result;
}

/** Calls one of the database's fn_* functions that returns JSONB, and gives back its result. */
export async function call<T = Record<string, unknown>>(db: PGlite, sql: string, params: unknown[] = []): Promise<T> {
  const { rows } = await db.query<{ result: T }>(`SELECT ${sql} AS result`, params);
  return rows[0].result;
}

export async function balanceOf(db: PGlite, playerId: number): Promise<number | null> {
  const { rows } = await db.query<{ balance: string }>('SELECT balance FROM players WHERE player_id = $1', [playerId]);
  return rows.length ? Number(rows[0].balance) : null;
}

/** For every table with a column that refers to players, how many rows
 * belong to the player. Found from the database's own foreign keys, so a
 * table added later is counted too. */
export async function rowsBelongingTo(db: PGlite, playerId: number): Promise<Record<string, number>> {
  const { rows: references } = await db.query<{ tbl: string; col: string }>(`
    SELECT c.conrelid::regclass::text AS tbl, a.attname AS col
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
     WHERE c.contype = 'f' AND c.confrelid = 'public.players'::regclass
     ORDER BY 1, 2`);
  const counts: Record<string, number> = {};
  for (const { tbl, col } of references) {
    const { rows } = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${tbl} WHERE ${col} = $1`, [playerId]);
    counts[`${tbl}.${col}`] = rows[0].n;
  }
  counts['players.player_id'] = (
    await db.query<{ n: number }>('SELECT count(*)::int AS n FROM players WHERE player_id = $1', [playerId])
  ).rows[0].n;
  return counts;
}

/** An upcoming game with an open moneyline market. Returns the home side's
 * betting option and its odds, ready for fn_place_wager. */
export async function upcomingGame(db: PGlite): Promise<{ optionId: number; odds: string }> {
  const { rows } = await db.query<{ option_id: number; decimal_odds: string }>(`
    WITH sport AS (INSERT INTO sports (sport_name) VALUES ('Test sport ' || gen_random_uuid()) RETURNING sport_id),
         league AS (INSERT INTO leagues (sport_id, league_name) SELECT sport_id, 'Test league' FROM sport RETURNING league_id),
         home AS (INSERT INTO teams (league_id, team_name) SELECT league_id, 'Home' FROM league RETURNING team_id, league_id),
         away AS (INSERT INTO teams (league_id, team_name) SELECT league_id, 'Away' FROM league RETURNING team_id),
         event AS (INSERT INTO sports_events (league_id, home_team_id, away_team_id, start_time)
                   SELECT home.league_id, home.team_id, away.team_id, now() + interval '2 days' FROM home, away
                   RETURNING event_id, home_team_id),
         market AS (INSERT INTO betting_markets (event_id, market_type_code) SELECT event_id, 'moneyline' FROM event RETURNING market_id)
    INSERT INTO betting_options (market_id, option_label, winning_condition, team_id, decimal_odds)
    SELECT market.market_id, 'Home', 'Home wins', event.home_team_id, 2.5 FROM market, event
    RETURNING option_id, decimal_odds`);
  return { optionId: rows[0].option_id, odds: rows[0].decimal_odds };
}

/** A blackjack round in play, as POST /api/blackjack/deal leaves it: the bet
 * taken from the balance and the round's cards and deck in round_state. */
export async function blackjackRoundInPlay(db: PGlite, playerId: number, bet: number): Promise<number> {
  await db.query('UPDATE players SET balance = balance - $2 WHERE player_id = $1', [playerId, bet]);
  const state = { bet, state: { hands: [{ cards: ['Ts', '6h'], doubled: false, fromSplit: false, done: false }], active: 0, step: 0, dealerCards: ['9c', 'Kd'], deck: ['2s', '3s'] } };
  const { rows } = await db.query<{ hand_id: number }>(
    'INSERT INTO blackjack_hands (player_id, bet_amount, round_state) VALUES ($1, $2, $3) RETURNING hand_id',
    [playerId, bet, JSON.stringify(state)],
  );
  return rows[0].hand_id;
}
