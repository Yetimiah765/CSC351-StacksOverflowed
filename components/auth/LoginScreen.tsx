'use client';

import { useEffect, useRef, useState } from 'react';
import AuthLink, { type AuthLinkTo } from './AuthLink';
import CardsAndChipsBackground from './CardsAndChipsBackground';
import PokerWinHeader from './PokerWinHeader';
import { MOTION_PAUSED_CLASS, PauseMotionButton, useMotionPause } from './PauseMotion';
import { type LoginLock, UNLOCKED_TEXT, lockFromReply, sameAccount } from '../../lib/loginLock';
import { savePlayerLogin, takeRefusedLoginReason } from '../../lib/playerToken';
import { CLOSED_NOTICE, DUPLICATED_NOTICE, LOGIN_CLOSED_KEY, LOGIN_DUPLICATED_KEY, LOGIN_REPLACED_KEY, REPLACED_NOTICE, SESSION_EXPIRED_KEY, formatTimeLeft } from '../../lib/session';

// The login screen, shared by the login page and the lobby's check-in
// tablet (SRS-103.13), which differ only in what its links do, what happens
// once the player's logged in, and whether it fills the window or the
// tablet.

interface Props {
  /** Just signed up with this username (SRS-101.15): fill it in, say so, and wait in the password box. */
  registered?: string | null;
  /** Logged in: the session's token is already stored. */
  onLoggedIn: () => void;
  /** Where "create one here" (and "sign up", for an account that isn't found) goes. */
  signUp: AuthLinkTo;
  /** On the check-in tablet: fill it, and leave out "Back to home". */
  onTablet?: boolean;
}

