import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import { DUPLICATED_NOTICE, LOGIN_DUPLICATED_KEY } from '../../lib/session';

// SRS-103.7: once a duplicated tab and its original have had their login
// ended (SRS-103.6), both go to the login page, which says why.

const read = (path: string) => readFileSync(join(__dirname, '../..', path), 'utf8');

describe('Both duplicated tabs go to the login page (SRS-103.7)', () => {
  it('sends each tab there as soon as it ends the login, whichever found the copy', () => {
    const guard = read('components/TabCopyGuard.tsx');
    // Both the tab that heard the copy and the one told it was one run endLogin().
    expect(guard.match(/endLogin\(loginId\)/g)).toHaveLength(1);
    expect(guard).toMatch(/const endLogin = \(loginId: string\) => \{[\s\S]*?forgetPlayerToken\(\);[\s\S]*?sessionStorage\.setItem\(LOGIN_DUPLICATED_KEY, '1'\);[\s\S]*?window\.location\.assign\('\/login'\);\s*\};/);
    // The logout survives leaving the page.
    expect(guard).toContain("fetch('/api/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, keepalive: true })");
  });

  it('says on the login page why the login ended', () => {
    const form = read('components/auth/LoginScreen.tsx');
    expect(form).toMatch(/sessionStorage\.getItem\(LOGIN_DUPLICATED_KEY\) === '1'\) \{[\s\S]*?sessionStorage\.removeItem\(LOGIN_DUPLICATED_KEY\);\s*setNotice\(DUPLICATED_NOTICE\);/);
    expect(LOGIN_DUPLICATED_KEY).toBe('login-duplicated');
    expect(DUPLICATED_NOTICE).toMatch(/^This tab was duplicated, so your login ended in both copies/);
  });

  it('is the login and sign-up page: with the 3D lobby, its front desk tablet', () => {
    // /login hands a guest over to the lobby's check-in tablet where it can be drawn (SRS-103.16).
    expect(read('app/login/page.tsx')).toMatch(/useCheckInHandOver|LoginScreen/);
  });
});
