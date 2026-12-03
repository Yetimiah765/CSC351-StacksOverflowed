'use client';

import { useEffect, useState } from 'react';
import { INSTALLED_CHARACTERS_URL, characterToDraw } from '../../lib/characters';
import { getPlayerToken } from '../../lib/playerToken';

/**
 * The ids of the characters whose models have been added to the site
 * (public/models/characters/installed.json, written by
 * scripts/addCharacters.ts). Empty until it loads, or when there are none.
 */
export function useInstalledCharacters(): string[] {
  const [installed, setInstalled] = useState<string[]>([]);
  useEffect(() => {
    let cancelled = false;
    fetch(INSTALLED_CHARACTERS_URL)
      .then((res) => (res.ok ? res.json() : []))
      .then((ids: unknown) => {
        if (!cancelled && Array.isArray(ids)) setInstalled(ids.filter((id): id is string => typeof id === 'string'));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  return installed;
}

/**
 * The model the player walks the casino floor as: the character a logged-in
 * player picked on their profile, once its file has been added, else
 * undefined (Michelle). Once known it's kept after they log out at the
 * doors, so they don't change into someone else as they walk out.
 */
export function usePlayerModelUrl(member: boolean): string | undefined {
  const installed = useInstalledCharacters();
  const [chosen, setChosen] = useState<string | null>(null);

  useEffect(() => {
    if (!member) return;
    const token = getPlayerToken();
    if (!token) return;
    let cancelled = false;
    fetch('/api/profile/character', { headers: { Authorization: `Bearer ${token}` } })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { characterId?: string } | null) => {
        if (!cancelled && body?.characterId) setChosen(body.characterId);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [member]);

  if (!chosen) return undefined;
  const character = characterToDraw(chosen, installed);
  return character.id === 'michelle' ? undefined : character.modelUrl;
}
