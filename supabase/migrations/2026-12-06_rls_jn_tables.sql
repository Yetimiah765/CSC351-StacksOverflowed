-- =============================================================================
-- Migration: Row level security on the last two poker tables (RLS, JN)
-- Author: JN (Jeremiah Nicols)
--
-- Records in git what the live database already has. Row level security was
-- switched on for every table in the Supabase dashboard and never written
-- down for these two, so a database rebuilt from schema.sql would have left
-- them open to the public anon key, which ships to every browser. Checked
-- on 2026-12-06: the anon key reads 0 rows from each of them, while the
-- service role sees them all (6 tables, 23 notices).
--
-- On the live database this changes nothing (switching on row level
-- security where it is already on does nothing). Run it once in the Supabase
-- SQL Editor anyway, so the live database and git match. It drops nothing
-- and is safe to run more than once.
--
--   poker_tables            the lobby's tables, blinds and last hand's seats (UR-007)
--   poker_removal_notices   notices for players removed while away (SRS-9.11, SRS-9.12)
--
-- The other tables JN created already have it: poker_seats and
-- player_auth_links (rls-poker-seats.sql), poker_server_lease
-- (2026-11-12_poker_server_lease.sql) and player_characters
-- (2026-12-03_player_characters.sql). No policies: only the poker server and
-- the API routes, which use the service role, reach them.
-- =============================================================================

BEGIN;

ALTER TABLE poker_tables          ENABLE ROW LEVEL SECURITY;
ALTER TABLE poker_removal_notices ENABLE ROW LEVEL SECURITY;

COMMIT;

-- Check (run after the migration): every row should say true.
-- SELECT relname, relrowsecurity
--   FROM pg_class
--  WHERE relnamespace = 'public'::regnamespace
--    AND relname IN ('poker_tables', 'poker_removal_notices', 'poker_seats',
--                    'poker_server_lease', 'player_characters', 'player_auth_links');
