-- =====================================================================
-- RLS, CL, Secure the slot_spins table: the "before" state
--
-- Puts slot_spins back the way a new table starts: no policies and RLS
-- off, so the attack tests in __tests__/security/slot_spins.rls.test.ts
-- show the attacks working. Then run supabase/rls-slot-spins.sql to fix it.
--
-- Our shared database already had RLS switched on for every table, with no
-- policies (it denied everything). Against that, the tests passed without
-- any fix, which proves nothing, so this script recreates the insecure
-- state to show the attacks are real. Run it only just before taking the
-- "before" screenshot, and run rls-slot-spins.sql straight after: while RLS
-- is off, anyone holding the public anon key can read and change every
-- player's spins.
-- =====================================================================

DROP POLICY IF EXISTS "Players can read their own slot spins" ON public.slot_spins;
ALTER TABLE public.slot_spins DISABLE ROW LEVEL SECURITY;
