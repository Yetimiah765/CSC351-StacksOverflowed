-- =============================================================================
-- Migration: Row level security on the login, profile, cosmetics, shop and
-- statistics tables (RLS, JO)
-- Author: JO (James Ortiz)
--
-- Records in git what the live database already has. Row level security was
-- switched on for every table in the Supabase dashboard around 2026-10-27
-- and never written down, so a database rebuilt from schema.sql would have
-- left these tables open to the public anon key, which ships to every
-- browser. Checked on 2026-12-02: the anon key reads 0 rows from each of
-- them, while the service role sees them all.
--
-- On the live database this changes nothing (switching on row level
-- security where it is already on does nothing). Run it once in the Supabase
-- SQL Editor anyway, so the live database and git match. It drops nothing
-- and is safe to run more than once.
--
-- What it changes:
--   Turns on row level security, with no policies, for the tables the
--   login, profile, cosmetics, shop and statistics features use. With no
--   policies, the anon and authenticated roles read and write nothing; the
--   app's server routes use the service role, which bypasses row level
--   security, and check whose row it is themselves.
--
--   daily_login_box_claims      Daily Login Box claims (UR-128)
--   usernames                   current and reserved usernames (UR-101, UR-112)
--   player_sessions             hashes of login session tokens (UR-103 - UR-105)
--   cosmetics                   the cosmetics catalog (UR-119, UR-120)
--   player_cosmetics            which cosmetics each player owns (UR-119)
--   player_equipped_cosmetics   what each player has equipped (UR-120)
--   blind_boxes                 the blind boxes on sale (UR-122)
--   blind_box_rewards           what each blind box can give (UR-123)
--   blind_box_purchases         every blind box bought (UR-124 - UR-126)
--   player_game_stats           money won and lost per game (UR-117, UR-118)
--
--   fountain_wishes and login_attempts already have it (their own
--   migrations), and so does players (rls-players.sql).
-- =============================================================================

BEGIN;

ALTER TABLE daily_login_box_claims    ENABLE ROW LEVEL SECURITY;
ALTER TABLE usernames                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE player_sessions           ENABLE ROW LEVEL SECURITY;
ALTER TABLE cosmetics                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE player_cosmetics          ENABLE ROW LEVEL SECURITY;
ALTER TABLE player_equipped_cosmetics ENABLE ROW LEVEL SECURITY;
ALTER TABLE blind_boxes               ENABLE ROW LEVEL SECURITY;
ALTER TABLE blind_box_rewards         ENABLE ROW LEVEL SECURITY;
ALTER TABLE blind_box_purchases       ENABLE ROW LEVEL SECURITY;
ALTER TABLE player_game_stats         ENABLE ROW LEVEL SECURITY;

COMMIT;

-- Check (run after the migration): every row should say true.
-- SELECT relname, relrowsecurity
--   FROM pg_class
--  WHERE relnamespace = 'public'::regnamespace
--    AND relname IN ('daily_login_box_claims', 'usernames', 'player_sessions',
--                    'cosmetics', 'player_cosmetics', 'player_equipped_cosmetics',
--                    'blind_boxes', 'blind_box_rewards', 'blind_box_purchases',
--                    'player_game_stats', 'fountain_wishes', 'login_attempts',
--                    'players')
--  ORDER BY relname;
