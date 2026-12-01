'use client';

import { useCallback, useEffect, useState } from 'react';

// SRS-NFR-109 (WCAG 2.2.2, Pause, Stop, Hide): the sign-up and login screens
// keep things moving beside the form for as long as they're open (the falling
// cards and chips, the header's scenes), so they offer a way to pause them.
// Pausing adds MOTION_PAUSED_CLASS to the screen, which stops every CSS
// animation in it (app/globals.css); CasinoMoments also stops its own clock.
// With reduced motion nothing moves, so the button isn't shown.

export const MOTION_PAUSED_CLASS = 'motion-paused';

// sessionStorage: the choice holds for this tab, across the two screens.
const KEY = 'auth-motion-paused';

export function useMotionPause() {
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    try {
      if (sessionStorage.getItem(KEY) === '1') setPaused(true);
    } catch {
      // Storage blocked: start playing.
    }
  }, []);
  const toggle = useCallback(() => {
    setPaused((was) => {
      try {
        sessionStorage.setItem(KEY, was ? '0' : '1');
      } catch {
        // Storage blocked: the choice lasts for this screen only.
      }
      return !was;
    });
  }, []);
  return { paused, toggle };
}

export function PauseMotionButton({ paused, onToggle }: { paused: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={paused}
      onClick={onToggle}
      className="absolute right-3 top-3 z-10 flex items-center gap-1.5 rounded-full bg-black/70 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-black/85 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 motion-reduce:hidden"
    >
      <span aria-hidden="true">{paused ? '▶' : '❚❚'}</span>
      {paused ? 'Play animation' : 'Pause animation'}
    </button>
  );
}
