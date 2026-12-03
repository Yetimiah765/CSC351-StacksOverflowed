-- =====================================================================
-- RLS, CL, Secure the slot_spins table
--
-- Row Level Security on slot_spins: a logged-in player may read only their
-- own spins, and nobody may create, change or delete a spin through the
-- public API (the anon key ships to every browser).
--
-- Rules (from the SRS):
--   select  a logged-in player, only rows where player_id is their own
--           (SRS-NFR-106: per-game results are private to their owner).
--   insert  nobody through the API. Spins are written only by
--           fn_spin_slots, which runs as service_role and bypasses RLS
--           (SRS-307.2, SRS-307.3: the client never supplies symbols or a
--           payout, so a browser must not be able to write a fake jackpot).
--   update  nobody. A spin record is permanent (SRS-309.6).
--   delete  nobody. Rows go only when the player's account is deleted
--           (ON DELETE CASCADE from players).
--   anon    nothing.
--
-- Owner column: slot_spins.player_id.
--
-- This app logs players in with its own sessions, not Supabase Auth, so
-- auth.uid() reaches a player through the team's player_auth_links table and
-- current_player_id() (the player the caller's auth.uid() is linked to),
-- created by supabase/rls-poker-seats.sql, which this script needs to have
-- been run first. The app's own routes use the service_role key, so none of
-- this changes how the app runs.
--
-- Safe to re-run. Run once in the Supabase SQL Editor.
-- =====================================================================

-- 1. Turn RLS on. From here every row is hidden from anon and authenticated
--    until a policy allows it.
ALTER TABLE public.slot_spins ENABLE ROW LEVEL SECURITY;

-- (Re-run safety.)
DROP POLICY IF EXISTS "Players can read their own slot spins" ON public.slot_spins;

-- 2. READ: a logged-in player sees only rows whose player_id is the player
--    their auth.uid() is linked to.
CREATE POLICY "Players can read their own slot spins"
    ON public.slot_spins
    FOR SELECT
    TO authenticated
    USING (
        (SELECT auth.uid()) IS NOT NULL
        AND player_id = (SELECT public.current_player_id())
    );

-- 3. INSERT: intentionally NO policy. Only fn_spin_slots records spins.
-- 4. UPDATE: intentionally NO policy. A spin record never changes.
-- 5. DELETE: intentionally NO policy. Rows go with the player's account.
-- 6. anon (not logged in): intentionally NO policy, so they see nothing.


-- ---------------------------------------------------------------------
-- Check (Step 3 in the slides): run these after the script.
-- ---------------------------------------------------------------------
-- SELECT relname AS table_name, relrowsecurity AS rls_enabled
--   FROM pg_class
--  WHERE relname = 'slot_spins' AND relnamespace = 'public'::regnamespace;
--
-- SELECT policyname, cmd, roles, qual AS using_rule, with_check
--   FROM pg_policies
--  WHERE schemaname = 'public' AND tablename = 'slot_spins'
--  ORDER BY cmd;
