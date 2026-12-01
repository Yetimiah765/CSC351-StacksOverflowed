'use client';

import { useEffect, useId, useRef, type KeyboardEvent } from 'react';
import { SESSION_HOURS, formatTimeLeft } from '../lib/session';

// SRS-105.8: the warning every open tab shows two minutes before a login ends,
// like a streaming service's "Are you still watching?". Stay logged in starts
// a new 3-hour login; Log out ends it now. Shown by SessionExpiry, which owns
// the clock and the requests; this only draws it.
//
// It's an alert dialog (WCAG 2.2.1 wants the warning noticed): focus goes to
// Stay logged in, Tab stays on its two buttons, and its key presses don't
// reach the page behind it (the casino floor walks on arrow keys and WASD).
export default function LoginExpiryWarning({
  timeLeftMs,
  busy,
  error,
  onStay,
  onLogOut,
}: {
  timeLeftMs: number;
  busy: boolean;
  error: string;
  onStay: () => void;
  onLogOut: () => void;
}) {
  const titleId = useId();
  const textId = useId();
  const stayButton = useRef<HTMLButtonElement>(null);
  const logOutButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    stayButton.current?.focus();
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (event.key !== 'Tab') return;
    // Keep Tab on the two buttons.
    event.preventDefault();
    const next = document.activeElement === stayButton.current ? logOutButton.current : stayButton.current;
    next?.focus();
  };

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={textId}
      onKeyDown={onKeyDown}
      onKeyUp={(event) => event.stopPropagation()}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/80 px-6 backdrop-blur-sm"
    >
      <div className="w-full max-w-md rounded-3xl border border-amber-400/50 bg-slate-900 p-6 text-slate-100 shadow-2xl shadow-black/50">
        <h2 id={titleId} className="text-xl font-semibold text-amber-200">
          Are you still there?
        </h2>
        <p id={textId} className="mt-3 text-sm leading-relaxed text-slate-300">
          For your security, a login lasts {SESSION_HOURS} hours. Yours ends in{' '}
          <span className="font-semibold tabular-nums text-white">{formatTimeLeft(timeLeftMs)}</span>.
        </p>
        {error ? <p className="mt-4 rounded-xl border border-red-800 bg-red-950/60 p-3 text-sm text-red-200">{error}</p> : null}
        <div className="mt-6 flex justify-end gap-3">
          <button
            ref={logOutButton}
            type="button"
            onClick={onLogOut}
            disabled={busy}
            className="rounded-xl border border-slate-700 bg-slate-800 px-5 py-2 text-sm transition hover:border-slate-500 disabled:opacity-50"
          >
            Log out
          </button>
          <button
            ref={stayButton}
            type="button"
            onClick={onStay}
            disabled={busy}
            className="rounded-xl bg-emerald-400 px-5 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-300 disabled:opacity-50"
          >
            {busy ? 'One moment…' : 'Stay logged in'}
          </button>
        </div>
      </div>
    </div>
  );
}
