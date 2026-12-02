-- =============================================================================
-- Migration: roulette and slots record their results (SRS-118.1, UR-117/118)
-- Author: JO (James Ortiz Jr.)
--
-- Updates an EXISTING database to match supabase/schema.sql. Run it once in
-- the Supabase SQL Editor, after 2026-10-19_roulette_spin.sql and
-- 2026-11-02_slot_spin.sql. It drops nothing and changes no data, and it is
-- safe to run more than once.
--
-- What it changes: fn_spin_roulette() and fn_spin_slots() each add the spin's
-- result to the player's row for that game in player_game_stats, as sports
-- betting, blackjack and poker already do, so the profile's money won and
-- lost (SRS-117.2, 117.5, 118.2, 118.4) count roulette and slots too:
--   * a win adds only the profit, never the stake paid back (SRS-117.3);
--   * a loss adds the whole amount lost (SRS-117.6);
--   * a spin that breaks even adds nothing (SRS-117.7).
-- Everything else about each function is exactly as before: the same
-- arguments, checks, balance change, spin records and reply. Only these
-- functions change; the app calls them as it did.
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION fn_spin_roulette(p_player_id INTEGER, p_bets JSONB, p_winning_number INTEGER)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    n             INTEGER := p_winning_number;
    v_red         BOOLEAN := p_winning_number = ANY (ARRAY[1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
    v_status      VARCHAR(20);
    v_balance     BIGINT;
    v_bet         JSONB;
    v_type        TEXT;
    v_number      INTEGER;
    v_amount      BIGINT;
    v_value       NUMERIC;
    v_wins        BOOLEAN;
    v_payout      BIGINT;
    v_staked      NUMERIC := 0;
    v_returned    BIGINT := 0;
    v_spin_id     INTEGER;
    v_settled     JSONB := '[]'::JSONB;
BEGIN
    IF n IS NULL OR n NOT BETWEEN 0 AND 36 THEN
        RAISE EXCEPTION 'Invalid roulette winning number: %', p_winning_number;
    END IF;

    BEGIN
        SELECT account_status, balance
          INTO v_status, v_balance
          FROM players
         WHERE player_id = p_player_id
           FOR UPDATE NOWAIT;
    EXCEPTION WHEN lock_not_available THEN
        RETURN jsonb_build_object('status', 'busy');
    END;

    IF v_status IS NULL THEN
        RETURN jsonb_build_object('status', 'not_found');
    END IF;

    IF v_status <> 'Active' THEN
        RETURN jsonb_build_object('status', 'not_active');
    END IF;

    -- First pass: check every bet's shape and add up the stake.
    IF p_bets IS NULL OR jsonb_typeof(p_bets) <> 'array' OR jsonb_array_length(p_bets) = 0 THEN
        RETURN jsonb_build_object('status', 'invalid_bets');
    END IF;

    -- Checked step by step, since SQL doesn't promise to stop at the first
    -- true OR, and a non-numeric value must be rejected before it is cast.
    FOR v_bet IN SELECT value FROM jsonb_array_elements(p_bets) LOOP
        IF jsonb_typeof(v_bet) <> 'object' OR jsonb_typeof(v_bet->'amount') IS DISTINCT FROM 'number' THEN
            RETURN jsonb_build_object('status', 'invalid_bets');
        END IF;

        v_type := v_bet->>'type';
        v_value := (v_bet->>'amount')::NUMERIC;
        IF v_type IS NULL
           OR v_type NOT IN ('Number', 'Red', 'Black', 'Odd', 'Even', 'Low', 'High',
                             'Dozen1', 'Dozen2', 'Dozen3', 'Column1', 'Column2', 'Column3')
           OR v_value <= 0
           OR v_value % 5 <> 0 THEN
            RETURN jsonb_build_object('status', 'invalid_bets');
        END IF;
        v_staked := v_staked + v_value;

        IF v_type = 'Number' THEN
            IF jsonb_typeof(v_bet->'number') IS DISTINCT FROM 'number' THEN
                RETURN jsonb_build_object('status', 'invalid_bets');
            END IF;
            v_value := (v_bet->>'number')::NUMERIC;
            IF v_value NOT BETWEEN 0 AND 36 OR v_value % 1 <> 0 THEN
                RETURN jsonb_build_object('status', 'invalid_bets');
            END IF;
        END IF;
    END LOOP;

    IF v_staked > 500 THEN
        RETURN jsonb_build_object('status', 'over_limit');
    END IF;

    IF v_staked > v_balance THEN
        RETURN jsonb_build_object('status', 'insufficient_balance', 'balance', v_balance);
    END IF;

    INSERT INTO roulette_spins (player_id, winning_number, spun_at)
    VALUES (p_player_id, n, CURRENT_TIMESTAMP)
    RETURNING spin_id INTO v_spin_id;

    -- Second pass: settle and record each bet.
    FOR v_bet IN SELECT value FROM jsonb_array_elements(p_bets) LOOP
        v_type := v_bet->>'type';
        v_amount := (v_bet->>'amount')::BIGINT;
        v_number := CASE WHEN v_type = 'Number' THEN (v_bet->>'number')::INTEGER END;

        v_wins := CASE v_type
            WHEN 'Number'  THEN v_number = n
            WHEN 'Red'     THEN v_red
            WHEN 'Black'   THEN n > 0 AND NOT v_red
            WHEN 'Odd'     THEN n > 0 AND n % 2 = 1
            WHEN 'Even'    THEN n > 0 AND n % 2 = 0
            WHEN 'Low'     THEN n BETWEEN 1 AND 18
            WHEN 'High'    THEN n BETWEEN 19 AND 36
            WHEN 'Dozen1'  THEN n BETWEEN 1 AND 12
            WHEN 'Dozen2'  THEN n BETWEEN 13 AND 24
            WHEN 'Dozen3'  THEN n BETWEEN 25 AND 36
            WHEN 'Column1' THEN n > 0 AND n % 3 = 1
            WHEN 'Column2' THEN n > 0 AND n % 3 = 2
            WHEN 'Column3' THEN n > 0 AND n % 3 = 0
        END;

        -- Stake back plus 35:1, 2:1, or 1:1 (SRS-301.3).
        v_payout := CASE
            WHEN NOT v_wins THEN 0
            WHEN v_type = 'Number' THEN v_amount * 36
            WHEN v_type LIKE 'Dozen%' OR v_type LIKE 'Column%' THEN v_amount * 3
            ELSE v_amount * 2
        END;
        v_returned := v_returned + v_payout;

        INSERT INTO roulette_bets (spin_id, bet_type, bet_number, amount, payout)
        VALUES (v_spin_id, v_type, v_number, v_amount, v_payout);

        v_settled := v_settled || jsonb_build_object('type', v_type, 'number', v_number,
                                                     'amount', v_amount, 'payout', v_payout);
    END LOOP;

    UPDATE players
       SET balance = balance - v_staked::BIGINT + v_returned
     WHERE player_id = p_player_id
    RETURNING balance INTO v_balance;

    -- SRS-117/118: the spin's result in the player's roulette row of
    -- player_game_stats: only the profit as money won (SRS-117.3), the
    -- whole amount lost as money lost (SRS-117.6), and nothing when the
    -- spin breaks even (SRS-117.7). Never the balance's other moves.
    IF v_returned <> v_staked::BIGINT THEN
        INSERT INTO player_game_stats (player_id, game_code, money_won, money_lost)
        VALUES (p_player_id, 'roulette',
                GREATEST(v_returned - v_staked::BIGINT, 0),
                GREATEST(v_staked::BIGINT - v_returned, 0))
        ON CONFLICT (player_id, game_code) DO UPDATE
           SET money_won  = player_game_stats.money_won  + EXCLUDED.money_won,
               money_lost = player_game_stats.money_lost + EXCLUDED.money_lost;
    END IF;

    RETURN jsonb_build_object('status', 'spun',
                              'spin_id', v_spin_id,
                              'winning_number', n,
                              'staked', v_staked::BIGINT,
                              'returned', v_returned,
                              'balance', v_balance,
                              'bets', v_settled);
END;
$$;

REVOKE EXECUTE ON FUNCTION fn_spin_roulette(INTEGER, JSONB, INTEGER) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        EXECUTE 'REVOKE EXECUTE ON FUNCTION fn_spin_roulette(INTEGER, JSONB, INTEGER) FROM anon, authenticated';
        EXECUTE 'GRANT EXECUTE ON FUNCTION fn_spin_roulette(INTEGER, JSONB, INTEGER) TO service_role';
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION fn_spin_slots(p_player_id INTEGER, p_bet INTEGER, p_rolls INTEGER[])
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_status      VARCHAR(20);
    v_balance     BIGINT;
    v_roll        INTEGER;
    v_reels       TEXT[] := ARRAY[]::TEXT[];
    v_multiplier  INTEGER;
    v_payout      BIGINT;
    v_spin_id     INTEGER;
BEGIN
    IF p_rolls IS NULL OR cardinality(p_rolls) <> 3 THEN
        RAISE EXCEPTION 'A slot spin needs exactly three reel rolls';
    END IF;

    FOREACH v_roll IN ARRAY p_rolls LOOP
        IF v_roll IS NULL OR v_roll NOT BETWEEN 0 AND 31 THEN
            RAISE EXCEPTION 'Invalid reel roll: %', v_roll;
        END IF;
        v_reels := v_reels || CASE
            WHEN v_roll < 10 THEN 'Cherry'
            WHEN v_roll < 18 THEN 'Lemon'
            WHEN v_roll < 24 THEN 'Orange'
            WHEN v_roll < 28 THEN 'Bell'
            WHEN v_roll < 31 THEN 'Bar'
            ELSE 'Seven'
        END;
    END LOOP;

    BEGIN
        SELECT account_status, balance
          INTO v_status, v_balance
          FROM players
         WHERE player_id = p_player_id
           FOR UPDATE NOWAIT;
    EXCEPTION WHEN lock_not_available THEN
        RETURN jsonb_build_object('status', 'busy');
    END;

    IF v_status IS NULL THEN
        RETURN jsonb_build_object('status', 'not_found');
    END IF;

    IF v_status <> 'Active' THEN
        RETURN jsonb_build_object('status', 'not_active');
    END IF;

    IF p_bet IS NULL OR NOT EXISTS (SELECT 1 FROM slot_bet_amounts WHERE bet_amount = p_bet) THEN
        RETURN jsonb_build_object('status', 'invalid_bet');
    END IF;

    IF p_bet > v_balance THEN
        RETURN jsonb_build_object('status', 'insufficient_balance', 'balance', v_balance);
    END IF;

    v_multiplier := CASE
        WHEN v_reels[1] = v_reels[2] AND v_reels[2] = v_reels[3] THEN
            CASE v_reels[1]
                WHEN 'Seven'  THEN 200
                WHEN 'Bar'    THEN 100
                WHEN 'Bell'   THEN 50
                WHEN 'Orange' THEN 20
                WHEN 'Lemon'  THEN 10
                ELSE 6
            END
        WHEN v_reels[1] = 'Cherry' AND v_reels[2] = 'Cherry' THEN 4
        ELSE 0
    END;
    v_payout := p_bet::BIGINT * v_multiplier;

    INSERT INTO slot_spins (player_id, bet_amount, reel_1, reel_2, reel_3, payout, spun_at)
    VALUES (p_player_id, p_bet, v_reels[1], v_reels[2], v_reels[3], v_payout, CURRENT_TIMESTAMP)
    RETURNING spin_id INTO v_spin_id;

    UPDATE players
       SET balance = balance - p_bet + v_payout
     WHERE player_id = p_player_id
    RETURNING balance INTO v_balance;

    -- SRS-117/118: the spin's result in the player's slots row of
    -- player_game_stats: only the profit as money won (SRS-117.3), the
    -- whole bet lost as money lost (SRS-117.6), and nothing when the spin
    -- pays back exactly the bet (SRS-117.7).
    IF v_payout <> p_bet THEN
        INSERT INTO player_game_stats (player_id, game_code, money_won, money_lost)
        VALUES (p_player_id, 'slots',
                GREATEST(v_payout - p_bet, 0),
                GREATEST(p_bet - v_payout, 0))
        ON CONFLICT (player_id, game_code) DO UPDATE
           SET money_won  = player_game_stats.money_won  + EXCLUDED.money_won,
               money_lost = player_game_stats.money_lost + EXCLUDED.money_lost;
    END IF;

    RETURN jsonb_build_object('status', 'spun',
                              'spin_id', v_spin_id,
                              'reels', to_jsonb(v_reels),
                              'bet', p_bet,
                              'multiplier', v_multiplier,
                              'payout', v_payout,
                              'balance', v_balance);
END;
$$;

REVOKE EXECUTE ON FUNCTION fn_spin_slots(INTEGER, INTEGER, INTEGER[]) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        EXECUTE 'REVOKE EXECUTE ON FUNCTION fn_spin_slots(INTEGER, INTEGER, INTEGER[]) FROM anon, authenticated';
        EXECUTE 'GRANT EXECUTE ON FUNCTION fn_spin_slots(INTEGER, INTEGER, INTEGER[]) TO service_role';
    END IF;
END;
$$;

COMMIT;

-- Ask the Supabase API to pick up the changed functions right away.
NOTIFY pgrst, 'reload schema';
