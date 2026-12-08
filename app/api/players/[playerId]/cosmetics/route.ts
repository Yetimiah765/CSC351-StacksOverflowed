import { getSupabaseClient } from '../../../../../lib/supabase';
import type { CosmeticCategory } from '../../../../../lib/cosmetics';
import { serverError } from '../../../../../lib/serverError';
import { requirePlayerId } from '../../../../../lib/auth';

// The art keys of the cosmetics a player has equipped (UR-120), so the poker
// table can show each seated player's card backs, chips and profile outline.
// Like ./avatar, anyone at the table sees them, but only logged-in players:
// no live session is a 401 before anything is read. A category with nothing
// equipped comes back as null.
//
// Like ./avatar it opts out of Next's static caching, or a newly equipped
// cosmetic would never show.
export const dynamic = 'force-dynamic';

export interface EquippedArt {
  card: string | null;
  chip: string | null;
  outline: string | null;
}

const KEY_BY_CATEGORY: Record<CosmeticCategory, keyof EquippedArt> = {
  Card: 'card',
  Chip: 'chip',
  'Profile Outline': 'outline',
};

export async function GET(request: Request, { params }: { params: { playerId: string } }) {
  const supabase = getSupabaseClient();
  if (!supabase) return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });

  const { errorResponse } = await requirePlayerId(request, supabase);
  if (errorResponse) return errorResponse;

  const playerId = Number(params.playerId);
  if (!Number.isInteger(playerId)) {
    return Response.json({ error: 'Invalid player id.' }, { status: 400 });
  }

  const { data, error } = await supabase
    .from('player_equipped_cosmetics')
    .select('category, cosmetics(asset_path)')
    .eq('player_id', playerId);
  if (error) return serverError('public cosmetics', error, "Could not load this player's cosmetics.");

  const equipped: EquippedArt = { card: null, chip: null, outline: null };
  for (const row of (data ?? []) as unknown as { category: CosmeticCategory; cosmetics: { asset_path: string } | null }[]) {
    const key = KEY_BY_CATEGORY[row.category];
    if (key && row.cosmetics) equipped[key] = row.cosmetics.asset_path;
  }
  return Response.json(equipped, { status: 200 });
}
