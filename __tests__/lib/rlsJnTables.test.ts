import { readFileSync } from 'fs';
import { join } from 'path';
import type { PGlite, Transaction } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scratchDatabase, signUp } from '../helpers/scratchDatabase';

// "RLS, JN": every table JN created has row level security on, so the public
// anon key (which ships to every browser) and a user logged in to Supabase
// Auth read and write nothing in them. Only the poker server and the API
// routes, which use the service role, reach them. Run on the real schema
// (PGlite, in memory), with the table permissions Supabase gives the anon
// and authenticated roles on a new table.

const SUPABASE = join(__dirname, '../../supabase');
const MIGRATION = readFileSync(join(SUPABASE, 'migrations/2026-12-06_rls_jn_tables.sql'), 'utf8');
const SCHEMA = readFileSync(join(SUPABASE, 'schema.sql'), 'utf8');

/** Turned on by this change. */
const RECORDED = ['poker_tables', 'poker_removal_notices'];
/** The other tables JN created, which turned it on when they were added. */
const CREATED_WITH_IT = ['poker_seats', 'poker_server_lease', 'player_characters', 'player_auth_links'];
const TABLES = [...RECORDED, ...CREATED_WITH_IT];

let db: PGlite;

async function asRole<T>(role: 'anon' | 'authenticated', run: (tx: Transaction) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.exec(`SET LOCAL ROLE ${role}`);
    return run(tx);
  });
}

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
  await db.exec(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${RECORDED.join(', ')} TO anon, authenticated;`);
  await db.exec('GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;');

  // schema.sql seeds the lobby's tables; a player removed from one gets a notice.
  const id = await signUp(db, 'Alice', 'alicerlsjn');
  await db.query(
    "INSERT INTO poker_removal_notices (player_id, table_id, removal_reason) SELECT $1, table_id, 'Disconnection timeout' FROM poker_tables LIMIT 1",
    [id],
  );
}, 30_000);

afterAll(async () => {
  await db?.close();
});

describe("Row level security on JN's tables (RLS, JN)", () => {
  it('is on for every one of them in a database built from schema.sql', async () => {
    for (const table of TABLES) expect(await rlsOn(table), table).toBe(true);
  });

  it('lets a visitor with the anon key, or a Supabase Auth user, read nothing, though the tables have rows', async () => {
    for (const table of RECORDED) {
      expect(await rowsAsServer(table), table).toBeGreaterThan(0);
      for (const role of ['anon', 'authenticated'] as const) {
        const { rows } = await asRole(role, (tx) => tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`));
        expect(rows[0].n, `${role} ${table}`).toBe(0);
      }
    }
  });

  it('refuses a visitor who tries to change the blinds, delete a table or plant a notice', async () => {
    const before = await rowsAsServer('poker_tables');
    await asRole('anon', (tx) => tx.exec('UPDATE poker_tables SET big_blind = 1000000'));
    await asRole('anon', (tx) => tx.exec('DELETE FROM poker_tables'));
    await asRole('anon', (tx) => tx.exec('DELETE FROM poker_removal_notices'));
    expect(await rowsAsServer('poker_tables')).toBe(before);
    expect(await rowsAsServer('poker_removal_notices')).toBe(1);
    expect((await db.query<{ n: number }>('SELECT count(*)::int AS n FROM poker_tables WHERE big_blind = 1000000')).rows[0].n).toBe(0);

    const id = (await db.query<{ player_id: number }>('SELECT player_id FROM players LIMIT 1')).rows[0].player_id;
    const plant = asRole('anon', (tx) =>
      tx.query("INSERT INTO poker_removal_notices (player_id, removal_reason) VALUES ($1, 'Consecutive turn timeouts')", [id]),
    );
    await expect(plant).rejects.toThrow(/row-level security/);
  });

  it('is what stops them: with it off, the same visitor reads the table', async () => {
    await db.exec('ALTER TABLE poker_tables DISABLE ROW LEVEL SECURITY');
    try {
      const { rows } = await asRole('anon', (tx) => tx.query<{ n: number }>('SELECT count(*)::int AS n FROM poker_tables'));
      expect(rows[0].n).toBeGreaterThan(0);
    } finally {
      await db.exec('ALTER TABLE poker_tables ENABLE ROW LEVEL SECURITY');
    }
  });

  it('is turned on by the migration in a database that had it off, and the migration can run twice', async () => {
    for (const table of RECORDED) await db.exec(`ALTER TABLE ${table} DISABLE ROW LEVEL SECURITY`);
    await db.exec(MIGRATION);
    await db.exec(MIGRATION);
    for (const table of RECORDED) expect(await rlsOn(table), table).toBe(true);
  });

  it('names the same tables in the migration and in schema.sql', () => {
    const enabled = (sql: string) => [...sql.matchAll(/^ALTER TABLE (\w+)\s+ENABLE ROW LEVEL SECURITY;/gm)].map((m) => m[1]);
    expect(enabled(MIGRATION).sort()).toEqual([...RECORDED].sort());
    for (const table of TABLES) expect(enabled(SCHEMA), table).toContain(table);
  });
});
