// Roulette rules from the SRS, shared by the roulette page and (later) the
// spin API: the single-zero wheel, pocket colors, bet types and payouts
// (SRS-301.3, SRS-301.4) and chip values (SRS-301.5). There's no per-spin
// limit beyond the player's balance (SRS-301.7; SRS-301.6's 500-coin limit was
// removed on 2026-12-08). Pure and DB-free.

export type OutsideBetType =
  | 'Red'
  | 'Black'
  | 'Odd'
  | 'Even'
  | 'Low'
  | 'High'
  | 'Dozen1'
  | 'Dozen2'
  | 'Dozen3'
  | 'Column1'
  | 'Column2'
  | 'Column3';

export type BetSpot = { type: 'Number'; number: number } | { type: OutsideBetType };

export type PocketColor = 'green' | 'red' | 'black';

export const CHIP_VALUES = [5, 10, 25, 50, 100] as const;

// SRS-301.5 (revised 2026-12-08): a custom chip is any whole number of coins
// of at least MIN_CUSTOM_CHIP. roulette_bets.amount is an INTEGER, so
// MAX_CUSTOM_CHIP is the most one chip can be.
export const MIN_CUSTOM_CHIP = 1;
export const MAX_CUSTOM_CHIP = 2_147_483_647;

/** The value of the custom chip the player typed, or null if it isn't a whole number from 1 up. */
export function parseCustomChip(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value >= MIN_CUSTOM_CHIP && value <= MAX_CUSTOM_CHIP ? value : null;
}

// Pocket order around a European wheel, clockwise from 0.
export const WHEEL_ORDER = [
  0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14,
  31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26,
];

const RED_NUMBERS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);

export function pocketColor(n: number): PocketColor {
  if (n === 0) return 'green';
  return RED_NUMBERS.has(n) ? 'red' : 'black';
}

/** A stable id for a betting spot, e.g. "Number:17" or "Dozen2". */
export function spotKey(spot: BetSpot): string {
  return spot.type === 'Number' ? `Number:${spot.number}` : spot.type;
}

const OUTSIDE_LABELS: Record<OutsideBetType, string> = {
  Red: 'Red',
  Black: 'Black',
  Odd: 'Odd',
  Even: 'Even',
  Low: '1–18',
  High: '19–36',
  Dozen1: '1st 12',
  Dozen2: '2nd 12',
  Dozen3: '3rd 12',
  Column1: '1st column',
  Column2: '2nd column',
  Column3: '3rd column',
};

export function spotLabel(spot: BetSpot): string {
  return spot.type === 'Number' ? `Straight ${spot.number}` : OUTSIDE_LABELS[spot.type];
}

/** The x in an x:1 payout (SRS-301.3). */
export function payoutMultiplier(spot: BetSpot): number {
  switch (spot.type) {
    case 'Number':
      return 35;
    case 'Dozen1':
    case 'Dozen2':
    case 'Dozen3':
    case 'Column1':
    case 'Column2':
    case 'Column3':
      return 2;
    default:
      return 1;
  }
}

/** Whether a bet on `spot` wins when the ball lands on `n`. */
export function spotWins(spot: BetSpot, n: number): boolean {
  if (spot.type === 'Number') return spot.number === n;
  // SRS-301.4: every outside bet loses on 0.
  if (n === 0) return false;

  switch (spot.type) {
    case 'Red':
      return pocketColor(n) === 'red';
    case 'Black':
      return pocketColor(n) === 'black';
    case 'Odd':
      return n % 2 === 1;
    case 'Even':
      return n % 2 === 0;
    case 'Low':
      return n <= 18;
    case 'High':
      return n >= 19;
    case 'Dozen1':
      return n <= 12;
    case 'Dozen2':
      return n >= 13 && n <= 24;
    case 'Dozen3':
      return n >= 25;
    case 'Column1':
      return n % 3 === 1;
    case 'Column2':
      return n % 3 === 2;
    case 'Column3':
      return n % 3 === 0;
  }
}

/** A pending bet on the table; `riding` of its `amount` stays after each spin (SRS-305.4). */
export interface TableBet {
  spot: BetSpot;
  amount: number;
  riding: number;
}

/**
 * The pending bets on the table once a spin's result is shown. Let it ride
 * makes every bet in the spin riding, so all of it stays (SRS-305.4). After
 * Spin only the riding part of each bet stays, and the rest leaves the table
 * (SRS-305.3).
 */
export function betsAfterSpin(bets: Record<string, TableBet>, letItRide: boolean): Record<string, TableBet> {
  const kept: Record<string, TableBet> = {};
  for (const [key, bet] of Object.entries(bets)) {
    const amount = letItRide ? bet.amount : bet.riding;
    if (amount > 0) kept[key] = { ...bet, amount, riding: amount };
  }
  return kept;
}

/** Takes `chip` coins off a bet (Undo); a riding bet can't ride more than is left on it. */
export function removeChip(bet: TableBet, chip: number): TableBet | null {
  const amount = bet.amount - chip;
  return amount > 0 ? { ...bet, amount, riding: Math.min(bet.riding, amount) } : null;
}

/** Coins a bet returns: its stake plus x times its stake on a win, else 0 (SRS-304.1). */
export function betReturn(spot: BetSpot, amount: number, n: number): number {
  return spotWins(spot, n) ? amount * (payoutMultiplier(spot) + 1) : 0;
}
