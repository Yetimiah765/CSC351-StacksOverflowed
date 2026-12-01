import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import { BROADBAND, HOME_LOAD_LIMIT_MS, judgeHomeLoad, networkConditions } from '../../lib/homePageLoad';

// SRS-NFR-110: the home page renders within 3 seconds of navigation on a
// 25 Mbps broadband connection. npm run test:home-load measures it; these
// check the connection it emulates and the rule it judges the runs by.

const run = (casinoDrawnMs: number | null) => ({ firstPaintMs: 300, largestPaintMs: 300, casinoDrawnMs });

describe('Home page load time (SRS-NFR-110)', () => {
  it('allows 3 seconds', () => {
    expect(HOME_LOAD_LIMIT_MS).toBe(3000);
  });

  it('emulates a 25 Mbps connection, in the bytes per second Chrome expects', () => {
    expect(BROADBAND.downloadMbps).toBe(25);
    expect(networkConditions()).toEqual({ offline: false, latency: 40, downloadThroughput: 3_125_000, uploadThroughput: 625_000 });
  });

  it('passes when every run draws the casino floor within the limit', () => {
    expect(judgeHomeLoad([run(1000), run(2999), run(3000)])).toEqual({ count: 3, slowestMs: 3000, meets: true });
  });

  it('fails when any run takes longer', () => {
    expect(judgeHomeLoad([run(1000), run(3001)])).toMatchObject({ slowestMs: 3001, meets: false });
  });

  it('fails a run that never drew the casino floor, rather than leaving it out', () => {
    expect(judgeHomeLoad([run(1000), run(null)]).meets).toBe(false);
  });

  it('fails with no runs', () => {
    expect(judgeHomeLoad([]).meets).toBe(false);
  });

  it('is run by npm run test:home-load', () => {
    const scripts = JSON.parse(readFileSync(join(__dirname, '../../package.json'), 'utf8')).scripts;
    expect(scripts['test:home-load']).toBe('tsx scripts/homePageLoad.ts');
  });
});
