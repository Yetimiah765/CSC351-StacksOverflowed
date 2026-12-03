/**
 * Row Level Security (RLS) attack suite, adapted from the course starter
 * (brockenbrough/security-starter-rls-v1) for this app's slot_spins table.
 *
 * These tests talk to a REAL Supabase project (nothing is mocked). They act
 * the way an attacker would: using only the public anon key, the same key
 * every browser gets, they try to read and change other players' rows.
 *
 * Each test asserts what SHOULD happen in a secure app. While RLS is off on
 * the table, the attack tests FAIL, and each failure message names the
 * attack that worked. While RLS is on with no policy (our database's starting
 * state), the owner's own read FAILS instead. Once supabase/rls-slot-spins.sql
 * has been run, they should all PASS.
 *
 * This app logs players in with its own username/password, not Supabase
 * Auth, so each test player is a `players` row linked to a Supabase Auth
 * user through the team's player_auth_links table; the policy turns
 * auth.uid() into that player_id with current_player_id() (see
 * supabase/rls-poker-seats.sql and supabase/rls-slot-spins.sql).
 *
 * The setup creates three Supabase Auth users and players in the project and
 * deletes them (and, by cascade, their spins) at the end.
 *
 * Run with:  npm run test:security
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// --- Load credentials from .env.local / .env (real values, not mocks) -------
for (const file of ['.env.local', '.env']) {
  const path = resolve(process.cwd(), file);
  if (!existsSync(path)) continue;
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!match || process.env[match[1]]) continue;
    process.env[match[1]] = match[2].replace(/^["']|["']$/g, '');
  }
}

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const ANON_KEY = process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

const PASSWORD = 'Rls-Demo-Password-123!';
const FAKE_JACKPOT = 999_999;

const noSession = { auth: { persistSession: false, autoRefreshToken: false } };

type TestPlayer = { authId: string; email: string; playerId: number };

/** Client with only the public anon key, logged in as nobody. */
function anonClient() {
  return createClient(SUPABASE_URL, ANON_KEY, noSession);
}

/** Client with the public anon key, logged in as `player` (what their browser would have). */
async function clientSignedInAs(player: TestPlayer) {
  const { data, error } = await anonClient().auth.signInWithPassword({
    email: player.email,
    password: PASSWORD,
  });
  if (error || !data.session) throw new Error(`Could not sign in ${player.email}: ${error?.message}`);
  return createClient(SUPABASE_URL, ANON_KEY, {
    ...noSession,
    global: { headers: { Authorization: `Bearer ${data.session.access_token}` } },
  });
}

