-- =============================================================================
-- Migration: casino floor characters
-- Author: JN (Jeremiah Nicols)
--
-- Updates an EXISTING database to match supabase/schema.sql. Run it once in
-- the Supabase SQL Editor. It drops nothing and is safe to run more than once.
--
-- A player can choose which person they walk the 3D casino floor as, from
-- the profile page. player_characters holds that choice, one row per player;
-- a player with no row is Michelle, the original player model. The ids are
-- the ones in lib/characters.ts (a test keeps the two lists the same).
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS player_characters (
    player_id     INTEGER      PRIMARY KEY
                  REFERENCES players(player_id) ON DELETE CASCADE,
    character_id  VARCHAR(30)  NOT NULL,
    updated_at    TIMESTAMPTZ  NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Re-created each run, so adding a character only means adding it here.
ALTER TABLE player_characters DROP CONSTRAINT IF EXISTS chk_player_characters_character_id;
ALTER TABLE player_characters ADD CONSTRAINT chk_player_characters_character_id
    CHECK (character_id IN ('michelle', 'remy', 'amy', 'kaya', 'megan', 'jody', 'shannon', 'claire',
                            'josh', 'ty', 'liam', 'malcolm', 'leonard', 'brian', 'timmy', 'aj'));

-- Only the server (service role, which bypasses RLS) reads or writes it; the
-- API routes check whose row it is. The browser roles get nothing.
ALTER TABLE player_characters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON player_characters FROM anon, authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';
