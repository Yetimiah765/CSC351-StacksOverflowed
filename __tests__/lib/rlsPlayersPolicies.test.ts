import { readFileSync } from 'fs';
import { join } from 'path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

// "RLS, JO, Secure the players table": checks supabase/rls-players.sql on a
// real Postgres engine (PGlite, in memory), so it needs no Supabase project
// and touches no shared data. The script's policies decide which rows a
// caller may touch, and its column permissions which parts of a row.
//
// The policies reach a player through player_auth_links and
// current_player_id() (from rls-poker-seats.sql). This test builds players,
// player_auth_links and current_player_id() from supabase/schema.sql, and
// copies the parts of Supabase they rely on: auth.users, the anon and
// authenticated roles, the table permissions Supabase gives them, and
// auth.uid(), which reads the caller's token.

const SUPABASE = join(__dirname, '../../supabase');
const schemaSql = readFileSync(join(SUPABASE, 'schema.sql'), 'utf8');

// Supabase Auth users: Alice and Bob are linked to their players, Carol to none.
const ALICE = '00000000-0000-0000-0000-00000000000a';
const BOB = '00000000-0000-0000-0000-00000000000b';
const CAROL = '00000000-0000-0000-0000-00000000000c';
const ALICE_ID = 1;
const BOB_ID = 2;
const NEW_ID = 3;

function fromSchema(pattern: RegExp, what: string): string {
  const sql = schemaSql.match(pattern)?.[0];
  if (!sql) throw new Error(`No ${what} in schema.sql`);
  return sql;
}

let db: PGlite;

/** Runs `sql` as a logged-in Supabase Auth user whose auth.uid() is `uid`. */
function asUser(uid: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx) => {
    await tx.exec('SET LOCAL ROLE authenticated');
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: uid, role: 'authenticated' })]);
    return tx.query(sql, params);
  });
}

/** Runs `sql` as a visitor who is not logged in (only the anon key). */
function asVisitor(sql: string, params: unknown[] = []) {
  return db.transaction(async (tx) => {
    await tx.exec('SET LOCAL ROLE anon');
    return tx.query(sql, params);
  });
}

/** What is really in the table (the test's own superuser bypasses RLS). */
async function rowAsAdmin(id: number) {
  const { rows } = await db.query<{ bio: string | null; balance: number; password_hash: string; account_status: string }>(
    'SELECT bio, balance, password_hash, account_status FROM players WHERE player_id = $1',
    [id],
  );
  return rows[0];
}

