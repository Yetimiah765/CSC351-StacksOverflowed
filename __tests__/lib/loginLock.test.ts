import { readFileSync } from 'fs';
import { createRequire } from 'module';
import { join } from 'path';
import * as React from 'react';
import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { LOCKED_TEXT, UNLOCKED_TEXT, lockFromReply, sameAccount, unlockClock } from '../../lib/loginLock';

// SRS-104.9: while an account is locked (SRS-104.8), the login form says when
// the lock ends and counts down, keeps Log in locked for that username until
// zero, then says they can try again; a screen reader hears the lock once.

// As in accessibility.test.ts: the classic JSX transform calls the global
// React, the project has no @types/react-dom, and Next's font loader only
// runs inside Next.
(globalThis as { React?: typeof React }).React = React;
const { renderToStaticMarkup } = createRequire(__filename)('react-dom/server') as {
  renderToStaticMarkup: (element: ReactElement) => string;
};
vi.mock('next/font/google', () => ({ Oswald: () => ({ className: 'font-oswald', style: { fontFamily: 'Oswald' } }) }));

const ZONE = 'America/New_York';
// 8:20:30 PM Eastern on 2026-12-01.
const NOW = Date.parse('2026-12-02T01:20:30Z');
const FIFTEEN = 15 * 60 * 1000;
const LOCKED_NOW = "Incorrect password. That's 5 wrong passwords in a row, so this account is locked for 15 minutes.";

describe('Lockout countdown (SRS-104.9)', () => {
  it('says when the lock ends on the clock, rounded up so it is never early', () => {
    expect(unlockClock(Date.parse('2026-12-02T01:35:30Z'), ZONE)).toBe('8:36 PM');
    expect(unlockClock(Date.parse('2026-12-02T01:35:00Z'), ZONE)).toBe('8:35 PM');
    expect(unlockClock(Date.parse('2026-12-01T17:05:01Z'), ZONE)).toBe('12:06 PM');
  });

  it('on the attempt that locks it, keeps the server\'s sentence and adds when it ends', () => {
    const lock = lockFromReply({ error: LOCKED_NOW, msRemaining: FIFTEEN, lockedNow: true }, 'Tester1', NOW, ZONE);
    expect(lock).toEqual({ account: 'Tester1', endsAt: NOW + FIFTEEN, text: `${LOCKED_NOW} You can try again at 8:36 PM.` });
  });

  it('on a later attempt, says it is locked and when, never "in N minutes", which would go stale beside the countdown', () => {
    const lock = lockFromReply({ error: 'Too many wrong passwords. Try again in 12 minutes.', msRemaining: 11.5 * 60_000, lockedNow: false }, 'tester1', NOW, ZONE);
    expect(lock?.text).toBe(`${LOCKED_TEXT} You can try again at 8:32 PM.`);
    expect(lock?.text).not.toMatch(/in \d+ minutes/);
  });

  it('counts from the time left the server sent, not from the clock time, so a wrong clock here can\'t lengthen or shorten it', () => {
    const lock = lockFromReply({ msRemaining: 90_000, lockedNow: false }, 'tester1', 1_000, ZONE);
    expect(lock?.endsAt).toBe(91_000);
  });

  it('has nothing to count down without a time left', () => {
    expect(lockFromReply({ error: 'Too many wrong passwords. Try again in 12 minutes.' }, 'tester1', NOW)).toBeNull();
    expect(lockFromReply({ msRemaining: 0 }, 'tester1', NOW)).toBeNull();
    expect(lockFromReply({ msRemaining: Number.NaN }, 'tester1', NOW)).toBeNull();
  });

  it('applies to the same account however it is typed, as login finds it, and to no other', () => {
    expect(sameAccount('Tester1', ' tester1 ')).toBe(true);
    expect(sameAccount('tester1', 'tester2')).toBe(false);
  });

  describe('on the form', () => {
    const box = async (props: { text: string; timeLeftMs: number | null }) => {
      const { LoginMessage } = await import('../../components/auth/LoginScreen');
      return renderToStaticMarkup(createElement(LoginMessage, { ...props, signUp: null }));
    };
    const alertOf = (html: string) => /<div role="alert">(.*?)<\/div>/.exec(html)?.[1] ?? '';

    it('announces the lock once, and counts down in a timer outside the announcement', async () => {
      const text = `${LOCKED_NOW} You can try again at 8:36 PM.`;
      const html = await box({ text, timeLeftMs: 14 * 60_000 + 32_000 });
      expect(alertOf(html)).toBe(`<p>${text.replace("'", '&#x27;')}</p>`);
      expect(alertOf(html)).not.toContain('Time left');
      expect(html).toMatch(/<p role="timer" aria-live="off"[^>]*>Time left: <span[^>]*>14:32<\/span><\/p>/);
    });

    it('starts at 15:00 and ends at 0:00', async () => {
      expect(await box({ text: LOCKED_TEXT, timeLeftMs: FIFTEEN })).toContain('>15:00</span>');
      expect(await box({ text: LOCKED_TEXT, timeLeftMs: 400 })).toContain('>0:01</span>');
      expect(await box({ text: LOCKED_TEXT, timeLeftMs: -20 })).toContain('>0:00</span>');
    });

    it('shows no timer for any other message', async () => {
      const html = await box({ text: 'Incorrect password.', timeLeftMs: null });
      expect(alertOf(html)).toBe('<p>Incorrect password.</p>');
      expect(html).not.toContain('role="timer"');
    });
  });

  it('locks Log in for that username only, ticks every second and says when it is over', () => {
    const source = readFileSync(join(__dirname, '../../components/auth/LoginScreen.tsx'), 'utf8');
    expect(source).toContain('const lockedHere = lock !== null && sameAccount(username, lock.account);');
    expect(source).toContain('disabled={loading || lockedHere}');
    expect(source).toMatch(/event\.preventDefault\(\);\s*if \(lockedHere\) return;/);
    expect(source).toContain('window.setInterval(tick, 1000)');
    expect(source).toContain('if (sameAccount(typed.current, lock.account)) setNotice(UNLOCKED_TEXT);');
    expect(UNLOCKED_TEXT).toBe('You can try again now.');
    // The notice goes in the always-present status region, so it's read out.
    expect(source).toMatch(/<div role="status">\s*\{notice \?/);
  });
});
