// Accessibility (SRS-NFR-109): every page shall conform to WCAG 2.1 Level AA,
// verified by automated testing with zero critical or serious violations,
// plus manual testing of what can't be checked automatically.
// scripts/accessibilityCheck.ts (npm run test:a11y) runs axe-core with these
// rules on each page below; judgeAccessibility() decides the result.

/** The axe-core rule sets for WCAG 2.0 and 2.1, Levels A and AA. */
export const WCAG_21_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] as const;

/** SRS-NFR-109: no violation of these impacts is allowed. */
export const BLOCKING_IMPACTS = ['critical', 'serious'] as const;

export interface CheckedPage {
  /** The page's route as its folder in app/ names it. */
  route: string;
  /** Who is looking: a visitor, or a logged-in player (pages that send guests away). */
  as: 'guest' | 'player';
  /** false: as a browser without WebGL sees it (the plain login and sign-up forms). */
  webgl?: boolean;
}

/** Every page, as the people who use it see it. The login and sign-up forms
 * are checked as plain pages: with WebGL the same forms show on the lobby's
 * check-in tablet, which is the home page. */
export const CHECKED_PAGES: CheckedPage[] = [
  { route: '/', as: 'guest' },
  { route: '/', as: 'player' },
  { route: '/login', as: 'guest', webgl: false },
  { route: '/register', as: 'guest', webgl: false },
  { route: '/players/[playerId]', as: 'guest' },
  { route: '/profile', as: 'player' },
  { route: '/shop', as: 'player' },
  { route: '/blackjack', as: 'player' },
  { route: '/roulette', as: 'player' },
  { route: '/slots', as: 'player' },
  { route: '/sports', as: 'player' },
  { route: '/sports/showdown', as: 'player' },
  { route: '/poker', as: 'player' },
  { route: '/poker/[tableId]', as: 'player' },
];

/** The address to open for a route, filling in its [parameters]. */
export function pathFor(route: string, values: { playerId: number; tableId: string }): string {
  return route.replace('[playerId]', String(values.playerId)).replace('[tableId]', values.tableId);
}

export interface Violation {
  id: string;
  impact: string | null;
  help: string;
  /** How many elements on the page break the rule. */
  nodes: number;
}

export interface PageResult {
  page: CheckedPage;
  violations: Violation[];
}

/** Whether no page has a critical or serious violation, with the blocking ones listed. */
export function judgeAccessibility(results: PageResult[]) {
  const blocking = results.flatMap(({ page, violations }) =>
    violations
      .filter((violation) => (BLOCKING_IMPACTS as readonly string[]).includes(violation.impact ?? ''))
      .map((violation) => ({ route: page.route, as: page.as, ...violation })),
  );
  return { pages: results.length, blocking, meets: results.length > 0 && blocking.length === 0 };
}