export default function LoginScreen({ registered, onLoggedIn, signUp, onTablet = false }: Props) {
  const motion = useMotionPause();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [accountNotFound, setAccountNotFound] = useState(false);
  const [notice, setNotice] = useState('');
  const passwordRef = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(false);
  // SRS-104.9: the account locked after too many wrong passwords (SRS-104.8),
  // counted down to the second. It applies only while that username is typed.
  const [lock, setLock] = useState<LoginLock | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const typed = useRef(username);
  typed.current = username;
  const lockedHere = lock !== null && sameAccount(username, lock.account);

  // SRS-105.7: sent here because the login ran out.
  // SRS-103.5: sent here because the account logged in from another tab or device.
  useEffect(() => {
    try {
      if (sessionStorage.getItem(SESSION_EXPIRED_KEY) === '1') {
        sessionStorage.removeItem(SESSION_EXPIRED_KEY);
        setNotice('Your login has expired. Log in again.');
      } else if (sessionStorage.getItem(LOGIN_REPLACED_KEY) === '1') {
        sessionStorage.removeItem(LOGIN_REPLACED_KEY);
        setNotice(REPLACED_NOTICE);
      } else if (sessionStorage.getItem(LOGIN_DUPLICATED_KEY) === '1') {
        // SRS-103.7: this tab, or its copy, was a duplicate.
        sessionStorage.removeItem(LOGIN_DUPLICATED_KEY);
        setNotice(DUPLICATED_NOTICE);
      } else if (sessionStorage.getItem(LOGIN_CLOSED_KEY) === '1') {
        // SRS-105.2: the server heard this tab close, or stop checking in.
        sessionStorage.removeItem(LOGIN_CLOSED_KEY);
        setNotice(CLOSED_NOTICE);
      } else {
        // A page here was refused (a 401) and dropped the login before
        // anything said why: ask now (SRS-105.3, a tab restored after its
        // login ended; SRS-103.5; SRS-105.7).
        takeRefusedLoginReason().then((reason) => {
          if (reason === 'closed') setNotice(CLOSED_NOTICE);
          else if (reason === 'expired') setNotice('Your login has expired. Log in again.');
          else if (reason === 'replaced') setNotice(REPLACED_NOTICE);
        });
      }
    } catch {
      // Storage blocked: no notice, the form still works.
    }
  }, []);

  // SRS-101.15: coming straight from sign-up, the new username is filled in
  // and the cursor waits in the password box.
  useEffect(() => {
    if (!registered) return;
    setUsername(registered);
    setNotice('Account created. Log in with your new password.');
    passwordRef.current?.focus();
  }, [registered]);

  // SRS-104.9: tick every second; at zero, unlock and say so.
  useEffect(() => {
    if (!lock) return;
    const tick = () => {
      const time = Date.now();
      if (time < lock.endsAt) return setNow(time);
      setLock(null);
      if (sameAccount(typed.current, lock.account)) setNotice(UNLOCKED_TEXT);
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [lock]);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lockedHere) return;
    setLoading(true);
    setMessage('');
    setNotice('');
    setAccountNotFound(false);

    const response = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });

    const data = await response.json();
    setLoading(false);
    if (response.ok) {
      // SRS-103.4: the login is this tab's only, with when it ends (SRS-105.7, for SessionExpiry).
      if (data?.token) savePlayerLogin(data.token, data.expiresAt);
      onLoggedIn();
    } else {
      // SRS-104.9: a lock says how long is left, so count it down.
      const locked = response.status === 429 ? lockFromReply(data ?? {}, username, Date.now()) : null;
      if (locked) {
        setNow(Date.now());
        setLock(locked);
      } else setMessage(data.error || 'Login failed.');
      setAccountNotFound(Boolean(data?.accountNotFound));
    }
  }

  // SRS-103.9: the same wide form as sign-up (SRS-101.12), username and
  // password side by side (stacked on a phone), and no website name of its
  // own, since the nav bar shows it (SRS-107.5). SRS-103.10: sign-up's
  // falling cards and chips (SRS-101.13) behind it, and its own header across
  // the top: one animation of a won poker hand, its pot stacked into towers.
  return (
    <main className={`relative ${onTablet ? 'min-h-full' : 'min-h-page'} bg-slate-950 text-slate-100 flex items-center justify-center px-6 py-10 ${motion.paused ? MOTION_PAUSED_CLASS : ''}`}>
      <CardsAndChipsBackground />
      <section className="relative w-full max-w-4xl rounded-3xl border border-slate-800 bg-slate-900/90 p-8 shadow-2xl shadow-black/40 sm:p-12 sm:pb-16">
        <div className="relative -mx-8 -mt-8 mb-10 overflow-hidden rounded-t-[23px] border-b border-white/10 sm:-mx-12 sm:-mt-12">
          <PokerWinHeader />
          <PauseMotionButton paused={motion.paused} onToggle={motion.toggle} />
        </div>
        <h1 className="text-4xl font-semibold sm:text-5xl">Welcome back</h1>
        {/* SRS-NFR-109: the notice's and the error's live regions are always
            on the page and only their text comes and goes. VoiceOver with
            Safari often says nothing about a live region that arrives with its
            text already in it, which left "Incorrect password." unread. */}
        <div role="status">
          {notice ? <p className="mt-6 rounded-xl border border-emerald-800 bg-emerald-900/30 p-3 text-base text-emerald-200">{notice}</p> : null}
        </div>

        <form onSubmit={handleSubmit} className="mt-12 grid items-start gap-x-6 gap-y-10 sm:grid-cols-2">
          <label className="block text-base text-slate-200">
            Username
            <input
              type="text"
              value={username}
              autoComplete="username"
              onChange={(event) => setUsername(event.target.value)}
              required
              className="mt-2 w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-5 text-lg text-slate-100 outline-none transition focus:border-emerald-400"
              placeholder="your_username"
            />
          </label>

          <label className="block text-base text-slate-200">
            Password
            <input
              ref={passwordRef}
              type="password"
              value={password}
              autoComplete="current-password"
              onChange={(event) => setPassword(event.target.value)}
              required
              className="mt-2 w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-5 text-lg text-slate-100 outline-none transition focus:border-emerald-400"
              placeholder="••••••••"
            />
          </label>

          <button
            type="submit"
            disabled={loading || lockedHere}
            className="mt-4 w-full rounded-xl bg-emerald-400 px-4 py-5 text-lg font-semibold text-slate-950 transition hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-70 sm:col-span-2"
          >
            {loading ? 'Signing in…' : 'Log in'}
          </button>
        </form>

        <LoginMessage
          text={lockedHere ? lock.text : message}
          signUp={!lockedHere && accountNotFound ? signUp : null}
          timeLeftMs={lockedHere ? lock.endsAt - now : null}
        />

        <div className="mt-12 flex flex-wrap justify-between gap-x-6 gap-y-2 text-base text-slate-300">
          <p>
            Need an account?{' '}
            <AuthLink to={signUp} className="text-emerald-300 underline underline-offset-2 hover:text-emerald-200">
              Create one here
            </AuthLink>
          </p>
          {onTablet ? null : (
            <p>
              Back to <AuthLink to={{ href: '/' }} className="text-emerald-300 underline underline-offset-2 hover:text-emerald-200">home</AuthLink>
            </p>
          )}
        </div>
      </section>
    </main>
  );
}

// The box under the form: the lock for the typed username (SRS-104.9) or the
// latest error, in an alert region that's always on the page so each new one
// is read out once (SRS-NFR-109). The countdown sits outside that region, as
// a timer, so a screen reader doesn't read it out every second.
export function LoginMessage({ text, signUp, timeLeftMs }: { text: string; signUp: AuthLinkTo | null; timeLeftMs: number | null }) {
  return (
    <div className={text ? 'mt-4 rounded-xl border border-slate-700 bg-slate-800/80 p-3 text-base text-slate-100' : undefined}>
      <div role="alert">
        {text ? (
          <p>
            {text}
            {/* SRS-104.7: no such account, so offer to make one. */}
            {signUp ? (
              <>
                {' '}
                <AuthLink to={signUp} className="font-semibold text-emerald-300 underline underline-offset-2 hover:text-emerald-200">
                  Sign up
                </AuthLink>{' '}
                to create an account.
              </>
            ) : null}
          </p>
        ) : null}
      </div>
      {text && timeLeftMs !== null ? (
        <p role="timer" aria-live="off" className="mt-2 text-sm text-slate-300">
          Time left: <span className="font-semibold tabular-nums text-white">{formatTimeLeft(timeLeftMs)}</span>
        </p>
      ) : null}
    </div>
  );
}