export function describeSlotSpinsRlsSuite(TABLE = 'slot_spins') {
  const runId = Math.random().toString(36).slice(2, 8);

  // The admin client (service role) BYPASSES RLS. It's used only to set up
  // test data and to check what is really in the table, never to attack.
  let admin: SupabaseClient;

  let alice: TestPlayer; // the victim
  let bob: TestPlayer; // the attacker
  let carol: TestPlayer; // a player with no spins yet

  let aliceSpin: number; // the spin Bob attacks
  let aliceOtherSpin: number; // the spin Alice tries to tamper with herself

  async function createPlayer(name: string): Promise<TestPlayer> {
    const email = `rls-slot-spins-${name}-${runId}@example.com`;
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password: PASSWORD,
      email_confirm: true,
    });
    if (error || !data.user) throw new Error(`Could not create auth user ${name}: ${error?.message}`);

    const { data: row, error: playerError } = await admin
      .from('players')
      .insert({
        first_name: name[0].toUpperCase() + name.slice(1),
        last_name: 'Rlstest',
        birthday: '1990-01-01',
        // Never a bcrypt hash, so nobody can log in to the app as this player.
        password_hash: 'not-a-bcrypt-hash',
      })
      .select('player_id')
      .single();
    if (playerError || !row) {
      await admin.auth.admin.deleteUser(data.user.id);
      throw new Error(`Could not create player ${name}: ${playerError?.message}`);
    }
    const player = { authId: data.user.id, email, playerId: row.player_id as number };

    // Link the Supabase Auth user to the player, so auth.uid() means this player.
    const { error: linkError } = await admin
      .from('player_auth_links')
      .insert({ auth_user_id: player.authId, player_id: player.playerId });
    if (linkError) {
      await admin.from('players').delete().eq('player_id', player.playerId);
      await admin.auth.admin.deleteUser(player.authId);
      throw new Error(
        `Could not link ${name}: ${linkError.message}. Has supabase/rls-poker-seats.sql been run?`,
      );
    }
    return player;
  }

  async function seedSpin(playerId: number): Promise<number> {
    const { data, error } = await admin
      .from(TABLE)
      .insert({
        player_id: playerId,
        bet_amount: 5,
        reel_1: 'Cherry',
        reel_2: 'Lemon',
        reel_3: 'Bell',
        payout: 0,
      })
      .select('spin_id')
      .single();
    if (error || !data) throw new Error(`Could not seed ${TABLE}: ${error?.message}`);
    return data.spin_id;
  }

  async function spinAsAdmin(spinId: number) {
    const { data } = await admin.from(TABLE).select('*').eq('spin_id', spinId).maybeSingle();
    return data;
  }

  async function spinsOfAsAdmin(playerId: number) {
    const { data } = await admin.from(TABLE).select('*').eq('player_id', playerId);
    return data ?? [];
  }

  describe(`RLS on "${TABLE}": players must not be able to touch spin records they don't own`, () => {
    beforeAll(async () => {
      if (!SUPABASE_URL || !ANON_KEY || !SERVICE_ROLE_KEY) {
        throw new Error(
          'Missing Supabase credentials. Set SUPABASE_URL, SUPABASE_ANON_KEY (or ' +
            'NEXT_PUBLIC_SUPABASE_ANON_KEY) and SUPABASE_SERVICE_ROLE_KEY in .env.local.',
        );
      }
      if (ANON_KEY === SERVICE_ROLE_KEY) {
        throw new Error('The anon key is the service_role key: the attacks would bypass RLS and test nothing.');
      }
      admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, noSession);

      alice = await createPlayer('alice');
      bob = await createPlayer('bob');
      carol = await createPlayer('carol');

      aliceSpin = await seedSpin(alice.playerId);
      aliceOtherSpin = await seedSpin(alice.playerId);
      await seedSpin(bob.playerId);
    });

    afterAll(async () => {
      // Deleting a player cascades to their spins; then remove the auth user.
      for (const player of [alice, bob, carol]) {
        if (!player) continue;
        await admin.from('players').delete().eq('player_id', player.playerId);
        await admin.auth.admin.deleteUser(player.authId);
      }
    });

    // --- A visitor who is not logged in -------------------------------------

    it('an anonymous visitor (not logged in) cannot list slot spins', async () => {
      const { data } = await anonClient()
        .from(TABLE)
        .select('*')
        .in('player_id', [alice.playerId, bob.playerId]);

      expect(
        data ?? [],
        `LEAK: someone who isn't logged in, holding only the public anon key, read ` +
          `${data?.length} spin row(s) from ${TABLE}.`,
      ).toHaveLength(0);
    });

    // --- Another player -----------------------------------------------------

    it("Bob cannot read Alice's spins", async () => {
      const asBob = await clientSignedInAs(bob);
      const { data } = await asBob.from(TABLE).select('*').eq('player_id', alice.playerId);

      expect(
        data ?? [],
        `LEAK: Bob read Alice's spins in ${TABLE}: ${JSON.stringify(data?.[0])}`,
      ).toHaveLength(0);
    });

    it("Bob cannot change the payout of Alice's spin", async () => {
      const asBob = await clientSignedInAs(bob);
      await asBob.from(TABLE).update({ payout: FAKE_JACKPOT }).eq('spin_id', aliceSpin);

      const after = await spinAsAdmin(aliceSpin);
      expect(Number(after?.payout), `TAMPERING: Bob changed the payout of Alice's spin in ${TABLE}.`).toBe(0);
    });

    it('Bob cannot record a spin on behalf of another player', async () => {
      const asBob = await clientSignedInAs(bob);
      await asBob.from(TABLE).insert({
        player_id: carol.playerId,
        bet_amount: 5,
        reel_1: 'Cherry',
        reel_2: 'Cherry',
        reel_3: 'Cherry',
        payout: 0,
      });

      expect(
        await spinsOfAsAdmin(carol.playerId),
        `IMPERSONATION: Bob created a spin in ${TABLE} under Carol's player id.`,
      ).toHaveLength(0);
    });

    // --- The owner (SRS-307.3: the client never supplies symbols or a payout) -

    it('Alice can still read her own spins (the policy does not block the owner)', async () => {
      const asAlice = await clientSignedInAs(alice);
      const { data, error } = await asAlice.from(TABLE).select('spin_id').eq('player_id', alice.playerId);

      expect(error, `Alice's read of her own spins failed: ${error?.message}`).toBeNull();
      expect((data ?? []).map((row) => row.spin_id).sort()).toEqual([aliceSpin, aliceOtherSpin].sort());
    });

    it('Alice cannot record a fake jackpot spin for herself', async () => {
      const asAlice = await clientSignedInAs(alice);
      await asAlice.from(TABLE).insert({
        player_id: alice.playerId,
        bet_amount: 5,
        reel_1: 'Seven',
        reel_2: 'Seven',
        reel_3: 'Seven',
        payout: FAKE_JACKPOT,
      });

      const forged = (await spinsOfAsAdmin(alice.playerId)).filter((s) => Number(s.payout) === FAKE_JACKPOT);
      expect(
        forged,
        `FORGERY: Alice wrote her own jackpot into ${TABLE} without spinning (SRS-307.3).`,
      ).toHaveLength(0);
    });

    it('Alice cannot change the payout of her own spin', async () => {
      const asAlice = await clientSignedInAs(alice);
      await asAlice.from(TABLE).update({ payout: FAKE_JACKPOT }).eq('spin_id', aliceOtherSpin);

      const after = await spinAsAdmin(aliceOtherSpin);
      expect(
        Number(after?.payout),
        `TAMPERING: Alice changed her own spin's payout in ${TABLE} (SRS-309.6).`,
      ).toBe(0);
    });

    // Deletes run last because, while the table is vulnerable, they really delete rows.

    it("Bob cannot delete Alice's spin", async () => {
      const asBob = await clientSignedInAs(bob);
      await asBob.from(TABLE).delete().eq('spin_id', aliceSpin);

      expect(await spinAsAdmin(aliceSpin), `DESTRUCTION: Bob deleted Alice's spin in ${TABLE}.`).not.toBeNull();
    });

    it('Alice cannot delete her own spin record', async () => {
      const asAlice = await clientSignedInAs(alice);
      await asAlice.from(TABLE).delete().eq('spin_id', aliceOtherSpin);

      expect(
        await spinAsAdmin(aliceOtherSpin),
        `DESTRUCTION: Alice deleted her own spin record from ${TABLE}, erasing a loss from her stats.`,
      ).not.toBeNull();
    });
  });
}
