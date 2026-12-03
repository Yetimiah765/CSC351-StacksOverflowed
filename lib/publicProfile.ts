// Where a player's public profile lives (UR-121). Every link to one is built
// here, so they all point at the real page (app/players/[playerId]): your
// own profile's "View your public profile" and the poker table's seats
// (SRS-121.1). Profiles open by player id only (SRS-121.2).
export function publicProfilePath(playerId: string | number): string {
  return `/players/${encodeURIComponent(String(playerId))}`;
}

// A profile opens only while the player sits at a poker table, or for the
// player themself (SRS-121.2, bug #1129). Otherwise the page and the poker
// table's window say this, which doesn't give away whether the player exists.
export const PROFILE_NOT_OPEN_TITLE = 'Profile not available';
export const PROFILE_NOT_OPEN =
  "This player isn't at a poker table right now, or there's no such player. A player's public profile opens from their seat at a poker table while they're playing, and yours always opens from your own profile.";
