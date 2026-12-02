// How long a login lasts (SRS-105.7), shared by the server, which refuses an
// older session, and the browser, which signs the player out of the tab when
// it ends. Kept free of Node-only imports.

export const SESSION_HOURS = 3;
export const SESSION_MS = SESSION_HOURS * 60 * 60 * 1000;

// SRS-105.8: how long before the end the tab warns the player and offers to
// keep them logged in (WCAG 2.2.1 asks for at least 20 seconds).
export const SESSION_WARNING_MS = 2 * 60 * 1000;

// sessionStorage: when this tab's login ends (an ISO time, from login; lib/playerToken.ts).
export const SESSION_EXPIRES_KEY = 'player_token_expires_at';
// sessionStorage: set when a login has just expired, so the login form can say so.
export const SESSION_EXPIRED_KEY = 'session-expired';
// sessionStorage: set when this tab's login was replaced by a newer one
// (SRS-103.5), so the login form can say so.
export const LOGIN_REPLACED_KEY = 'login-replaced';
export const REPLACED_NOTICE = 'Your account was logged in from another tab or device, so you were logged out here. Log in again to use it here.';

// SRS-103.5: how often the logged-in tab checks its login is still the
// account's (LoginHeartbeat, POST /api/auth/heartbeat).
export const HEARTBEAT_MS = 30 * 1000;

/** Whether a session that started at `startedAt` has run out. */
export function sessionExpired(startedAt: string | number | Date, now: number = Date.now()): boolean {
  const started = new Date(startedAt).getTime();
  return Number.isFinite(started) && now - started >= SESSION_MS;
}

/** What a tab should do about its login now: nothing (no login, or no known
 * end), keep waiting, warn that it ends soon (SRS-105.8), or sign the player
 * out because it has ended. */
export function sessionAction(token: string | null, expiresAt: string | null, now: number = Date.now()): 'none' | 'wait' | 'warn' | 'sign-out' {
  if (!token || !expiresAt) return 'none';
  const ends = Date.parse(expiresAt);
  if (!Number.isFinite(ends)) return 'none';
  if (now >= ends) return 'sign-out';
  return ends - now <= SESSION_WARNING_MS ? 'warn' : 'wait';
}

/** The time left, as the warning shows it: 1:42, 0:05. */
export function formatTimeLeft(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
