// SRS-104.9: what the login form shows while an account is locked after too
// many wrong passwords (SRS-104.8). Safe for the browser: no server imports.
//
// The form announces the lock once (its alert region), with the time it ends
// on the clock, which never goes stale, and counts down separately in a timer
// that a screen reader doesn't read out every second.

export interface LoginLock {
  /** The username the lock was reported for, as typed. */
  account: string;
  /** When the lock ends, by this browser's clock (ms). */
  endsAt: number;
  /** The sentence announced once: why it's locked and when it ends. */
  text: string;
}

/** What a locked reply (429) from POST /api/auth/login carries. */
export interface LockedReply {
  error?: string;
  msRemaining?: number;
  lockedNow?: boolean;
}

export const LOCKED_TEXT = 'Too many wrong passwords, so this account is locked.';
export const UNLOCKED_TEXT = 'You can try again now.';

/** The same account as the login route finds it: ignoring capitals and spaces round it. */
export function sameAccount(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** When the lock ends on the clock, rounded up to the minute so it's never early: "8:36 PM". */
export function unlockClock(endsAt: number, timeZone?: string): string {
  const minute = Math.ceil(endsAt / 60_000) * 60_000;
  return new Date(minute).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone });
}

/**
 * The lock a reply describes, or null if it doesn't say how long is left.
 * The time left comes from the server, so a wrong clock here only shifts the
 * clock time shown, never the length of the countdown.
 */
export function lockFromReply(reply: LockedReply, account: string, now: number, timeZone?: string): LoginLock | null {
  if (typeof reply.msRemaining !== 'number' || !(reply.msRemaining > 0)) return null;
  const endsAt = now + reply.msRemaining;
  // The attempt that locked it says so ("…locked for 15 minutes."); later ones
  // get a shorter line, since the server's "Try again in N minutes." would
  // go stale beside the countdown.
  const why = reply.lockedNow && reply.error ? reply.error : LOCKED_TEXT;
  return { account, endsAt, text: `${why} You can try again at ${unlockClock(endsAt, timeZone)}.` };
}
