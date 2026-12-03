-- =============================================================================
-- Migration: a deleted account's Showdown stake stays in the pool (SRS-106.11)
-- Author: JO (James Ortiz Jr.)
--
-- Updates an EXISTING database to match supabase/schema.sql. Run it once in
-- the Supabase SQL Editor, after 2026-10-22_showdown.sql and
-- 2026-11-21_delete_account.sql. It drops nothing, changes no data, and is
-- safe to run more than once.
--
-- What it changes:
--   1. public_bet_entries.player_id may be NULL, and deleting a player sets it
--      NULL (it used to delete the entry, taking its stake out of the pool).
--   2. fn_delete_account() deletes the player's settled Showdown entries
--      itself (SRS-106.3), so only an unsettled one is kept, with no player.
--   3. fn_settle_showdown() shares the whole pool, those stakes included,
--      among the remaining players who backed the winning team, in
--      proportion to what they staked; an entry with no player is never paid.
--      If no remaining player backed the winner, the remaining players get
--      their stakes back.
-- =============================================================================

BEGIN;

ALTER TABLE public_bet_entries ALTER COLUMN player_id DROP NOT NULL;

-- Replace the player foreign key (whatever it's named) with one that keeps the entry.
DO $$
DECLARE
    v_name TEXT;
BEGIN
    FOR v_name IN
        SELECT c.conname
          FROM pg_constraint c
          JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
         WHERE c.conrelid = 'public_bet_entries'::regclass
           AND c.contype = 'f'
           AND a.attname = 'player_id'
    LOOP
        EXECUTE format('ALTER TABLE public_bet_entries DROP CONSTRAINT %I', v_name);
    END LOOP;
END;
$$;

ALTER TABLE public_bet_entries
    ADD CONSTRAINT public_bet_entries_player_id_fkey
    FOREIGN KEY (player_id) REFERENCES players(player_id) ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION fn_delete_account(p_player_id INTEGER)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_found      INTEGER;
    v_table_key  VARCHAR(30);
BEGIN
    SELECT player_id
      INTO v_found
      FROM players
     WHERE player_id = p_player_id
       FOR UPDATE;

    IF v_found IS NULL THEN
        RETURN jsonb_build_object('status', 'not_found');
    END IF;

    SELECT t.table_key
      INTO v_table_key
      FROM poker_seats s
      JOIN poker_tables t ON t.table_id = s.table_id
     WHERE s.player_id = p_player_id
     LIMIT 1;

    IF FOUND THEN
        RETURN jsonb_build_object('status', 'seated', 'table_key', v_table_key);
    END IF;

    -- SRS-106.3: the player's settled Showdown entries go with the account.
    -- An unsettled one stays in its pool with its player cleared (ON DELETE
    -- SET NULL), never to be paid (SRS-106.11).
    DELETE FROM public_bet_entries e
     USING public_bets b
     WHERE e.public_bet_id = b.public_bet_id
       AND e.player_id = p_player_id
       AND b.outcome <> 'Pending';

    DELETE FROM players WHERE player_id = p_player_id;
    RETURN jsonb_build_object('status', 'deleted');
END;
$$;

REVOKE EXECUTE ON FUNCTION fn_delete_account(INTEGER) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        EXECUTE 'REVOKE EXECUTE ON FUNCTION fn_delete_account(INTEGER) FROM anon, authenticated';
        EXECUTE 'GRANT EXECUTE ON FUNCTION fn_delete_account(INTEGER) TO service_role';
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION fn_settle_showdown(p_public_bet_id INTEGER, p_winning_team_id INTEGER)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_outcome     VARCHAR(10);
    v_pool        BIGINT;
    v_win_total   BIGINT := 0;
    v_refund      BOOLEAN;
    v_leftover    BIGINT;
    v_entries     INTEGER;
    v_forfeited   INTEGER;
    r             RECORD;
BEGIN
    SELECT outcome INTO v_outcome FROM public_bets WHERE public_bet_id = p_public_bet_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('status', 'not_found');
    END IF;
    IF v_outcome <> 'Pending' THEN
        RETURN jsonb_build_object('status', 'already_settled', 'outcome', v_outcome);
    END IF;

    -- The whole pool, including the stakes of accounts deleted since they
    -- joined (SRS-106.11: player_id NULL); those entries are never paid.
    SELECT COALESCE(SUM(amount), 0), COUNT(*), COUNT(*) FILTER (WHERE player_id IS NULL)
      INTO v_pool, v_entries, v_forfeited
      FROM public_bet_entries
     WHERE public_bet_id = p_public_bet_id;

    -- What the remaining players staked on the winner: the pool is shared
    -- among them in proportion to it.
    IF p_winning_team_id IS NOT NULL THEN
        SELECT COALESCE(SUM(amount), 0)
          INTO v_win_total
          FROM public_bet_entries
         WHERE public_bet_id = p_public_bet_id
           AND team_id = p_winning_team_id
           AND player_id IS NOT NULL;
    END IF;

    -- No winner, or no remaining player backed it: the remaining players get
    -- their stakes back (SRS-106.11).
    v_refund := p_winning_team_id IS NULL OR v_win_total = 0;

    IF v_refund THEN
        UPDATE public_bet_entries
           SET payout = CASE WHEN player_id IS NULL THEN 0 ELSE amount END
         WHERE public_bet_id = p_public_bet_id;
    ELSE
        UPDATE public_bet_entries
           SET payout = CASE WHEN team_id = p_winning_team_id AND player_id IS NOT NULL
                             THEN div(amount::NUMERIC * v_pool, v_win_total)
                             ELSE 0
                        END
         WHERE public_bet_id = p_public_bet_id;

        SELECT v_pool - COALESCE(SUM(payout), 0)
          INTO v_leftover
          FROM public_bet_entries
         WHERE public_bet_id = p_public_bet_id;

        IF v_leftover > 0 THEN
            UPDATE public_bet_entries
               SET payout = payout + v_leftover
             WHERE entry_id = (SELECT entry_id
                                 FROM public_bet_entries
                                WHERE public_bet_id = p_public_bet_id
                                  AND team_id = p_winning_team_id
                                  AND player_id IS NOT NULL
                                ORDER BY amount DESC, placed_at, entry_id
                                LIMIT 1);
        END IF;
    END IF;

    FOR r IN
        SELECT player_id, amount, payout
          FROM public_bet_entries
         WHERE public_bet_id = p_public_bet_id
           AND player_id IS NOT NULL
         ORDER BY player_id
    LOOP
        PERFORM 1 FROM players WHERE player_id = r.player_id FOR UPDATE;

        IF r.payout > 0 THEN
            UPDATE players SET balance = balance + r.payout WHERE player_id = r.player_id;
        END IF;

        IF NOT v_refund AND r.payout <> r.amount THEN
            INSERT INTO player_game_stats (player_id, game_code, money_won, money_lost)
            VALUES (r.player_id, 'sports_betting',
                    GREATEST(r.payout - r.amount, 0),
                    GREATEST(r.amount - r.payout, 0))
            ON CONFLICT (player_id, game_code) DO UPDATE
               SET money_won  = player_game_stats.money_won  + EXCLUDED.money_won,
                   money_lost = player_game_stats.money_lost + EXCLUDED.money_lost;
        END IF;
    END LOOP;

    UPDATE public_bets
       SET outcome = CASE WHEN v_refund THEN 'Refunded' ELSE 'Settled' END,
           winning_team_id = CASE WHEN v_refund THEN NULL ELSE p_winning_team_id END,
           settled_at = CURRENT_TIMESTAMP
     WHERE public_bet_id = p_public_bet_id;

    RETURN jsonb_build_object('status', 'settled',
                              'outcome', CASE WHEN v_refund THEN 'Refunded' ELSE 'Settled' END,
                              'pool', v_pool,
                              'entries', v_entries,
                              'forfeited', v_forfeited);
END;
$$;

REVOKE EXECUTE ON FUNCTION fn_settle_showdown(INTEGER, INTEGER) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        EXECUTE 'REVOKE EXECUTE ON FUNCTION fn_settle_showdown(INTEGER, INTEGER) FROM anon, authenticated';
        EXECUTE 'GRANT EXECUTE ON FUNCTION fn_settle_showdown(INTEGER, INTEGER) TO service_role';
    END IF;
END;
$$;

COMMIT;

-- Ask the Supabase API to pick up the changes right away.
NOTIFY pgrst, 'reload schema';
