import { getSupabaseClient } from '../../../../lib/supabase';
import { getBearerToken, hashSessionToken } from '../../../../lib/auth';
import { serverError } from '../../../../lib/serverError';
import { SESSION_MS } from '../../../../lib/session';

// SRS-105.8: "Stay logged in" in the warning before a login ends. A login that
// hasn't ended starts a new 3-hour period from now: SRS-105.7 counts from
// player_sessions.created_at, so that moves to now. The token stays the same,
// so every open tab keeps working. The update matches the token's hash and a
// start time inside the last 3 hours together, so a login that has already
// ended can't be brought back: that, or an unknown token, is a 401, and the
// player logs in again as before.
export async function POST(request: Request) {
  const supabase = getSupabaseClient();
  if (!supabase) return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });

  const token = getBearerToken(request);
  if (!token) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const now = new Date();
  const { data, error } = await supabase
    .from('player_sessions')
    .update({ created_at: now.toISOString() })
    .eq('token_hash', hashSessionToken(token))
    .gt('created_at', new Date(now.getTime() - SESSION_MS).toISOString())
    .select('player_id')
    .maybeSingle();

  if (error) return serverError('extend login', error, 'Could not keep you logged in. Please try again.');
  if (!data) return Response.json({ error: 'Your login has expired. Log in again.' }, { status: 401 });

  return Response.json({ expiresAt: new Date(now.getTime() + SESSION_MS).toISOString() }, { status: 200 });
}
