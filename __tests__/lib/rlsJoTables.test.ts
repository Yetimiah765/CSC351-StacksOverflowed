import { readFileSync } from 'fs';
import { join } from 'path';
import type { PGlite, Transaction } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, scratchDatabase, signUp } from '../helpers/scratchDatabase';

// "RLS, JO, Row level security on my tables": the login, profile, cosmetics,
// shop and statistics tables have row level security on with no policies,
// so the public anon key (which ships to every browser) and a user logged in
// to Supabase Auth read and write nothing in them. Only the app's server
// routes, which use the service role, reach them. Run on the real schema
// (PGlite, in memory), with the table permissions Supabase gives the anon
// and authenticated roles on a new table.

const SUPABASE = join(__dirname, '../../supabase');
const MIGRATION = readFileSync(join(SUPABASE, 'migrations/2026-12-02_rls_jo_tables.sql'), 'utf8');
const SCHEMA = readFileSync(join(SUPABASE, 'schema.sql'), 'utf8');

/** Turned on by this change. */
const RECORDED = [
  'daily_login_box_claims',
  'usernames',
  'player_sessions',
  'cosmetics',
  'player_cosmetics',
  'player_equipped_cosmetics',
  'blind_boxes',
  'blind_box_rewards',
  'blind_box_purchases',
  'player_game_stats',
];
/** The other tables JO created, which turned it on when they were added. */
const CREATED_WITH_IT = ['fountain_wishes', 'login_attempts'];
const TABLES = [...RECORDED, ...CREATED_WITH_IT];

let db: PGlite;

async function asRole<T>(role: 'anon' | 'authenticated', run: (tx: Transaction) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.exec(`SET LOCAL ROLE ${role}`);
    return run(tx);
  });
}

/** What is really in a table (the test's own superuser bypasses row level security). */
async function rowsAsServer(table: string): Promise<number> {
  const { rows } = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`);
  return rows[0].n;
}

async function rlsOn(table: string): Promise<boolean> {
  const { rows } = await db.query<{ on: boolean }>(
    "SELECT relrowsecurity AS on FROM pg_class WHERE relname = $1 AND relnamespace = 'public'::regnamespace",
    [table],
  );
  return rows[0]?.on ?? false;
}

beforeAll(async () => {
  db = await scratchDatabase();
  // What Supabase grants both roles on every new table; row level security is what stops them.
  await db.exec(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${TABLES.join(', ')} TO anon, authenticated;`);
  await db.exec('GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;');

  // A player with a row in every table: sign-up gives the username and the
  // default cosmetics, then a login, a Daily Login Box, a blind box, a wish,
  // a wrong password and a game's result.
  const id = await signUp(db, 'Alice', 'alicerls01');
  await db.query("INSERT INTO player_sessions (player_id, token_hash) VALUES ($1, 'session-hash')", [id]);
  expect(await call(db, 'fn_open_daily_login_box($1, 250)', [id])).toMatchObject({ status: 'opened' });
  const box = (await db.query<{ box_id: number }>('SELECT box_id FROM blind_boxes WHERE available_from IS NULL ORDER BY box_id LIMIT 1')).rows[0].box_id;
  expect(await call(db, 'fn_buy_blind_box($1, $2, 5000, 0)', [id, box])).toMatchObject({ status: 'opened' });
  expect(await call(db, 'fn_make_wish($1, 2)', [id])).toMatchObject({ status: 'wished' });
  await db.query("INSERT INTO login_attempts (player_id, failures) VALUES ($1, 2)", [id]);
  await db.query("INSERT INTO player_game_stats (player_id, game_code, money_won) VALUES ($1, 'slots', 40)", [id]);
}, 30_000);

afterAll(async () => {
  await db?.close();
});

