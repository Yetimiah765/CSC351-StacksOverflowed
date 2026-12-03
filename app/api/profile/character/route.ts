import { getSupabaseClient } from '../../../../lib/supabase';
import { requirePlayerId } from '../../../../lib/auth';
import { DEFAULT_CHARACTER_ID, isCharacterId } from '../../../../lib/characters';
import { serverError } from '../../../../lib/serverError';

// Which person the logged-in player walks the casino floor as (lib/characters.ts),
// kept in player_characters. No row means Michelle.

const LOAD_FAILED = 'Could not load your character. Please try again.';
const SAVE_FAILED = 'Could not save your character. Please try again.';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const supabase = getSupabaseClient();
  if (!supabase) return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });

  const { playerId, errorResponse } = await requirePlayerId(request, supabase);
  if (errorResponse) return errorResponse;

  const { data, error } = await supabase
    .from('player_characters')
    .select('character_id')
    .eq('player_id', playerId)
    .maybeSingle();
  if (error) return serverError('character: load', error, LOAD_FAILED);

  const stored = (data as { character_id: string } | null)?.character_id;
  // A character since taken off the list counts as no choice.
  return Response.json({ characterId: isCharacterId(stored) ? stored : DEFAULT_CHARACTER_ID });
}

export async function POST(request: Request) {
  const supabase = getSupabaseClient();
  if (!supabase) return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });

  const { playerId, errorResponse } = await requirePlayerId(request, supabase);
  if (errorResponse) return errorResponse;

  let characterId: unknown;
  try {
    ({ characterId } = await request.json());
  } catch {
    return Response.json({ error: 'Invalid request body.' }, { status: 400 });
  }
  if (!isCharacterId(characterId)) return Response.json({ error: 'That character does not exist.' }, { status: 400 });

  const { error } = await supabase
    .from('player_characters')
    .upsert(
      { player_id: playerId, character_id: characterId, updated_at: new Date().toISOString() },
      { onConflict: 'player_id' }
    );
  if (error) return serverError('character: save', error, SAVE_FAILED);

  return Response.json({ characterId }, { status: 200 });
}
