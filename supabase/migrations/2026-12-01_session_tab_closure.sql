-- =============================================================================
-- Migration: a login ends when its tab is closed (SRS-105.2)
-- Author: JO (James Ortiz Jr.)
--
-- Updates an EXISTING database to match supabase/schema.sql. Run it once in
-- the Supabase SQL Editor. It drops nothing and changes no data, and it is
-- safe to run more than once.
--
-- What it changes: player_sessions gets two columns, both empty to start.
--   last_seen_at  the last check-in from the tab the login belongs to
--                 (POST /api/auth/heartbeat, every 30 s);
--   closing_at    when that tab said it was closing (POST /api/auth/closing).
-- The server ends a login 15 s after its tab closes (unless the page comes
-- straight back, as a reload does) or after 15 minutes without a check-in
-- (a crash, or the computer switched off). Until this runs, the app works as
-- before, without those two checks.
-- =============================================================================

BEGIN;

ALTER TABLE player_sessions ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;
ALTER TABLE player_sessions ADD COLUMN IF NOT EXISTS closing_at   TIMESTAMPTZ;

COMMENT ON COLUMN player_sessions.last_seen_at IS
    'SRS-105.2: the last check-in from the tab the login belongs to (POST /api/auth/heartbeat).';
COMMENT ON COLUMN player_sessions.closing_at IS
    'SRS-105.2: when the tab the login belongs to said it was closing (POST /api/auth/closing).';

COMMIT;

-- Ask the Supabase API to pick up the new columns right away.
NOTIFY pgrst, 'reload schema';