const INSERT_PLAYER = `
  INSERT INTO players (player_id, first_name, last_name, birthday, password_hash)
  VALUES ($1, 'Carol', 'Tester', '1990-01-15', 'not-a-real-hash')`;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE SCHEMA auth;
    GRANT USAGE ON SCHEMA auth TO anon, authenticated;
    CREATE TABLE auth.users (id uuid PRIMARY KEY);
    -- Supabase's auth.uid(): the "sub" claim of the caller's token, or NULL.
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT coalesce(
        nullif(current_setting('request.jwt.claim.sub', true), ''),
        (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
      )::uuid
    $$;
  `);
  await db.exec(fromSchema(/CREATE TABLE players \([\s\S]*?\n\);/, 'CREATE TABLE players'));
  await db.exec(fromSchema(/CREATE TABLE player_auth_links \([\s\S]*?\n\);/, 'CREATE TABLE player_auth_links'));
  await db.exec(fromSchema(/CREATE OR REPLACE FUNCTION current_player_id\(\)[\s\S]*?\n\$\$;/, 'current_player_id()'));
  // What Supabase grants both roles on a new table, before the script narrows it.
  await db.exec('GRANT SELECT, INSERT, UPDATE, DELETE ON players TO anon, authenticated;');
  await db.exec(readFileSync(join(SUPABASE, 'rls-players.sql'), 'utf8'));
  await db.exec(`INSERT INTO auth.users (id) VALUES ('${ALICE}'), ('${BOB}'), ('${CAROL}');`);
});

afterAll(async () => {
  await db?.close();
});

beforeEach(async () => {
  await db.exec(`
    TRUNCATE players CASCADE;
    INSERT INTO players (player_id, first_name, last_name, birthday, password_hash, balance, bio) VALUES
      (${ALICE_ID}, 'Alice', 'Tester', '1990-01-15', 'alice-hash', 1000, 'Alice''s bio'),
      (${BOB_ID},   'Bob',   'Tester', '1990-01-15', 'bob-hash',   1000, 'Bob''s bio');
    INSERT INTO player_auth_links (auth_user_id, player_id) VALUES
      ('${ALICE}', ${ALICE_ID}),
      ('${BOB}',   ${BOB_ID});
  `);
});

/** A script's statements, without comments, whitespace collapsed. */
function statements(sql: string): string[] {
  return sql
    .replace(/--.*$/gm, '')
    .split(';')
    .map((statement) => statement.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

describe('RLS on players (supabase/rls-players.sql)', () => {
  it('is built into schema.sql too, so a fresh database starts secure', () => {
    const schema = statements(schemaSql);
    // DROP POLICY IF EXISTS only makes the script re-runnable; schema.sql
    // recreates the table, so it has no old policies to drop.
    const missing = statements(readFileSync(join(SUPABASE, 'rls-players.sql'), 'utf8'))
      .filter((statement) => !statement.startsWith('DROP POLICY IF EXISTS'))
      .filter((statement) => !schema.includes(statement));
    expect(missing).toEqual([]);
  });

  it('turns RLS on, with one policy for each thing players may do and none for the rest', async () => {
    const { rows: rls } = await db.query<{ relrowsecurity: boolean }>(
      "SELECT relrowsecurity FROM pg_class WHERE relname = 'players'",
    );
    expect(rls[0].relrowsecurity).toBe(true);

    const { rows: policies } = await db.query<{ cmd: string; roles: string; qual: string | null; with_check: string | null }>(
      "SELECT cmd, roles::text, qual, with_check FROM pg_policies WHERE tablename = 'players' ORDER BY cmd",
    );
    // Only reading and changing: the server creates accounts (sign-up) and
    // deletes them (after the password check), so INSERT and DELETE have none.
    expect(policies.map((policy) => policy.cmd)).toEqual(['SELECT', 'UPDATE']);
    expect(policies.every((policy) => policy.roles === '{authenticated}')).toBe(true);
    const update = policies.find((policy) => policy.cmd === 'UPDATE')!;
    for (const rule of [update.qual, update.with_check]) {
      expect(rule).toContain('auth.uid()');
      expect(rule).toContain('current_player_id()');
    }
  });

  describe('SELECT', () => {
    it('a player can read their own row', async () => {
      const { rows } = await asUser(ALICE, 'SELECT first_name, balance FROM players WHERE player_id = $1', [ALICE_ID]);
      expect(rows).toEqual([{ first_name: 'Alice', balance: 1000 }]);
    });

    it("a player cannot read another player's row", async () => {
      const { rows } = await asUser(BOB, 'SELECT first_name, balance FROM players WHERE player_id = $1', [ALICE_ID]);
      expect(rows).toEqual([]);
    });

    it('a logged-in user with no linked player reads nothing', async () => {
      const { rows } = await asUser(CAROL, 'SELECT first_name FROM players');
      expect(rows).toEqual([]);
    });

    it('a player cannot read their own password hash', async () => {
      await expect(
        asUser(ALICE, 'SELECT password_hash FROM players WHERE player_id = $1', [ALICE_ID]),
      ).rejects.toThrow(/permission denied/);
    });

    it('a visitor who is not logged in cannot read any row', async () => {
      await expect(asVisitor('SELECT first_name FROM players')).rejects.toThrow(/permission denied/);
    });
  });

  describe('INSERT (accounts are created only by sign-up on the server)', () => {
    it('a logged-in user cannot create a player row', async () => {
      await expect(asUser(CAROL, INSERT_PLAYER, [NEW_ID])).rejects.toThrow(/permission denied/);
      expect(await rowAsAdmin(NEW_ID)).toBeUndefined();
    });

    it('a player cannot create a row for someone else', async () => {
      await expect(asUser(BOB, INSERT_PLAYER, [NEW_ID])).rejects.toThrow(/permission denied/);
      expect(await rowAsAdmin(NEW_ID)).toBeUndefined();
    });

    it('a visitor who is not logged in cannot create a row', async () => {
      await expect(asVisitor(INSERT_PLAYER, [NEW_ID])).rejects.toThrow(/permission denied/);
      expect(await rowAsAdmin(NEW_ID)).toBeUndefined();
    });
  });

  describe('UPDATE', () => {
    it('a player can change their own name, bio and photo', async () => {
      const { affectedRows } = await asUser(
        ALICE,
        "UPDATE players SET first_name = 'Alicia', bio = 'New bio', profile_photo = NULL WHERE player_id = $1",
        [ALICE_ID],
      );
      expect(affectedRows).toBe(1);
      expect((await rowAsAdmin(ALICE_ID)).bio).toBe('New bio');
    });

    it("a player cannot change another player's row", async () => {
      const { affectedRows } = await asUser(BOB, "UPDATE players SET bio = 'Hacked' WHERE player_id = $1", [ALICE_ID]);
      expect(affectedRows).toBe(0);
      expect((await rowAsAdmin(ALICE_ID)).bio).toBe("Alice's bio");
    });

    it('a player cannot change their own balance', async () => {
      await expect(
        asUser(ALICE, 'UPDATE players SET balance = 1000000 WHERE player_id = $1', [ALICE_ID]),
      ).rejects.toThrow(/permission denied/);
      expect((await rowAsAdmin(ALICE_ID)).balance).toBe(1000);
    });

    it('a player cannot change their own password hash', async () => {
      await expect(
        asUser(ALICE, "UPDATE players SET password_hash = 'known-hash' WHERE player_id = $1", [ALICE_ID]),
      ).rejects.toThrow(/permission denied/);
      expect((await rowAsAdmin(ALICE_ID)).password_hash).toBe('alice-hash');
    });

    it('a player cannot change their own account status', async () => {
      await expect(
        asUser(ALICE, "UPDATE players SET account_status = 'Pending Deletion' WHERE player_id = $1", [ALICE_ID]),
      ).rejects.toThrow(/permission denied/);
      expect((await rowAsAdmin(ALICE_ID)).account_status).toBe('Active');
    });

    it('a player cannot hand their row to someone else', async () => {
      await expect(
        asUser(ALICE, 'UPDATE players SET player_id = $1 WHERE player_id = $2', [NEW_ID, ALICE_ID]),
      ).rejects.toThrow(/permission denied/);
      expect(await rowAsAdmin(ALICE_ID)).toBeDefined();
    });

    it('a visitor who is not logged in cannot change any row', async () => {
      await expect(asVisitor("UPDATE players SET bio = 'Hacked'")).rejects.toThrow(/permission denied/);
      expect((await rowAsAdmin(ALICE_ID)).bio).toBe("Alice's bio");
    });
  });

  // Accounts are deleted only by the server's DELETE /api/profile, after it
  // checks the player's password (SRS-106.2) and that they aren't seated at
  // poker (SRS-106.10); deleting straight through the database would skip both.
  describe('DELETE (accounts are deleted only by the server)', () => {
    it("a player cannot delete another player's row", async () => {
      await expect(asUser(BOB, 'DELETE FROM players WHERE player_id = $1', [ALICE_ID])).rejects.toThrow(/permission denied/);
      expect(await rowAsAdmin(ALICE_ID)).toBeDefined();
    });

    it('a player cannot delete their own row, skipping the password and poker checks', async () => {
      await expect(asUser(ALICE, 'DELETE FROM players WHERE player_id = $1', [ALICE_ID])).rejects.toThrow(/permission denied/);
      expect(await rowAsAdmin(ALICE_ID)).toBeDefined();
    });

    it('a visitor who is not logged in cannot delete any row', async () => {
      await expect(asVisitor('DELETE FROM players')).rejects.toThrow(/permission denied/);
      expect(await rowAsAdmin(ALICE_ID)).toBeDefined();
    });
  });
});
