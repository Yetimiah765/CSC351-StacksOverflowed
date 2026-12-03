import { getSupabaseClient } from '../../../../lib/supabase';
import { getBearerToken, hashSessionToken } from '../../../../lib/auth';
import { serverError } from '../../../../lib/serverError';

// SRS-105.2: the tab a login belongs to says it's closing (LoginHeartbeat, on
// pagehide, with navigator.sendBeacon, which can't set headers, so the token
// comes in the body). The login then ends CLOSE_GRACE_MS later
// (sessionStatus() in lib/auth.ts) unless the page comes straight back and
// checks in, as a reload does. Matched on the token's hash, so it only ever
// touches that login.
export async function POST(request: Request) {
  const supabase = getSupabaseClient();
  if (!supabase) return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });

  let token = getBearerToken(request);
  if (!token) {
    try {
      const body = JSON.parse(await request.text()) as { token?: unknown };
      if (typeof body.token === 'string' && body.token) token = body.token;
    } catch {
      // No token.
    }
  }
  if (!token) return Response.json({ error: 'Not logged in.' }, { status: 401 });

  const { error } = await supabase
    .from('player_sessions')
    .update({ closing_at: new Date().toISOString() })
    .eq('token_hash', hashSessionToken(token));
  if (error) return serverError('closing', error, 'Could not end the login.');
  return new Response(null, { status: 204 });
}
