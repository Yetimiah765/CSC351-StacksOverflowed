'use client';

import { useEffect, useState } from 'react';
import { getPlayerToken } from '../lib/playerToken';

/**
 * Whether a player is signed in in this tab (has a `player_token`,
 * SRS-103.4), for the home page's links: null until checked on the client,
 * since sessionStorage isn't available during server rendering.
 */
export function useSignedIn(): boolean | null {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);

  useEffect(() => {
    setSignedIn(Boolean(getPlayerToken()));
  }, []);

  return signedIn;
}

/** SRS-108.2/108.3: logged-in players go to the game; guests go to log in. */
export function playHref(signedIn: boolean | null, href: string): string {
  return signedIn ? href : '/login';
}
