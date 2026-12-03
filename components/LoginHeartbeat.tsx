'use client';

import { useEffect } from 'react';
import { endOldSharedLogin, forgetPlayerToken, getPlayerToken } from '../lib/playerToken';
import { HEARTBEAT_MS, LOGIN_CLOSED_KEY, LOGIN_REPLACED_KEY, SESSION_EXPIRED_KEY } from '../lib/session';

// SRS-103.5: when the account logs in from another tab or device, the newer
// login replaces this tab's session on the server. This tab finds out within
// HEARTBEAT_MS (and at once on coming back to it), forgets its login and
// goes to the login form, which says why (LOGIN_REPLACED_KEY, or the login
// having run out, SESSION_EXPIRED_KEY). Rendered once, by app/layout.tsx;
// it does nothing for a guest. A failed check (no connection, a 500) changes
// nothing: only the server saying the login has ended logs the tab out.
// SRS-105.2: as the tab closes, it tells the server (POST /api/auth/closing),
// which ends the login unless the page comes straight back and checks in (a
// reload). Not when the page goes into the back/forward cache, from which it
// can come back as it was; a tab closed from there stops checking in, and the
// server ends its login after SILENCE_MS.
export default function LoginHeartbeat() {
  useEffect(() => {
    let leaving = false;
    // SRS-105.3: a login kept by an older version of the site, in storage
    // every tab shared and that outlived the browser, is ended, not reused.
    endOldSharedLogin();

    const beat = async () => {
      const token = getPlayerToken();
      if (!token || leaving) return;
      let reason: string | undefined;
      try {
        const res = await fetch('/api/auth/heartbeat', { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
        if (res.status !== 401) return;
        reason = ((await res.json().catch(() => null)) as { reason?: string } | null)?.reason;
      } catch {
        return;
      }
      // Still the same login here (not logged out or replaced meanwhile in this tab).
      if (leaving || getPlayerToken() !== token) return;
      leaving = true;
      forgetPlayerToken();
      try {
        sessionStorage.setItem(reason === 'expired' ? SESSION_EXPIRED_KEY : reason === 'closed' ? LOGIN_CLOSED_KEY : LOGIN_REPLACED_KEY, '1');
      } catch {
        // The login form just won't say why.
      }
      window.location.assign('/login');
    };

    beat();
    const timer = window.setInterval(beat, HEARTBEAT_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') beat();
    };
    document.addEventListener('visibilitychange', onVisible);

    const onPageHide = (event: PageTransitionEvent) => {
      if (event.persisted) return;
      const token = getPlayerToken();
      if (!token || leaving) return;
      try {
        navigator.sendBeacon('/api/auth/closing', new Blob([JSON.stringify({ token })], { type: 'application/json' }));
      } catch {
        // Not sent: the server ends the login after SILENCE_MS instead.
      }
    };
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, []);

  return null;
}
