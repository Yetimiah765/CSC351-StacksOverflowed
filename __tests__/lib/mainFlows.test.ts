import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import { BROWSERS, MAIN_FLOWS, judgeMainFlows } from '../../lib/mainFlows';

// SRS-NFR-105: the website's main flows work in the two most recent Chrome
// versions and the current Safari and Edge. lib/mainFlows.ts lists the flows
// `npm run test:browsers` walks; these check the list matches the
// requirement's own words, and how a browser's run is judged.

const read = (path: string) => readFileSync(join(__dirname, '../..', path), 'utf8');
const requirement = read('docs/requirements/SRS').match(/\*\*SRS-NFR-105, JO, Desktop-browser compatibility\.\*\* ([^\n]+)/)?.[1] ?? '';

describe('Desktop-browser compatibility (SRS-NFR-105)', () => {
  it('names the browsers the runner can drive', () => {
    expect(requirement).toContain('the two most recent major desktop versions of Google Chrome');
    expect(requirement).toContain('the current major desktop versions of Apple Safari and Microsoft Edge');
    expect(Object.keys(BROWSERS)).toEqual(['chrome', 'chrome-previous', 'safari', 'edge']);
  });

  it("walks every main flow the requirement lists, in its words", () => {
    const listed = requirement.slice(requirement.indexOf('The main flows are:'));
    // Each flow covers words of the list...
    for (const flow of MAIN_FLOWS) expect(listed, flow.id).toContain(flow.covers);
    // ...and every item of the list is covered.
    const items = [
      'signing up', 'logging in', 'logging out', 'walking the casino floor and its lobby',
      'playing poker', 'blackjack', 'roulette', 'slots', 'sports betting',
      'opening the Daily Login Box', 'buying a blind box in the shop',
      "viewing and editing one's own profile", "viewing another player's public profile",
    ];
    for (const item of items) {
      expect(listed, item).toContain(item);
      expect(MAIN_FLOWS.some((flow) => flow.covers === item), item).toBe(true);
    }
  });

  it('has a step in the runner for every flow, and nothing else', () => {
    const runner = read('scripts/mainFlows.ts');
    const block = runner.slice(runner.indexOf('function steps('), runner.indexOf('async function main('));
    const keys = [...block.matchAll(/^ {4}'?([a-z-]+)'?: \{$/gm)].map((match) => match[1]);
    expect(keys).toEqual(MAIN_FLOWS.map((flow) => flow.id));
  });

  it('passes a browser only when every flow ran and worked', () => {
    const all = MAIN_FLOWS.map((flow) => ({ id: flow.id, ok: true, detail: '' }));
    expect(judgeMainFlows(all)).toEqual({ passed: true, failed: [], missing: [] });
    const oneFailed = all.map((result) => (result.id === 'roulette' ? { ...result, ok: false } : result));
    expect(judgeMainFlows(oneFailed)).toEqual({ passed: false, failed: ['roulette'], missing: [] });
    expect(judgeMainFlows(all.slice(0, -1))).toEqual({ passed: false, failed: [], missing: ['log-out'] });
  });

  it('is run by npm run test:browsers', () => {
    expect(JSON.parse(read('package.json')).scripts['test:browsers']).toBe('tsx scripts/mainFlows.ts');
  });
});
