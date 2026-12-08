-- =============================================================================
-- Migration: a slot spin may bet any whole number of coins (SRS-306.1, SRS-306.2)
-- Author: CL (Cris Luperon)
--
-- Updates an EXISTING database to match supabase/schema.sql. Run it once in
-- the Supabase SQL Editor, after 2026-12-01_roulette_slots_results.sql. It
-- deletes no data and is safe to run more than once.
--
-- What it changes (SRS revised 2026-12-08):
--   1. slot_spins.bet_amount no longer has to be one of slot_bet_amounts: the
--      foreign key is dropped and replaced by CHECK (bet_amount >= 1). Every
--      spin already recorded used one of those amounts, so it passes.
--   2. fn_spin_slots() accepts any bet of at least 1 coin, still no more than
--      the balance (SRS-306.3). Its arguments, other checks, balance change,
--      spin record, statistics and reply are exactly as before, so the app
--      calls it as it did.
-- slot_bet_amounts stays: the page still offers its amounts as quick picks.
-- =============================================================================

BEGIN;

-- 1. The foreign key from slot_spins.bet_amount to slot_bet_amounts, whatever
--    it was named, then the new check.
DO $$
DECLARE
    v_name TEXT;
BEGIN
    FOR v_name IN
        SELECT c.conname
          FROM pg_constraint c
         WHERE c.conrelid = 'public.slot_spins'::regclass
           AND c.contype = 'f'
           AND c.confrelid = 'public.slot_bet_amounts'::regclass
    LOOP
        EXECUTE format('ALTER TABLE public.slot_spins DROP CONSTRAINT %I', v_name);
    END LOOP;
END;
$$;

ALTER TABLE slot_spins DROP CONSTRAINT IF EXISTS chk_slot_spins_bet_amount;
ALTER TABLE slot_spins
    ADD CONSTRAINT chk_slot_spins_bet_amount CHECK (bet_amount >= 1);

-- 2. fn_spin_slots: the bet must be a whole number of at least 1 coin.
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

    IF p_bet IS NULL OR p_bet < 1 THEN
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

-- Only the server may call fn_spin_slots, for the same reason as
-- fn_spin_roulette: the anon key is public.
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

NOTIFY pgrst, 'reload schema';
