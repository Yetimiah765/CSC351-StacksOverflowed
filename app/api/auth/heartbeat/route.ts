import { getSupabaseClient } from '../../../../lib/supabase';
import { getBearerToken, hashSessionToken, sessionStatus } from '../../../../lib/auth';
import { serverError } from '../../../../lib/serverError';

// SRS-103.5: the tab a login belongs to (SRS-103.4) checks in every
// HEARTBEAT_MS (LoginHeartbeat), so when the account logs in from another tab
// or device, which replaces this session, this tab finds out and logs out
// rather than carrying on until its next request. 401 says why: 'replaced'
// (the session is gone: a newer login, a logout, or the account deleted) or
// 'expired' (SRS-105.7), or 'closed' (SRS-105.2: the tab said it was closing,
// or stopped checking in). A database error is a 500, never a 401, so a
// hiccup doesn't log anyone out.
// SRS-105.2: a live check-in is noted (last_seen_at), and cancels a closing
// the tab announced just before (a reload, or a full page load).
export async function POST(request: Request) {
  const supabase = getSupabaseClient();
  if (!supabase) return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });

  const token = getBearerToken(request);
  if (!token) return Response.json({ error: 'Not logged in.', reason: 'replaced' }, { status: 401 });

  const session = await sessionStatus(supabase, token);
  if (session.status === 'error') return serverError('heartbeat', new Error('player_sessions lookup failed'), 'Could not check your login.');
  if (session.status === 'ended') return Response.json({ error: 'This login has ended.', reason: session.reason }, { status: 401 });

  const { error } = await supabase
    .from('player_sessions')
    .update({ last_seen_at: new Date().toISOString(), closing_at: null })
    .eq('token_hash', hashSessionToken(token));
  // Not noted (e.g. before the migration that added the columns): the login
  // is still live, so the tab carries on.
  if (error) console.error('heartbeat: could not note the check-in:', error.message);
  return Response.json({ ok: true });
}
