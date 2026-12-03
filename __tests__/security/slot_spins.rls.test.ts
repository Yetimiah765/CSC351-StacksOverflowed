/**
 * RLS, CL, Secure the slot_spins table.
 *
 * slot_spins records every slot machine spin; its owner column is player_id.
 * The rules (supabase/rls-slot-spins.sql): a logged-in player may read only
 * their own spins (linked to their auth.uid() through player_auth_links and
 * current_player_id()); nobody may create, change or delete a spin through
 * the public API, since only fn_spin_slots (service role) records one and the
 * client never supplies symbols or a payout (SRS-307.2, SRS-307.3, SRS-309.6).
 *
 * Our database already has RLS on for every table with no policies, which
 * blocks everyone. Before supabase/rls-slot-spins.sql is run, the attacks
 * are blocked but so is the owner: "Alice can still read her own spins"
 * FAILS. After it is run, all nine PASS: the owner can read their own
 * spins and every attack is still blocked. (On a table with RLS off, the
 * attacks themselves would fail too.)
 *
 * Every attack uses the public anon key; the service-role client only sets up
 * rows and checks what is really in the table.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  type TestUser,
  adminClient,
  anonClient,
  clientSignedInAs,
  createAuthUser,
  newRunId,
  requireCredentials,
} from './rls-suite';

const TABLE = 'slot_spins';
const FAKE_JACKPOT = 999_999;

type TestPlayer = TestUser & { playerId: number };

describe(`RLS on "${TABLE}": players must not be able to touch spin records they don't own`, () => {
  const runId = newRunId();

  let admin: SupabaseClient;

  let alice: TestPlayer; // the victim
  let bob: TestPlayer; // the attacker
  let carol: TestPlayer; // a player with no spins yet
  const made: TestPlayer[] = [];

  let aliceSpin: number; // the spin Bob attacks
  let aliceOtherSpin: number; // the spin Alice tries to tamper with herself

  /** A player, a Supabase Auth user, and the link between them, so auth.uid() means this player. */
  async function createPlayer(name: string): Promise<TestPlayer> {
    const user = await createAuthUser(admin, `slots-${name}`, runId);
    const { data: row, error } = await admin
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
    if (error || !row) {
      await admin.auth.admin.deleteUser(user.id);
      throw new Error(`Could not create player ${name}: ${error?.message}`);
    }
    const player = { ...user, playerId: row.player_id as number };
    made.push(player);

    const { error: linkError } = await admin
      .from('player_auth_links')
      .insert({ auth_user_id: player.id, player_id: player.playerId });
    if (linkError) {
      throw new Error(`Could not link ${name}: ${linkError.message}. Has supabase/rls-poker-seats.sql been run?`);
    }
    return player;
  }

  async function seedSpin(playerId: number): Promise<number> {
    const { data, error } = await admin
      .from(TABLE)
      .insert({ player_id: playerId, bet_amount: 5, reel_1: 'Cherry', reel_2: 'Lemon', reel_3: 'Bell', payout: 0 })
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

  beforeAll(async () => {
    requireCredentials();
    admin = adminClient();

    alice = await createPlayer('alice');
    bob = await createPlayer('bob');
    carol = await createPlayer('carol');

    aliceSpin = await seedSpin(alice.playerId);
    aliceOtherSpin = await seedSpin(alice.playerId);
    await seedSpin(bob.playerId);
  });

  afterAll(async () => {
    // Deleting a player cascades to their spins and link; then remove the auth user.
    for (const player of made) {
      await admin.from('players').delete().eq('player_id', player.playerId);
      await admin.auth.admin.deleteUser(player.id);
    }
  });

  // --- A visitor who is not logged in ---------------------------------------

  it('an anonymous visitor (not logged in) cannot list slot spins', async () => {
    const { data } = await anonClient().from(TABLE).select('*').in('player_id', [alice.playerId, bob.playerId]);

    expect(
      data ?? [],
      `LEAK: someone who isn't logged in, holding only the public anon key, read ` +
        `${data?.length} spin row(s) from ${TABLE}.`,
    ).toHaveLength(0);
  });

  // --- Another player -------------------------------------------------------

  it("Bob cannot read Alice's spins", async () => {
    const asBob = await clientSignedInAs(bob);
    const { data } = await asBob.from(TABLE).select('*').eq('player_id', alice.playerId);

    expect(data ?? [], `LEAK: Bob read Alice's spins in ${TABLE}: ${JSON.stringify(data?.[0])}`).toHaveLength(0);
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

  // --- The owner (SRS-307.3: the client never supplies symbols or a payout) --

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
    expect(forged, `FORGERY: Alice wrote her own jackpot into ${TABLE} without spinning (SRS-307.3).`).toHaveLength(0);
  });

  it('Alice cannot change the payout of her own spin', async () => {
    const asAlice = await clientSignedInAs(alice);
    await asAlice.from(TABLE).update({ payout: FAKE_JACKPOT }).eq('spin_id', aliceOtherSpin);

    const after = await spinAsAdmin(aliceOtherSpin);
    expect(Number(after?.payout), `TAMPERING: Alice changed her own spin's payout in ${TABLE} (SRS-309.6).`).toBe(0);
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
