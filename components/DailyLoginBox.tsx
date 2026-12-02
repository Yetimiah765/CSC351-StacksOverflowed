'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { notifyBalanceChanged } from '../lib/balanceEvents';
import { DAILY_LOGIN_BOX_REWARDS, formatCountdown, statusCheckDue } from '../lib/dailyLoginBox';
import SlotReveal from './SlotReveal';
import { getPlayerToken } from '../lib/playerToken';

type BoxState =
  | { kind: 'loading' }
  | { kind: 'guest' }
  | { kind: 'available' }
  // readyAt is a browser-clock time, computed from the server's msRemaining.
  | { kind: 'cooldown'; readyAt: number };

const OPEN_FAILED = 'Could not open the Daily Login Box. Please try again.';
const LOAD_FAILED = 'Could not load the Daily Login Box.';

// The Daily Login Box card on the Cosmetic Shop page (UR-128). Its state
// always comes from the server, so after a refresh or a closed tab the page
// shows the saved cooldown rather than replaying a reveal (SRS-128.16,
// SRS-128.17, SRS-128.18).
export default function DailyLoginBox() {
  const [token, setToken] = useState<string | null>(null);
  const [state, setState] = useState<BoxState>({ kind: 'loading' });
  const [opening, setOpening] = useState(false);
  const [reward, setReward] = useState<number | null>(null);
  const [showSpin, setShowSpin] = useState(false);
  const [error, setError] = useState('');
  // Why the box's status couldn't be loaded, kept apart from error so the
  // next check that gets through can clear it.
  const [loadError, setLoadError] = useState('');
  const [now, setNow] = useState(() => Date.now());

  // Resolves true once the status is known, false if the server refused.
  const loadStatus = useCallback(async (playerToken: string) => {
    const res = await fetch('/api/daily-login-box', {
      headers: { Authorization: `Bearer ${playerToken}` },
    });
    if (res.status === 401) {
      setState({ kind: 'guest' });
      return true;
    }
    const data = await res.json();
    if (!res.ok) {
      setLoadError(data.error || LOAD_FAILED);
      return false;
    }
    setLoadError('');
    setNow(Date.now());
    setState(data.available ? { kind: 'available' } : { kind: 'cooldown', readyAt: Date.now() + data.msRemaining });
    return true;
  }, []);

  useEffect(() => {
    const stored = getPlayerToken();
    setToken(stored);
    if (!stored) {
      setState({ kind: 'guest' });
      return;
    }
    loadStatus(stored).catch(() => setLoadError(LOAD_FAILED));
  }, [loadStatus]);

  // SRS-128.13 / SRS-128.14: tick the countdown each second, then re-check
  // with the server when it reaches zero, without reloading the page. A
  // check that fails is tried again every few seconds, and at once when the
  // browser is back online, until one gets through.
  useEffect(() => {
    if (state.kind !== 'cooldown') return;
    let checking = false;
    let lastFailedAt: number | null = null;
    const retryNow = () => {
      lastFailedAt = null;
    };
    window.addEventListener('online', retryNow);
    const timer = setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (!token || checking || !statusCheckDue(current, state.readyAt, lastFailedAt)) return;
      checking = true;
      loadStatus(token)
        .then((known) => {
          if (!known) lastFailedAt = Date.now();
        })
        .catch(() => {
          setLoadError(LOAD_FAILED);
          lastFailedAt = Date.now();
        })
        .finally(() => {
          checking = false;
        });
    }, 1000);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', retryNow);
    };
  }, [state, token, loadStatus]);

  async function handleOpen() {
    if (!token || opening || state.kind !== 'available') return;
    setOpening(true);
    setError('');
    setReward(null);
    try {
      const res = await fetch('/api/daily-login-box', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (res.ok) {
        // The reward is already saved (SRS-128.9) before the spin reveals it
        // (SRS-128.10), so leaving mid-spin loses nothing. The spin's
        // backdrop covers the nav bar, so the nav's balance refreshes now
        // (SRS-110.5, SRS-NFR-104) and is ready behind the pop-up without
        // spoiling the spin.
        setNow(Date.now());
        setReward(data.reward);
        setShowSpin(true);
        setState({ kind: 'cooldown', readyAt: Date.now() + data.msRemaining });
        notifyBalanceChanged();
      } else if (res.status === 409) {
        // Already opened elsewhere, e.g. in another tab (SRS-128.19).
        setNow(Date.now());
        setState({ kind: 'cooldown', readyAt: Date.now() + data.msRemaining });
        setError(data.error);
      } else if (res.status === 401) {
        setState({ kind: 'guest' });
      } else {
        // SRS-128.21: nothing was saved, so the box stays available.
        setError(data.error || OPEN_FAILED);
      }
    } catch {
      // The request may or may not have reached the server, so ask it.
      setError(OPEN_FAILED);
      loadStatus(token).catch(() => {});
    } finally {
      setOpening(false);
    }
  }

  return (
    <article className="rounded-3xl border border-amber-400/40 bg-slate-900/90 p-6 shadow-2xl shadow-black/30">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-[0.25em] text-amber-300">Free · Every 24 hours</p>
          <h2 className="mt-2 text-2xl font-semibold">Daily Login Box</h2>
          <p className="mt-1 text-sm text-slate-400">Open it for a random coin reward.</p>
        </div>

        <div className="flex flex-col items-end gap-2">
          {state.kind === 'guest' ? (
            // SRS-128.20: guests have to log in first.
            <Link
              href="/login"
              className="rounded-xl bg-emerald-400 px-5 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-300"
            >
              Log in to open
            </Link>
          ) : (
            <button
              type="button"
              onClick={handleOpen}
              // Marked unavailable rather than disabled, so it keeps the focus
              // while it opens and takes it back when the spin closes
              // (SRS-NFR-109); handleOpen ignores it then.
              aria-disabled={state.kind !== 'available' || opening || undefined}
              className="rounded-xl bg-amber-400 px-6 py-2 text-sm font-semibold text-slate-950 transition hover:bg-amber-300 aria-disabled:cursor-not-allowed aria-disabled:bg-slate-800 aria-disabled:text-slate-400"
            >
              {state.kind === 'loading' ? 'Loading…' : opening ? 'Spinning…' : 'Spin'}
            </button>
          )}
          {state.kind === 'cooldown' ? (
            <p className="text-sm text-slate-400">
              Next box in <span className="font-mono text-slate-200">{formatCountdown(state.readyAt - now)}</span>
            </p>
          ) : null}
        </div>
      </div>

      {/* SRS-128.7: every possible reward and its chance, shown before opening. */}
      <ul className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {DAILY_LOGIN_BOX_REWARDS.map((option) => (
          <li
            key={option.amount}
            className={`rounded-xl border px-3 py-2 text-center ${
              reward === option.amount && !showSpin ? 'border-amber-400 bg-amber-400/10' : 'border-slate-800 bg-slate-950/60'
            }`}
          >
            <p className="font-semibold text-slate-100">{option.amount.toLocaleString('en-US')} coins</p>
            <p className="text-xs text-slate-400">{option.percent}% chance</p>
          </li>
        ))}
      </ul>

      {reward !== null && !showSpin ? (
        <p className="mt-4 text-sm text-slate-300">
          You won <span className="font-semibold text-amber-300">{reward.toLocaleString('en-US')} coins</span> today.
        </p>
      ) : null}

      {reward !== null && showSpin ? (
        <SlotReveal reward={reward} onClose={() => setShowSpin(false)} />
      ) : null}

      {/* SRS-NFR-109: always there, so an error is read out as it appears. */}
      <div role="alert">
        {error || loadError ? (
          <p className="mt-4 rounded-xl border border-red-800 bg-red-950/60 p-3 text-sm text-red-200">{error || loadError}</p>
        ) : null}
      </div>
    </article>
  );
}
