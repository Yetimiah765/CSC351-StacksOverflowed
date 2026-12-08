import { getSupabaseClient } from '../../../../../lib/supabase';
import { avatarDataUrlOrNull } from '../../../../../lib/playerDisplay';
import { serverError } from '../../../../../lib/serverError';
import { requirePlayerId } from '../../../../../lib/auth';

// A seated player's avatar is visible to anyone viewing the poker table
// (SRS-8.1), the same as their username, but only to logged-in players:
// every page that shows one (the poker pages, the nav bar's own photo) is
// for logged-in players, so a request without a live session is a 401
// before anything is read. Fetched on demand
// by the poker page rather than carried through the Realtime state
// broadcast, since a profile photo as base64 can exceed Realtime's
// broadcast payload size limit.
//
// Kept force-dynamic so Next 14 never caches its response — a player looked
// up before uploading a photo would show the default avatar for good. (getSupabaseClient() also opts its
// queries out of Next's fetch cache, which this alone doesn't do.)
export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: { playerId: string } }) {
  const supabase = getSupabaseClient();
  if (!supabase) return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });

  const { errorResponse } = await requirePlayerId(request, supabase);
  if (errorResponse) return errorResponse;

  const playerId = Number(params.playerId);
  if (!Number.isInteger(playerId)) {
    return Response.json({ error: 'Invalid player id.' }, { status: 400 });
  }

  const { data: player, error } = await supabase
    .from('players')
    .select('profile_photo')
    .eq('player_id', playerId)
    .maybeSingle();

  if (error) return serverError('public avatar', error, "Could not load this player's photo.");
  if (!player) return Response.json({ error: 'Player not found.' }, { status: 404 });

  // A photo that can't be read shows the default icon (SRS-8.2), never a 500.
  const avatarUrl = await avatarDataUrlOrNull(player.profile_photo);
  return Response.json({ avatarUrl }, { status: 200 });
}
