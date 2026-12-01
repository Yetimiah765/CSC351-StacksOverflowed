'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { notifyBalanceChanged } from '../lib/balanceEvents';
import { logOut } from '../lib/logOut';
import { SESSION_EXPIRED_KEY, SESSION_EXPIRES_KEY, sessionAction } from '../lib/session';
import LoginExpiryWarning from './LoginExpiryWarning';

// How often each tab looks at the clock. A timer set for the exact end could
// be held back in a background tab, so the tab checks every so often, and
// again when it comes back into view. While the warning is up it ticks every
// second, for its countdown.
const CHECK_MS = 15_000;
const COUNTDOWN_MS = 1_000;

const STAY_FAILED = 'Could not keep you logged in. Please try again.';

// SRS-105.7: a login lasts 3 hours. When it ends, every open tab of the site
// forgets the token and goes to the login form, which says the login has
// expired (SESSION_EXPIRED_KEY). The server refuses the old token anyway
// (getPlayerIdForToken).
// SRS-105.8: two minutes before that, every open tab shows LoginExpiryWarning.
// Stay logged in asks POST /api/auth/extend for a new 3-hour login and saves
// its end under SESSION_EXPIRES_KEY; the other tabs see that change (the
// storage event) and close their warnings too.
// Rendered once, by app/layout.tsx.
export default function SessionExpiry() {
  // When the login ends (ms), while the warning is showing; null otherwise.
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const signedOut = useRef(false);

  const signOut = useCallback(() => {
    if (signedOut.current) return;
    signedOut.current = true;
    try {
      localStorage.removeItem('player_token');
      localStorage.removeItem(SESSION_EXPIRES_KEY);
      sessionStorage.setItem(SESSION_EXPIRED_KEY, '1');
    } catch {
      // Nothing more to clear.
    }
    window.location.assign('/login');
  }, []);

  const check = useCallback(() => {
    if (signedOut.current) return;
    let action: ReturnType<typeof sessionAction> = 'none';
    let expiresAt: string | null = null;
    try {
      expiresAt = localStorage.getItem(SESSION_EXPIRES_KEY);
      action = sessionAction(localStorage.getItem('player_token'), expiresAt);
    } catch {
      return; // Storage blocked: the server still refuses an old token.
    }
    setNow(Date.now());
    if (action === 'sign-out') signOut();
    else if (action === 'warn') setEndsAt(Date.parse(expiresAt as string));
    else {
      // Still well inside the login, or logged out: no warning.
      setEndsAt(null);
      setError('');
    }
  }, [signOut]);

  useEffect(() => {
    check();
    const timer = window.setInterval(check, CHECK_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('storage', check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('storage', check);
    };
  }, [check]);

  // The countdown, while the warning is up.
  useEffect(() => {
    if (endsAt === null) return;
    const timer = window.setInterval(check, COUNTDOWN_MS);
    return () => window.clearInterval(timer);
  }, [endsAt, check]);

  const stay = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/auth/extend', {
        method: 'POST',
        headers: { Authorization: `Bearer ${localStorage.getItem('player_token') ?? ''}` },
      });
      // Ended already, or replaced by a login elsewhere: log in again.
      if (res.status === 401) return signOut();
      const data = (await res.json().catch(() => null)) as { expiresAt?: string; error?: string } | null;
      if (!res.ok || !data?.expiresAt) return setError(data?.error || STAY_FAILED);
      localStorage.setItem(SESSION_EXPIRES_KEY, data.expiresAt);
      setEndsAt(null);
    } catch {
      setError('Could not keep you logged in. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  const logOutNow = async () => {
    setBusy(true);
    signedOut.current = true;
    await logOut();
    notifyBalanceChanged();
    window.location.assign('/');
  };

  if (endsAt === null) return null;
  return <LoginExpiryWarning timeLeftMs={endsAt - now} busy={busy} error={error} onStay={stay} onLogOut={logOutNow} />;
}
