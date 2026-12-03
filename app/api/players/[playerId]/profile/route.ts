import type { SupabaseClient } from '@supabase/supabase-js';
import { getBearerToken, getPlayerIdForToken } from '../../../../../lib/auth';
import { getSupabaseClient } from '../../../../../lib/supabase';
import { avatarDataUrlOrNull } from '../../../../../lib/playerDisplay';
import { sumMoney } from '../../../../../lib/playerStats';
import { orderCollection, toCosmetic, type Cosmetic, type CosmeticCategory, type CosmeticRow } from '../../../../../lib/cosmetics';
import { serverError } from '../../../../../lib/serverError';

// A player's public profile (UR-121): what other players and guests may see
// (SRS-NFR-106). It reads only the columns it returns, so private account
// fields never leave the database: the username (SRS-121.3), bio
// (SRS-121.4), photo (SRS-121.5), overall money won and lost (SRS-121.7,
// SRS-121.8), and equipped (SRS-121.13) and owned (SRS-121.9) cosmetics.
//
// It opens only where the player can already be seen (SRS-121.2, bug
// #1129): while they sit at a poker table, or for the player themself. See
// mayShowProfile() below.
//
// Opts out of Next's static caching, or a changed profile would never show.
export const dynamic = 'force-dynamic';

// The photo shows at 112px, so this is sharp on high-density screens while
// staying far smaller than an upload can be (up to 5MB, SRS-115.3).
const PHOTO_SIZE = 256;

const COSMETIC_COLUMNS = 'cosmetic_id, cosmetic_name, category, is_default, asset_path, is_holographic';

export interface PublicProfile {
  playerId: number;
  username: string;
  // Null when the player hasn't written one.
  bio: string | null;
  // A resized PNG data URL, or null for the blank default icon.
  photoUrl: string | null;
  // Overall only, added up the same way as the owner's own statistics.
  moneyWon: number;
  moneyLost: number;
  // The equipped card, chip and profile outline; null for an empty slot.
  equipped: Record<CosmeticCategory, Cosmetic | null>;
  // Every cosmetic they own, in the same order as their own profile.
  owned: Cosmetic[];
}

/**
 * Whether this player's profile may be shown (SRS-121.2, bug #1129). Player
 * numbers count up from 1, so a profile that opened for any number let
 * anyone list every player. It opens only:
 * - while the player is sitting at a poker table (a poker_seats row), where
 *   everyone watching that table or the lobby already sees them, which is
 *   how the table's profile window opens it (SRS-121.1, SRS-121.14); or
 * - for the player themself, recognised by their login, so their own "View
 *   your public profile" link still works.
 * The session is looked at only to recognise the owner. Another player's
 * login opens nothing a guest couldn't (SRS-NFR-106), and a bad or expired
 * token counts as no login, never a 401.
 */
async function mayShowProfile(request: Request, supabase: SupabaseClient, playerId: number) {
  const token = getBearerToken(request);
  if (token && (await getPlayerIdForToken(supabase, token)) === playerId) return { show: true, error: null };
  const { data, error } = await supabase.from('poker_seats').select('table_id').eq('player_id', playerId).limit(1).maybeSingle();
  return { show: Boolean(data), error };
}

export async function GET(request: Request, { params }: { params: { playerId: string } }) {
  // Profiles are opened by player id only.
  if (!/^[1-9]\d*$/.test(params.playerId)) {
    return Response.json({ error: 'Invalid player id.' }, { status: 400 });
  }
  const playerId = Number(params.playerId);

  const supabase = getSupabaseClient();
  if (!supabase) return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });

  // A profile that may not be shown gets the same answer as a player who
  // doesn't exist, so the reply never says which, and nothing of it is read.
  const { show, error: seatError } = await mayShowProfile(request, supabase, playerId);
  if (seatError) return serverError('public profile: seat', seatError, "Could not load this player's profile.");
  if (!show) return Response.json({ error: 'Player not found.' }, { status: 404 });

  const [
    { data: usernameRow, error: usernameError },
    { data: player, error: playerError },
    { data: stats, error: statsError },
    { data: equippedRows, error: equippedError },
    { data: ownedRows, error: ownedError },
  ] = await Promise.all([
    supabase.from('usernames').select('username').eq('player_id', playerId).eq('is_current', true).maybeSingle(),
    supabase.from('players').select('bio, profile_photo').eq('player_id', playerId).maybeSingle(),
    supabase.from('player_game_stats').select('money_won, money_lost').eq('player_id', playerId),
    supabase.from('player_equipped_cosmetics').select(`category, cosmetics(${COSMETIC_COLUMNS})`).eq('player_id', playerId),
    supabase.from('player_cosmetics').select(`acquired_at, cosmetics(${COSMETIC_COLUMNS})`).eq('player_id', playerId),
  ]);
  const error = usernameError ?? playerError ?? statsError ?? equippedError ?? ownedError;
  if (error) return serverError('public profile', error, "Could not load this player's profile.");
  // Every account has a current username, so none means no such player.
  if (!usernameRow || !player) return Response.json({ error: 'Player not found.' }, { status: 404 });

  const profile: PublicProfile = {
    playerId,
    username: usernameRow.username,
    bio: player.bio?.trim() ? player.bio : null,
    // A photo that can't be read shows the default icon (SRS-121.5), never a 500.
    photoUrl: await avatarDataUrlOrNull(player.profile_photo, PHOTO_SIZE),
    moneyWon: sumMoney(stats ?? [], 'money_won'),
    moneyLost: sumMoney(stats ?? [], 'money_lost'),
    equipped: { Card: null, Chip: null, 'Profile Outline': null },
    owned: orderCollection((ownedRows ?? []) as unknown as { acquired_at: string; cosmetics: CosmeticRow }[]),
  };
  for (const row of (equippedRows ?? []) as unknown as { category: CosmeticCategory; cosmetics: CosmeticRow | null }[]) {
    if (row.cosmetics && row.category in profile.equipped) profile.equipped[row.category] = toCosmetic(row.cosmetics);
  }
  return Response.json(profile, { status: 200 });
}