describe('Row level security on JO\'s tables (RLS, JO)', () => {
  it('is on for every one of them, with no policies, in a database built from schema.sql', async () => {
    for (const table of TABLES) expect(await rlsOn(table), table).toBe(true);
    const { rows } = await db.query<{ tablename: string }>('SELECT tablename FROM pg_policies WHERE tablename = ANY($1)', [TABLES]);
    expect(rows).toEqual([]);
  });

  it('lets a visitor with only the anon key read nothing, though every table has rows', async () => {
    for (const table of TABLES) {
      expect(await rowsAsServer(table), table).toBeGreaterThan(0);
      const { rows } = await asRole('anon', (tx) => tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`));
      expect(rows[0].n, table).toBe(0);
    }
  });

  it('lets a user logged in to Supabase Auth read nothing either', async () => {
    for (const table of TABLES) {
      const { rows } = await asRole('authenticated', (tx) => tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`));
      expect(rows[0].n, table).toBe(0);
    }
  });

  it('lets neither of them delete anything', async () => {
    for (const role of ['anon', 'authenticated'] as const) {
      for (const table of TABLES) {
        const before = await rowsAsServer(table);
        await asRole(role, (tx) => tx.exec(`DELETE FROM ${table}`));
        expect(await rowsAsServer(table), `${role} ${table}`).toBe(before);
      }
    }
  });

  it('refuses a visitor who tries to give a player coins won, a cosmetic or a free blind box', async () => {
    const id = (await db.query<{ player_id: number }>("SELECT player_id FROM usernames WHERE username = 'alicerls01'")).rows[0].player_id;
    const holo = (await db.query<{ cosmetic_id: number }>('SELECT cosmetic_id FROM cosmetics WHERE is_holographic ORDER BY cosmetic_id LIMIT 1')).rows[0].cosmetic_id;
    const attacks = [
      ["INSERT INTO player_game_stats (player_id, game_code, money_won) VALUES ($1, 'roulette', 1000000)", [id]],
      ['INSERT INTO player_cosmetics (player_id, cosmetic_id) VALUES ($1, $2)', [id, holo]],
      ["INSERT INTO usernames (player_id, username) VALUES ($1, 'stolenname')", [id]],
      ["UPDATE blind_boxes SET price = 0", []],
    ] as const;
    for (const [sql, params] of attacks) {
      const run = asRole('anon', async (tx) => {
        const result = await tx.query(sql, [...params]);
        // An update that row level security hides every row from changes nothing.
        if (result.affectedRows === 0) throw new Error('row-level security: nothing changed');
      });
      await expect(run, sql).rejects.toThrow(/row-level security/);
    }
    expect((await db.query('SELECT 1 FROM player_cosmetics WHERE player_id = $1 AND cosmetic_id = $2', [id, holo])).rows).toEqual([]);
    expect((await db.query<{ n: number }>('SELECT count(*)::int AS n FROM blind_boxes WHERE price = 0')).rows[0].n).toBe(0);
  });

  it('is what stops them: with it off, the same visitor reads the table', async () => {
    // The control: proves the permissions above really let the roles in, so
    // the 0 rows come from row level security.
    await db.exec('ALTER TABLE usernames DISABLE ROW LEVEL SECURITY');
    try {
      const { rows } = await asRole('anon', (tx) => tx.query<{ n: number }>('SELECT count(*)::int AS n FROM usernames'));
      expect(rows[0].n).toBeGreaterThan(0);
    } finally {
      await db.exec('ALTER TABLE usernames ENABLE ROW LEVEL SECURITY');
    }
  });

  it('is turned on by the migration in a database that had it off, and the migration can run twice', async () => {
    for (const table of RECORDED) await db.exec(`ALTER TABLE ${table} DISABLE ROW LEVEL SECURITY`);
    await db.exec(MIGRATION);
    await db.exec(MIGRATION);
    for (const table of TABLES) expect(await rlsOn(table), table).toBe(true);
  });

  it('names the same tables in the migration and in schema.sql', () => {
    const enabled = (sql: string) =>
      [...sql.matchAll(/^ALTER TABLE (\w+)\s+ENABLE ROW LEVEL SECURITY;/gm)].map((m) => m[1]);
    expect(enabled(MIGRATION).sort()).toEqual([...RECORDED].sort());
    for (const table of TABLES) expect(enabled(SCHEMA), table).toContain(table);
  });
});
