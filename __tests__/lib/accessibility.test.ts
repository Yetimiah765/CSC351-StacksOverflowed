import { readdirSync, readFileSync, statSync } from 'fs';
import { createRequire } from 'module';
import { join, relative, sep } from 'path';
import * as React from 'react';
import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { PauseMotionButton } from '../../components/auth/PauseMotion';
import { BLOCKING_IMPACTS, CHECKED_PAGES, WCAG_21_AA_TAGS, judgeAccessibility, pathFor, type CheckedPage } from '../../lib/accessibility';

// SRS-NFR-109: every page conforms to WCAG 2.1 AA, with zero critical or
// serious violations in automated testing. npm run test:a11y runs the check;
// these hold the rules it uses and that it covers every page.

// Next's font loader only runs inside Next; the sign-up and login headers use Oswald.
vi.mock('next/font/google', () => ({ Oswald: () => ({ className: 'font-oswald', style: { fontFamily: 'Oswald' } }) }));

const APP = join(__dirname, '../../app');

// As in deleteAccountDialog.test.ts: Vitest's classic JSX transform calls the
// global React, and the project has no @types/react-dom.
(globalThis as { React?: typeof React }).React = React;
const { renderToStaticMarkup } = createRequire(__filename)('react-dom/server') as {
  renderToStaticMarkup: (element: ReactElement) => string;
};

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

/** Every page in app/, as its route: app/players/[playerId]/page.tsx -> /players/[playerId]. */
const appRoutes = files(APP)
  .map((path) => relative(APP, path).split(sep).join('/'))
  .filter((path) => path.endsWith('page.tsx'))
  .map((path) => '/' + path.replace(/\/?page\.tsx$/, ''))
  .sort();

const guest: CheckedPage = { route: '/', as: 'guest' };
const violation = (impact: string | null) => ({ id: 'color-contrast', impact, help: 'Elements must meet minimum color contrast ratio thresholds', nodes: 1 });

