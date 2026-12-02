// SRS-NFR-105: the website's main flows, which have to work in each browser
// the requirement names. `npm run test:browsers` (scripts/mainFlows.ts) walks
// every one of them on a site in one browser, through the pages themselves,
// with a throwaway account it deletes at the end. Kept free of browser and
// Node-only code, so the list and the verdict are unit-tested.

export interface MainFlow {
  /** A short key, for the results. */
  id: string;
  /** What the runner does, as it reports it. */
  name: string;
  /** The words of SRS-NFR-105's list this step covers. */
  covers: string;
}

// In the order the runner does them: a new player signs up and logs in, then
// uses everything, then logs out.
export const MAIN_FLOWS: MainFlow[] = [
  { id: 'sign-up', name: 'Sign up', covers: 'signing up' },
  { id: 'log-in', name: 'Log in', covers: 'logging in' },
  { id: 'floor', name: 'Walk the casino floor and lobby', covers: 'walking the casino floor and its lobby' },
  { id: 'poker', name: 'Poker: sit at a table and leave', covers: 'playing poker' },
  { id: 'blackjack', name: 'Blackjack: bet, deal, stand, result', covers: 'blackjack' },
  { id: 'roulette', name: 'Roulette: bet, spin, result', covers: 'roulette' },
  { id: 'slots', name: 'Slots: bet, spin, result', covers: 'slots' },
  { id: 'sports', name: 'Sports betting: pick, stake, place bet', covers: 'sports betting' },
  { id: 'daily-box', name: 'Shop: open the Daily Login Box', covers: 'opening the Daily Login Box' },
  { id: 'blind-box', name: 'Shop: buy a blind box', covers: 'buying a blind box in the shop' },
  { id: 'profile', name: 'Profile: view and edit the bio', covers: "viewing and editing one's own profile" },
  { id: 'own-public', name: "Public profile: one's own", covers: "viewing and editing one's own profile" },
  { id: 'other-public', name: "Public profile: another player's", covers: "viewing another player's public profile" },
  { id: 'log-out', name: 'Log out', covers: 'logging out' },
];

/** The browsers SRS-NFR-105 names, as `npm run test:browsers <browser>` takes them. */
export const BROWSERS = {
  chrome: 'Google Chrome, the current major version',
  'chrome-previous': 'Google Chrome, the major version before it (Chrome for Testing)',
  safari: 'Apple Safari, the current major version (through safaridriver)',
  edge: 'Microsoft Edge, the current major version',
} as const;
export type BrowserName = keyof typeof BROWSERS;

export interface FlowResult {
  id: string;
  ok: boolean;
  detail: string;
}

/** A browser passes when every main flow ran and worked in it. */
export function judgeMainFlows(results: FlowResult[]): { passed: boolean; failed: string[]; missing: string[] } {
  const failed = results.filter((result) => !result.ok).map((result) => result.id);
  const missing = MAIN_FLOWS.map((flow) => flow.id).filter((id) => !results.some((result) => result.id === id));
  return { passed: failed.length === 0 && missing.length === 0, failed, missing };
}
