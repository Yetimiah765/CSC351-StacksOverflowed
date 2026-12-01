import { readFileSync } from 'fs';
import { createRequire } from 'module';
import { join } from 'path';
import * as React from 'react';
import { createElement, type ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import LoginExpiryWarning from '../../components/LoginExpiryWarning';
import { SESSION_WARNING_MS, formatTimeLeft, sessionAction } from '../../lib/session';

// SRS-105.8: two minutes before a login ends, every open tab warns the player
// and offers to keep them logged in (found by SRS-NFR-109's check: WCAG 2.2.1
// wants a time limit to come with a warning and a way to extend it).

// As in deleteAccountDialog.test.ts: Vitest's classic JSX transform calls the
// global React, and the project has no @types/react-dom.
(globalThis as { React?: typeof React }).React = React;
const { renderToStaticMarkup } = createRequire(__filename)('react-dom/server') as {
  renderToStaticMarkup: (element: ReactElement) => string;
};

const noop = () => {};
const warning = (props: Partial<Parameters<typeof LoginExpiryWarning>[0]> = {}) =>
  renderToStaticMarkup(createElement(LoginExpiryWarning, { timeLeftMs: 102_000, busy: false, error: '', onStay: noop, onLogOut: noop, ...props }));

describe('Login expiry warning (SRS-105.8)', () => {
  it('comes up 2 minutes before the login ends, at least the 20 seconds WCAG asks for', () => {
    expect(SESSION_WARNING_MS).toBe(120_000);
    const ends = Date.parse('2026-12-01T15:00:00Z');
    const iso = new Date(ends).toISOString();
    expect(sessionAction('tok', iso, ends - SESSION_WARNING_MS - 1)).toBe('wait');
    expect(sessionAction('tok', iso, ends - SESSION_WARNING_MS)).toBe('warn');
    expect(sessionAction('tok', iso, ends - 1)).toBe('warn');
    expect(sessionAction('tok', iso, ends)).toBe('sign-out');
  });

  it('shows the time left in minutes and seconds', () => {
    expect(formatTimeLeft(120_000)).toBe('2:00');
    expect(formatTimeLeft(102_000)).toBe('1:42');
    expect(formatTimeLeft(4_200)).toBe('0:05');
    expect(formatTimeLeft(-500)).toBe('0:00');
  });

  it('asks as an alert dialog, with the time left and both choices', () => {
    const html = warning();
    expect(html).toMatch(/<div role="alertdialog" aria-modal="true" aria-labelledby="[^"]+" aria-describedby="[^"]+"/);
    expect(html).toContain('Are you still there?');
    expect(html).toContain('a login lasts 3 hours. Yours ends in <span');
    expect(html).toContain('>1:42</span>');
    expect(html).toMatch(/<button type="button"[^>]*>Log out<\/button>/);
    expect(html).toMatch(/<button type="button"[^>]*>Stay logged in<\/button>/);
  });

  it('locks both buttons while it works, and shows a failure', () => {
    const html = warning({ busy: true, error: 'Could not keep you logged in. Please try again.' });
    expect(html).toMatch(/<button type="button" disabled=""[^>]*>Log out<\/button>/);
    expect(html).toMatch(/<button type="button" disabled=""[^>]*>One moment…<\/button>/);
    expect(html).toContain('Could not keep you logged in. Please try again.');
  });

  it('is shown by every tab, which extends the login for all of them', () => {
    const source = readFileSync(join(__dirname, '../../components/SessionExpiry.tsx'), 'utf8');
    // Rendered once for every page, by the layout.
    expect(readFileSync(join(__dirname, '../../app/layout.tsx'), 'utf8')).toContain('<SessionExpiry />');
    expect(source).toMatch(/else if \(action === 'warn'\) setEndsAt\(/);
    expect(source).toContain("fetch('/api/auth/extend'");
    // The new end goes where every tab reads it; their storage event closes their warnings.
    expect(source).toContain('localStorage.setItem(SESSION_EXPIRES_KEY, data.expiresAt)');
    expect(source).toContain("window.addEventListener('storage', check)");
    // An ended login can't be extended: log in again, as at the end.
    expect(source).toMatch(/if \(res\.status === 401\) return signOut\(\);/);
  });
});
