# RLS, CL, Secure the slot_spins table

**Table:** `public.slot_spins` (one row per slot machine spin: bet, three reels, payout)
**Owner column:** `slot_spins.player_id`
**Branch:** `rls-slot-spins-table`
**SQL:** `supabase/rls-slot-spins.sql`
**Attack tests:** `__tests__/security/rls-suite.ts` and `__tests__/security/slot_spins.rls.test.ts`. Run them with `npm run test:security -- slot_spins`. Every attack uses the anon key only.

## Rules

| Operation | Who may do it | Which rows | Why (SRS) |
|---|---|---|---|
| `select` | A logged-in player | Only rows where `player_id` is their own | SRS-NFR-106: per-game money won/lost is private to its owner. SRS-309.6: spins feed the slot stats. |
| `insert` | Nobody through the API | None | SRS-307.2, SRS-307.3: a spin is recorded only by `fn_spin_slots` in one transaction, and the client never supplies reel symbols or a payout. A browser insert would let a player forge a jackpot. |
| `update` | Nobody | None | SRS-309.6: a spin record is permanent. Changing a payout would fake the stats. |
| `delete` | Nobody through the API | None | Rows are removed only with the player's account (`ON DELETE CASCADE`). Deleting would let a player erase their losses. |
| Not logged in (`anon`) | Nothing | None | No policy for `anon`. |

So the script has **one policy**: select, own rows only. It has no insert, update or delete policy, because the app never writes this table with the anon key. `fn_spin_slots` runs as `service_role`, which bypasses RLS, so spinning still works.

## Linking `auth.uid()` to the owner column

Our app logs players in with its own username and password, not Supabase Auth. So `auth.uid()` (a Supabase Auth UUID) has nothing to compare with `player_id` (an integer) on its own. The policy uses the team's existing link from the `poker_seats` card: the `player_auth_links` table and `current_player_id()`. That function returns the player linked to the caller's `auth.uid()`.

The policy is `USING ( (SELECT auth.uid()) IS NOT NULL AND player_id = (SELECT public.current_player_id()) )`.

## Attacks

Each attack would work on a table with RLS off, and is blocked once the policy is in.

| # | Attack | Blocked by |
|---|---|---|
| 1 | A visitor who isn't logged in lists spins | No `anon` policy: 0 rows |
| 2 | Bob reads Alice's spins | Select policy `USING`: Alice's rows are invisible to Bob |
| 3 | Bob changes Alice's payout | No update policy: 0 rows updated |
| 4 | Bob records a spin under Carol's player id | No insert policy: insert rejected |
| 5 | Alice records a fake jackpot for herself (SRS-307.3) | No insert policy: insert rejected |
| 6 | Alice changes her own spin's payout (SRS-309.6) | No update policy: 0 rows updated |
| 7 | Bob deletes Alice's spin | No delete policy: 0 rows deleted |
| 8 | Alice deletes her own spin to erase a loss | No delete policy: 0 rows deleted |
| ✓ | Alice can still read her own spins | The select policy allows the owner. |

## Note on the "before" state

Our shared database already had RLS switched on for every table, with **no policies**, so it denied everything, including the owner. The professor knows about this and said we don't need to turn RLS off first. So before the fix, the 8 attacks are already blocked, but the control test fails: Alice can't read her own spins, and the app's own data is locked even to its owner. After `supabase/rls-slot-spins.sql`, all 9 pass. The owner can read their own spins and every attack is still blocked.

## Evidence

- [ ] Screenshot: tests before the fix (the owner's read fails)
- [ ] Screenshot: RLS on and the policy listed (the check queries)
- [ ] Screenshot: tests passing after the fix
- [ ] The app still works (the slot machine spins)
