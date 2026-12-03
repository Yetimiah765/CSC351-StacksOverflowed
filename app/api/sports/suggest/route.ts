import { getSupabaseClient } from '../../../../lib/supabase';
import { getPlayerIdForToken } from '../../../../lib/auth';
import { EVENT_SELECT, toSportsEvent, type EventRow } from '../../../../lib/sports/events';
import { suggestWager } from '../../../../lib/sports/suggest';

// The AI assistant for sports betting (SRS-1005.1). Body: { eventId }. Made
// only when a logged-in player asks for that event: it reads that one game
// and its current odds from the database (what the sync already stored, never
// The Odds API) and returns the suggested bet with its reason from
// suggestWager() in lib/sports/suggest.ts. Placing a bet stays the player's
// choice. Free: the SRS sets a fee only for blackjack suggestions (SRS-1001.1).
// Returns { suggestion }; 404 for an unknown game, 409 when it can't be bet on.
export async function POST(request: Request) {
  const supabase = getSupabaseClient();
  if (!supabase) return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });

  const auth = request.headers.get('Authorization');
  const token = auth?.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!token) return Response.json({ error: 'Log in to get a suggestion.' }, { status: 401 });
  const playerId = await getPlayerIdForToken(supabase, token);
  if (playerId === null) return Response.json({ error: 'Your session has expired. Log in again.' }, { status: 401 });

  let body: { eventId?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid request body.' }, { status: 400 });
  }
  const { eventId } = body ?? {};
  if (typeof eventId !== 'number' || !Number.isSafeInteger(eventId) || eventId <= 0) {
    return Response.json({ error: 'Send the eventId of the game to get a suggestion for.' }, { status: 400 });
  }

  const { data, error } = await supabase.from('sports_events').select(EVENT_SELECT).eq('event_id', eventId).maybeSingle();
  if (error) return Response.json({ error: 'Unable to load that game. Please try again.' }, { status: 500 });
  if (!data) return Response.json({ error: 'That game was not found.' }, { status: 404 });

  const result = suggestWager(toSportsEvent(data as unknown as EventRow));
  if (!result.ok) return Response.json({ error: result.error }, { status: 409 });
  return Response.json({ suggestion: result.suggestion }, { status: 200 });
}
