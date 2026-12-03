'use client';

import { useEffect, useState } from 'react';
import { CHARACTERS, DEFAULT_CHARACTER_ID, isInstalled, type Character } from '../../lib/characters';
import { getPlayerToken } from '../../lib/playerToken';
import { useInstalledCharacters } from '../casinoFloor/usePlayerCharacter';

// The profile page's casino character section: who the player walks the 3D
// casino floor as (lib/characters.ts). The current one has a green border,
// as an equipped cosmetic does; clicking another selects it, and Confirm saves
// it (POST /api/profile/character). Characters whose model hasn't been added
// to the site yet are shown but can't be picked.
export default function CharacterSection() {
  const installed = useInstalledCharacters();
  const [current, setCurrent] = useState<string | null>(null);
  const [selected, setSelected] = useState<Character | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetch('/api/profile/character', { headers: { Authorization: `Bearer ${getPlayerToken() ?? ''}` } })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (res.ok) setCurrent(body.characterId ?? DEFAULT_CHARACTER_ID);
        else setLoadError(body.error ?? 'Could not load your character.');
      })
      .catch(() => {
        if (!cancelled) setLoadError('Could not load your character.');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function confirm() {
    if (!selected) return;
    setSaving(true);
    setError('');
    try {
      const res = await fetch('/api/profile/character', {
        method: 'POST',
        headers: { 'content-type': 'application/json', Authorization: `Bearer ${getPlayerToken() ?? ''}` },
        body: JSON.stringify({ characterId: selected.id }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        setCurrent(selected.id);
        setSelected(null);
      } else {
        setError(body.error ?? 'Could not save your character.');
      }
    } catch {
      setError('Could not save your character.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="rounded-3xl border border-slate-800 bg-slate-900/90 p-6 shadow-2xl shadow-black/30 sm:p-8">
      <div className="flex min-h-[2.25rem] flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-semibold">Casino character</h2>
          <p className="mt-1 text-sm text-slate-400">Who you walk the casino floor as.</p>
        </div>
        {selected ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-slate-300">Walk as {selected.name}?</span>
            <button
              type="button"
              onClick={() => {
                setSelected(null);
                setError('');
              }}
              disabled={saving}
              className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1 text-sm transition hover:border-slate-500 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={confirm}
              disabled={saving}
              className="rounded-lg bg-emerald-400 px-3 py-1 text-sm font-semibold text-slate-950 transition hover:bg-emerald-300 disabled:opacity-50"
            >
              {saving ? 'Saving…' : 'Confirm'}
            </button>
          </div>
        ) : null}
      </div>

      {error ? <p className="mt-2 text-sm text-red-300">{error}</p> : null}
      {loadError ? <p className="mt-4 text-sm text-red-300">{loadError}</p> : null}
      {current === null && !loadError ? <p className="mt-4 text-sm text-slate-400">Loading your character…</p> : null}

      {current !== null ? (
        <ul className="mt-4 flex flex-wrap gap-3">
          {CHARACTERS.map((character) => {
            const available = isInstalled(character.id, installed);
            const isCurrent = current === character.id;
            const isPicked = selected?.id === character.id;
            return (
              <li key={character.id} className="w-24">
                <button
                  type="button"
                  disabled={!available || saving}
                  onClick={() => {
                    setError('');
                    setSelected(isCurrent ? null : character);
                  }}
                  aria-pressed={isCurrent || isPicked}
                  aria-label={`${character.name}${isCurrent ? ' (current)' : available ? '' : ' (not added yet)'}`}
                  className={`flex h-24 w-24 items-center justify-center overflow-hidden rounded-xl border-2 bg-slate-950 transition ${
                    isCurrent
                      ? 'border-emerald-400'
                      : isPicked
                        ? 'border-slate-100'
                        : available
                          ? 'border-slate-800 hover:border-slate-500'
                          : 'cursor-not-allowed border-slate-800 opacity-40'
                  }`}
                >
                  <Portrait character={character} />
                </button>
                <p className="mt-1 truncate text-center text-xs text-slate-300">{character.name}</p>
                {isCurrent ? <p className="text-center text-[11px] font-semibold text-emerald-300">Current</p> : null}
                {!available ? <p className="text-center text-[11px] text-slate-500">Not added yet</p> : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}

// The character's head-and-shoulders picture (scripts/characterPortraits.ts),
// or a plain figure with their initial if it hasn't been rendered yet.
function Portrait({ character }: { character: Character }) {
  const [missing, setMissing] = useState(false);
  if (missing) return <Figure name={character.name} />;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a small static picture; next/image adds nothing here
    <img
      src={character.portraitUrl}
      alt=""
      width={96}
      height={96}
      loading="lazy"
      onError={() => setMissing(true)}
      className="h-full w-full object-cover"
    />
  );
}

function Figure({ name }: { name: string }) {
  return (
    <svg viewBox="0 0 40 48" className="h-14 w-12" aria-hidden="true">
      <circle cx="20" cy="11" r="8" fill="#334155" />
      <path d="M6 46c0-10 6-18 14-18s14 8 14 18z" fill="#334155" />
      <text x="20" y="15" textAnchor="middle" fontSize="10" fontWeight="700" fill="#e2e8f0">
        {name[0]}
      </text>
    </svg>
  );
}
