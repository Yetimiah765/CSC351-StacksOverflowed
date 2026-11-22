-- =============================================================================
-- RLS, JO, Secure the players table
--
-- Each logged-in player may read and change only their OWN row, matched on
-- the owner column player_id. Visitors who are not logged in (anon) get
-- nothing. Within their own row, column permissions (step 7) let a player
-- change only their name, bio and photo, and keep their password hash
-- hidden. Creating and deleting accounts are left to the server: deleting
-- one needs the player's password and refuses while they're seated at poker
-- (SRS-106.2, SRS-106.10), which the database can't check. Safe to re-run.
--
-- Who the caller is: our players log in with our own username and password,
-- not Supabase Auth, so auth.uid() (a uuid) has no link to player_id (an
-- integer) on its own. player_auth_links links a Supabase Auth user to at
-- most one player, and current_player_id() returns the player linked to
-- auth.uid(); both come from supabase/rls-poker-seats.sql (JN), so run that
-- first. Only the service role can create a link, and real players have none
-- yet, so for now no login reaches any row.
--
-- The app's own routes use the service-role key, which bypasses RLS, so the
-- app keeps working; those routes still check the player's session token.
-- =============================================================================

-- 1. Turn RLS on. From here every row is hidden from the anon and
--    authenticated roles until a policy allows it.
ALTER TABLE public.players ENABLE ROW LEVEL SECURITY;

-- (Re-run safety: remove old versions of these policies if they exist.)
DROP POLICY IF EXISTS "Players can read their own row"   ON public.players;
DROP POLICY IF EXISTS "Players can create their own row" ON public.players;
DROP POLICY IF EXISTS "Players can update their own row" ON public.players;
DROP POLICY IF EXISTS "Players can delete their own row" ON public.players;

-- 2. READ: a logged-in player sees only the row their auth.uid() is linked to.
CREATE POLICY "Players can read their own row"
    ON public.players
    FOR SELECT
    TO authenticated
    USING (
        (SELECT auth.uid()) IS NOT NULL
        AND player_id = (SELECT public.current_player_id())
    );

-- 3. CREATE: a logged-in player may insert a row only with their own id.
CREATE POLICY "Players can create their own row"
    ON public.players
    FOR INSERT
    TO authenticated
    WITH CHECK (
        (SELECT auth.uid()) IS NOT NULL
        AND player_id = (SELECT public.current_player_id())
    );

-- 4. UPDATE: a logged-in player may change only their own row (USING), and
--    it must still be theirs afterwards (WITH CHECK).
CREATE POLICY "Players can update their own row"
    ON public.players
    FOR UPDATE
    TO authenticated
    USING (
        (SELECT auth.uid()) IS NOT NULL
        AND player_id = (SELECT public.current_player_id())
    )
    WITH CHECK (
        (SELECT auth.uid()) IS NOT NULL
        AND player_id = (SELECT public.current_player_id())
    );

-- 5. DELETE: no policy. Accounts are deleted only by the server's
--    DELETE /api/profile, after it checks the player's password
--    (SRS-106.2) and that they aren't seated at poker (SRS-106.10). A player
--    deleting their own row here would skip both. (The DROP above removes
--    the policy an earlier version of this script made.)

-- 6. anon (not logged in): intentionally NO policy, so they see nothing.

-- 7. Columns: the policies pick the rows, these permissions pick the columns.
--    A player may change only their name, bio and photo (SRS-112, SRS-114,
--    SRS-115); balance, password_hash, account_status and the rest change
--    only through the server. The service role keeps all its permissions.
REVOKE UPDATE ON public.players FROM anon, authenticated;
GRANT UPDATE (first_name, last_name, bio, profile_photo) ON public.players TO authenticated;

--    Never hand out a password hash, not even the player's own.
REVOKE SELECT ON public.players FROM anon, authenticated;
GRANT SELECT (player_id, first_name, last_name, birthday, balance, bio,
              profile_photo, account_status, created_at, username_changed_at)
    ON public.players TO authenticated;

--    Accounts are created only by sign-up on the server, which checks the
--    age and names and hashes the password, so the INSERT policy above
--    stays unused.
REVOKE INSERT ON public.players FROM anon, authenticated;

--    Deleting accounts is the server's too (no DELETE policy above).
REVOKE DELETE ON public.players FROM anon, authenticated;
