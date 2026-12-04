import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it, vi } from 'vitest';
import {
  JACKPOT_EPOCH,
  JACKPOT_SEED,
  MAX_ROUND_MS,
  MIN_ROUND_MS,
  WIN_SHOW_MS,
  jackpotAt,
  roundLength,
  wonWhen,
} from '../../lib/jackpot';

// SRS-107.12: the lobby's jackpot board is worked out from the time alone,
// so everyone sees the same amount at the same moment and a reload carries
// on; it grows unevenly, faster in the evening, and every 2 to 6 days shows
// as won, then starts again from 250,000.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// 2 December 2026, 9 pm Eastern (2 am UTC on 3 December).
const EVENING = Date.UTC(2026, 11, 3, 2);

/** The wins from the start, up to `until`: when each happened and for how much. */
function winsUntil(until: number) {
  const wins: { at: number; amount: number }[] = [];
  let at = JACKPOT_EPOCH;
  for (let round = 0; ; round++) {
    at += roundLength(round);
    if (at > until) return wins;
    wins.push({ at, amount: jackpotAt(at).lastWin!.amount });
  }
}

describe('Lobby jackpot board (SRS-107.12)', () => {
  it('shows the same amount for the same moment, whatever was asked before (every browser agrees, and a reload carries on)', async () => {
    const moments = [EVENING, EVENING + 200, EVENING + 3 * DAY + 17_345, EVENING - 9 * DAY, EVENING + 40 * DAY];
    const forwards = moments.map((t) => jackpotAt(t));
    // A fresh copy of the module (another browser, or the page reloaded), asked in another order.
    vi.resetModules();
    const fresh = await import('../../lib/jackpot');
    const backwards = [...moments].reverse().map((t) => fresh.jackpotAt(t)).reverse();
    expect(backwards).toEqual(forwards);
  });

  it('never goes down between wins, and ticks up unevenly, as bets would add to it', () => {
    let previous = jackpotAt(EVENING).amount;
    const steps: number[] = [];
    for (let t = EVENING + 1000; t <= EVENING + 10 * MINUTE; t += 1000) {
      const { amount, justWon } = jackpotAt(t);
      expect(justWon).toBe(false);
      expect(amount).toBeGreaterThanOrEqual(previous);
      steps.push(amount - previous);
      previous = amount;
    }
    // Some seconds bring nothing, and the steps aren't all the same size.
    expect(steps.filter((step) => step === 0).length).toBeGreaterThan(60);
    expect(new Set(steps.filter((step) => step > 0)).size).toBeGreaterThan(20);
  });

  it('is won every 2 to 6 days, never on the same schedule twice', () => {
    const lengths = Array.from({ length: 300 }, (_, round) => roundLength(round));
    for (const length of lengths) {
      expect(length).toBeGreaterThanOrEqual(MIN_ROUND_MS);
      expect(length).toBeLessThanOrEqual(MAX_ROUND_MS);
    }
    expect(Math.min(...lengths)).toBeLessThan(2.5 * DAY);
    expect(Math.max(...lengths)).toBeGreaterThan(5.5 * DAY);
    expect(new Set(lengths).size).toBeGreaterThan(250);
  });

  it('announces a win for a minute with the amount won, then starts again from 250,000', () => {
    const [win] = winsUntil(EVENING).slice(-1);
    const before = jackpotAt(win.at - 1);
    expect(before.justWon).toBe(false);
    expect(before.amount).toBe(win.amount);

    const during = jackpotAt(win.at + WIN_SHOW_MS / 2);
    expect(during).toMatchObject({ justWon: true, amount: win.amount, lastWin: win });

    const after = jackpotAt(win.at + WIN_SHOW_MS + 1000);
    expect(after.justWon).toBe(false);
    expect(after.lastWin).toEqual(win);
    expect(after.amount).toBeGreaterThanOrEqual(JACKPOT_SEED);
    expect(after.amount).toBeLessThan(JACKPOT_SEED + 2_000);
  });

  it('pays out amounts a casino jackpot might: from about a half million to a few million coins', () => {
    const wins = winsUntil(JACKPOT_EPOCH + 400 * DAY);
    expect(wins.length).toBeGreaterThan(60);
    for (const { amount } of wins) {
      expect(amount).toBeGreaterThan(400_000);
      expect(amount).toBeLessThan(3_000_000);
    }
  });

  it('grows faster in the evening than overnight', () => {
    // Coins added per hour, averaged over two weeks: 7 to 10 pm Eastern against 2 to 5 am.
    const growth = (hourUtc: number) => {
      let total = 0;
      for (let day = 0; day < 14; day++) {
        const start = Date.UTC(2026, 10, 10 + day, hourUtc);
        const end = start + 3 * HOUR;
        const a = jackpotAt(start);
        const b = jackpotAt(end);
        // Skip a window with a win in it.
        if (b.lastWin?.at !== a.lastWin?.at) continue;
        total += (b.amount - a.amount) / 3;
      }
      return total;
    };
    expect(growth(0)).toBeGreaterThan(3 * growth(7)); // 7 pm Eastern is midnight UTC; 2 am Eastern is 7 am UTC.
  });

  it('starts at 250,000 with no win to show before its history begins', () => {
    expect(jackpotAt(JACKPOT_EPOCH - DAY)).toEqual({ amount: JACKPOT_SEED, lastWin: null, justWon: false });
    expect(jackpotAt(JACKPOT_EPOCH + HOUR).lastWin).toBeNull();
  });

  it('says when it was last won by calendar day, Eastern time', () => {
    const midnightEastern = Date.UTC(2026, 11, 3, 5); // midnight starting 3 December, Eastern
    expect(wonWhen(midnightEastern + HOUR, midnightEastern + 20 * HOUR)).toBe('TODAY');
    expect(wonWhen(midnightEastern - MINUTE, midnightEastern + MINUTE)).toBe('YESTERDAY');
    expect(wonWhen(midnightEastern - 2 * DAY - HOUR, midnightEastern + HOUR)).toBe('3 DAYS AGO');
  });

  it('is what the lobby board shows, instead of counting up from a fixed number on each page', () => {
    const lobby = readFileSync(join(__dirname, '../../components/casinoFloor/Lobby.tsx'), 'utf8');
    const board = lobby.slice(lobby.indexOf('function paintJackpotAt('), lobby.indexOf('/** A buttoned velvet bench'));
    expect(board).toContain('jackpotAt(now)');
    expect(board).toContain('Date.now()');
    expect(board).not.toMatch(/Math\.random|1_284_512/);
  });
});