describe('Accessibility conformance (SRS-NFR-109)', () => {
  it('checks every page in the app, so a new page cannot be left out', () => {
    expect(appRoutes.length).toBeGreaterThanOrEqual(13);
    expect([...new Set(CHECKED_PAGES.map((page) => page.route))].sort()).toEqual(appRoutes);
  });

  it('uses the WCAG 2.0 and 2.1 Level A and AA rules', () => {
    expect([...WCAG_21_AA_TAGS]).toEqual(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']);
  });

  it('allows no critical or serious violations', () => {
    expect([...BLOCKING_IMPACTS]).toEqual(['critical', 'serious']);
    expect(judgeAccessibility([{ page: guest, violations: [violation('serious')] }])).toMatchObject({ meets: false, blocking: [{ route: '/', id: 'color-contrast' }] });
    expect(judgeAccessibility([{ page: guest, violations: [violation('critical')] }]).meets).toBe(false);
  });

  it('passes pages with only moderate or minor findings, or none', () => {
    expect(judgeAccessibility([{ page: guest, violations: [violation('moderate'), violation('minor')] }, { page: guest, violations: [] }])).toEqual({ pages: 2, blocking: [], meets: true });
  });

  it('fails when nothing was checked', () => {
    expect(judgeAccessibility([]).meets).toBe(false);
  });

  it('fills in a route\'s player and table', () => {
    expect(pathFor('/players/[playerId]', { playerId: 7, tableId: 'low-1' })).toBe('/players/7');
    expect(pathFor('/poker/[tableId]', { playerId: 7, tableId: 'low-1' })).toBe('/poker/low-1');
  });

  it('is run by npm run test:a11y, with axe-core pinned', () => {
    const pkg = JSON.parse(readFileSync(join(__dirname, '../../package.json'), 'utf8'));
    expect(pkg.scripts['test:a11y']).toBe('tsx scripts/accessibilityCheck.ts');
    expect(pkg.devDependencies['axe-core']).toMatch(/^\d+\.\d+\.\d+$/);
  });
});

// The fixes for what the check found (task NFR-109-2): text on the dark pages
// is at least 4.5:1 against its background, and links inside a sentence are
// underlined, not told apart by color alone.
describe('Accessibility fixes (SRS-NFR-109)', () => {
  const read = (path: string) => readFileSync(join(__dirname, '../..', path), 'utf8');

  it('underlines the links in the sign-up and login forms\' sentences', () => {
    for (const path of ['components/auth/LoginScreen.tsx', 'components/auth/RegisterScreen.tsx']) {
      const links = read(path).match(/<AuthLink[^>]*className="[^"]*"/g) ?? [];
      expect(links.length, path).toBeGreaterThan(0);
      for (const link of links) expect(link, path).toMatch(/\bunderline\b(?!-)/);
    }
  });

  it('uses no gray dimmer than slate-400 for text on these pages', () => {
    for (const path of ['components/auth/RegisterScreen.tsx', 'components/profile/StatsSection.tsx', 'components/profile/ProfilePhoto.tsx', 'components/profile/PublicProfileView.tsx', 'components/BlindBoxShop.tsx']) {
      expect(read(path), path).not.toMatch(/text-slate-(500|600|700)\b/);
    }
  });
});

// WCAG 2.2.2 (Pause, Stop, Hide), found in the manual check: the sign-up and
// login screens keep things moving beside the form (the falling cards and
// chips, the header's scenes), so each offers a button that pauses them.
describe('Pausing the sign-up and login animations (SRS-NFR-109)', () => {
  const read = (path: string) => readFileSync(join(__dirname, '../..', path), 'utf8');

  it('says what the button does, and whether it is pressed', () => {
    const playing = renderToStaticMarkup(createElement(PauseMotionButton, { paused: false, onToggle: () => {} }));
    const paused = renderToStaticMarkup(createElement(PauseMotionButton, { paused: true, onToggle: () => {} }));
    expect(playing).toMatch(/<button type="button" aria-pressed="false"[^>]*>.*Pause animation<\/button>/);
    expect(paused).toMatch(/<button type="button" aria-pressed="true"[^>]*>.*Play animation<\/button>/);
    // Nothing moves with reduced motion, so there is nothing to pause.
    expect(playing).toContain('motion-reduce:hidden');
  });

  it('stops every CSS animation inside a paused screen', () => {
    expect(read('app/globals.css')).toMatch(/\.motion-paused, \.motion-paused \* \{ animation-play-state: paused !important; \}/);
  });

  it('is on both screens, which pause everything they show, the sign-up header\'s own clock too', () => {
    for (const path of ['components/auth/RegisterScreen.tsx', 'components/auth/LoginScreen.tsx']) {
      const screen = read(path);
      expect(screen, path).toContain('<PauseMotionButton paused={motion.paused} onToggle={motion.toggle} />');
      expect(screen, path).toMatch(/<main className=\{`[^`]*\$\{motion\.paused \? MOTION_PAUSED_CLASS : ''\}`\}>/);
    }
    expect(read('components/auth/RegisterScreen.tsx')).toContain('<CasinoMoments paused={motion.paused} />');
    expect(read('components/auth/CasinoMoments.tsx')).toMatch(/if \(!pausedRef\.current\) played \+=/);
  });
});

describe('Reading out the sign-up and login messages (SRS-NFR-109, found with VoiceOver)', () => {
  // VoiceOver with Safari often says nothing about a live region that arrives
  // with its text already in it, so each form's regions are there, empty, from
  // the first render, and a message is only put inside one.
  // Imported here, once React is global: the screens draw some art as they load.
  const tablet = { onClick: () => {} };
  const login = async () => {
    const { default: LoginScreen } = await import('../../components/auth/LoginScreen');
    return renderToStaticMarkup(createElement(LoginScreen, { onLoggedIn: () => {}, signUp: tablet, onTablet: true }));
  };
  const signUp = async () => {
    const { default: RegisterScreen } = await import('../../components/auth/RegisterScreen');
    return renderToStaticMarkup(createElement(RegisterScreen, { onRegistered: () => {}, logIn: tablet, onTablet: true }));
  };

  it('has the login form\'s notice and error regions on the page before there is anything to say', async () => {
    const html = await login();
    expect(html).toContain('<div role="status"></div>');
    expect(html).toContain('<div role="alert"></div>');
  });

  it('has sign-up\'s "don\'t match" and error regions on the page too (its errors had none)', async () => {
    const html = await signUp();
    expect(html).toContain('<span role="status"></span>');
    expect(html).toContain('<div role="alert"></div>');
  });

  it('puts the messages inside those regions, never a region of their own', () => {
    for (const path of ['components/auth/LoginScreen.tsx', 'components/auth/RegisterScreen.tsx']) {
      const source = readFileSync(join(__dirname, '../..', path), 'utf8');
      // (SRS-104.9's countdown is a timer, which nothing reads out as it changes.)
      expect(source, path).not.toMatch(/\? \(?\s*<[a-z]+ (role="(alert|status)"|aria-live="(polite|assertive)")/);
    }
  });
});
