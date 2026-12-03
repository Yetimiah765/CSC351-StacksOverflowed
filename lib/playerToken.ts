import { SESSION_EXPIRES_KEY } from './session';

// SRS-103.4: a login belongs to the browser tab it was made in. Its token is
// kept in that tab's sessionStorage, which no other tab can read, so a second
// tab (or window) opened on the site starts as a guest and can't use the
// account; logging in there replaces the first tab's session (SRS-103.5).
// Every page reads and clears the token through here, never through storage
// directly, so the rule holds everywhere.
//
// Before this, the token was in localStorage, shared by every tab and kept
// after the browser closed (UR-105's gap: the next person to open the site
// was still logged in).

export const TOKEN_KEY = 'player_token';
// SRS-103.6: a random name for this tab's login, made at login, which a
// duplicated tab copies with the rest of the tab's storage. Tabs compare it
// (not the token, which never leaves the tab) to find a copy.
export const LOGIN_ID_KEY = 'player_login_id';
// A login the server has just refused (any request's 401), kept only so the
// login form can ask why and say so (takeRefusedLoginReason()); the token no
// longer works anywhere.
export const REFUSED_TOKEN_KEY = 'player_token_refused';

/** This tab's login token, or null for a guest (or if storage is blocked). */
export function getPlayerToken(): string | null {
  try {
    return sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

/** Keeps a new login in this tab: its token and, if known, when it ends (SRS-105.7). */
export function savePlayerLogin(token: string, expiresAt?: string | null): void {
  try {
    sessionStorage.setItem(TOKEN_KEY, token);
    sessionStorage.setItem(LOGIN_ID_KEY, newLoginId());
    sessionStorage.removeItem(REFUSED_TOKEN_KEY);
    if (expiresAt) sessionStorage.setItem(SESSION_EXPIRES_KEY, expiresAt);
    else sessionStorage.removeItem(SESSION_EXPIRES_KEY);
  } catch {
    // Storage blocked: this tab stays a guest.
  }
}

/** Forgets this tab's login (logging out, or a login the server has refused). */
export function forgetPlayerToken(): void {
  try {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(LOGIN_ID_KEY);
    sessionStorage.removeItem(SESSION_EXPIRES_KEY);
  } catch {
    // Nothing to clear.
  }
}

/** This tab's login's name (SRS-103.6), made now for a login from before there were names. */
export function getLoginId(): string | null {
  try {
    if (!sessionStorage.getItem(TOKEN_KEY)) return null;
    let id = sessionStorage.getItem(LOGIN_ID_KEY);
    if (!id) {
      id = newLoginId();
      sessionStorage.setItem(LOGIN_ID_KEY, id);
    }
    return id;
  } catch {
    return null;
  }
}

function newLoginId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
}

/**
 * Forgets this tab's login because the server refused it (a 401), keeping the
 * refused token aside so the login form can say why it ended: the tab closed
 * (SRS-105.2), a newer login replaced it (SRS-103.5) or it ran out
 * (SRS-105.7). Whichever part of the page hears the 401 first, the reason
 * isn't lost. A login ended on purpose (logging out, the expiry timer, a
 * duplicated tab) uses forgetPlayerToken(), and says its own reason.
 */
export function forgetRefusedLogin(): void {
  const token = getPlayerToken();
  forgetPlayerToken();
  if (!token) return;
  try {
    sessionStorage.setItem(REFUSED_TOKEN_KEY, token);
  } catch {
    // The login form just won't say why.
  }
}

/**
 * Why the login refused in this tab ended, asked once of the server (its
 * check-in, POST /api/auth/heartbeat) with the refused token, which is then
 * thrown away. Null if there's none, or the server can't say.
 */
export async function takeRefusedLoginReason(): Promise<'expired' | 'replaced' | 'closed' | null> {
  let token: string | null = null;
  try {
    token = sessionStorage.getItem(REFUSED_TOKEN_KEY);
    sessionStorage.removeItem(REFUSED_TOKEN_KEY);
  } catch {
    return null;
  }
  if (!token) return null;
  try {
    const res = await fetch('/api/auth/heartbeat', { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
    if (res.status !== 401) return null;
    const reason = ((await res.json().catch(() => null)) as { reason?: string } | null)?.reason;
    return reason === 'expired' || reason === 'closed' || reason === 'replaced' ? reason : 'replaced';
  } catch {
    return null;
  }
}

/** When this tab's login ends (an ISO time), if known. */
export function getLoginEnd(): string | null {
  try {
    return sessionStorage.getItem(SESSION_EXPIRES_KEY);
  } catch {
    return null;
  }
}

/** A new end for this tab's login, after "Stay logged in" (SRS-105.8). */
export function setLoginEnd(expiresAt: string): void {
  try {
    sessionStorage.setItem(SESSION_EXPIRES_KEY, expiresAt);
  } catch {
    // Storage blocked: the server still decides when the login ends.
  }
}

/**
 * SRS-105.3: ends and forgets a login an older version of the site kept in
 * localStorage, which every tab shared and which outlived the browser, so
 * reopening the site never picks it up again. It's removed from this
 * browser, then its session is logged out on the server (if it's still the
 * account's; a newer login has replaced it otherwise).
 */
export async function endOldSharedLogin(): Promise<void> {
  let oldToken: string | null = null;
  try {
    oldToken = localStorage.getItem(TOKEN_KEY);
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(SESSION_EXPIRES_KEY);
  } catch {
    return;
  }
  if (!oldToken) return;
  try {
    await fetch('/api/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${oldToken}` }, keepalive: true });
  } catch {
    // Not reached: the old session still runs out by itself (SRS-105.7).
  }
}
