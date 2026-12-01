import { describe, expect, it } from 'vitest';
import { MAX_BUY_IN_MULTIPLIER, MIN_BUY_IN_MULTIPLIER, buyInRangeError } from '../../lib/pokerTable';
import { POKER_TABLES } from '../../lib/pokerTables';

// The range check the poker server runs on every join (SRS-1.3) and buy-back
// (SRS-12.6) before any coins move. A buy-in above the player's balance is
// refused by the database instead (see pokerPersistence.test.ts).

describe('buy-in range (SRS-1.3, SRS-NFR-021)', () => {
  it('is 50x to 200x the big blind', () => {
    expect(MIN_BUY_IN_MULTIPLIER).toBe(50);
    expect(MAX_BUY_IN_MULTIPLIER).toBe(200);
  });

  it('accepts both ends of the range and anything between', () => {
    expect(buyInRangeError(250, 5)).toBeNull();
    expect(buyInRangeError(600, 5)).toBeNull();
    expect(buyInRangeError(1000, 5)).toBeNull();
  });

  it('refuses a buy-in below the minimum, with the range in the reason', () => {
    expect(buyInRangeError(249, 5)).toBe('Buy-in must be between 250 and 1000.');
  });

  it('refuses a buy-in above the maximum', () => {
    expect(buyInRangeError(1001, 5)).toBe('Buy-in must be between 250 and 1000.');
  });

  it('refuses anything that isn\'t a whole number of coins', () => {
    for (const buyIn of [300.5, Number.NaN, Infinity, '500', null, undefined]) {
      expect(buyInRangeError(buyIn, 5), String(buyIn)).toBe('Buy-in must be between 250 and 1000.');
    }
  });

  it("uses each lobby table's own big blind", () => {
    for (const table of POKER_TABLES) {
      expect(buyInRangeError(50 * table.bigBlind, table.bigBlind)).toBeNull();
      expect(buyInRangeError(200 * table.bigBlind, table.bigBlind)).toBeNull();
      expect(buyInRangeError(50 * table.bigBlind - 1, table.bigBlind)).not.toBeNull();
      expect(buyInRangeError(200 * table.bigBlind + 1, table.bigBlind)).not.toBeNull();
    }
  });
});
