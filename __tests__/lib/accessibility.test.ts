import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative, sep } from 'path';
import { describe, expect, it } from 'vitest';
import { BLOCKING_IMPACTS, CHECKED_PAGES, WCAG_21_AA_TAGS, judgeAccessibility, pathFor, type CheckedPage } from '../../lib/accessibility';

// SRS-NFR-109: every page conforms to WCAG 2.1 AA, with zero critical or
// serious violations in automated testing. npm run test:a11y runs the check;
// these hold the rules it uses and that it covers every page.

const APP = join(__dirname, '../../app');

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
