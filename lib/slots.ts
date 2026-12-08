// Slot machine rules from the SRS, shared by the slot machine page and its
// API routes. Pure and DB-free. fn_spin_slots in supabase/schema.sql settles
// spins with the same odds and paytable; keep the two in step.

// SRS-306.1: the bet selected when the page loads.
export const DEFAULT_SLOT_BET = 5;

// SRS-306.1/306.2 (revised 2026-12-08): a bet is any whole number of coins of
// at least MIN_SLOT_BET, up to the balance (SRS-306.3). The database stores it
// as an INTEGER, so MAX_SLOT_BET is the most one spin can stake.
export const MIN_SLOT_BET = 1;
export const MAX_SLOT_BET = 2_147_483_647;

/** Whether `bet` may be sent with a spin (SRS-306.2): a whole number from MIN_SLOT_BET to MAX_SLOT_BET. */
export function isValidSlotBet(bet: unknown): bet is number {
  return typeof bet === 'number' && Number.isInteger(bet) && bet >= MIN_SLOT_BET && bet <= MAX_SLOT_BET;
}

/**
 * What's wrong with the bet the player typed, or null if it can be spun:
 * blank, not a whole number, under 1, too large, or more than the balance
 * (SRS-306.3; `balance` is null while it isn't known yet).
 */
export function slotBetProblem(text: string, balance: number | null): string | null {
  const trimmed = text.trim();
  if (trimmed === '') return 'Enter a bet.';
  if (!/^\d+$/.test(trimmed)) return 'Bets are whole numbers of coins.';
  const bet = Number(trimmed);
  if (bet < MIN_SLOT_BET) return `The smallest bet is ${MIN_SLOT_BET} coin.`;
  if (bet > MAX_SLOT_BET) return 'That bet is too large.';
  if (balance !== null && bet > balance) return "You don't have enough coins for that bet.";
  return null;
}

/** The bet to select on page load: 5 coins, or the smallest amount if 5 isn't offered. */
export function initialSlotBet(betAmounts: number[]): number | null {
  if (betAmounts.includes(DEFAULT_SLOT_BET)) return DEFAULT_SLOT_BET;
  return betAmounts.length > 0 ? Math.min(...betAmounts) : null;
}

export type SlotSymbolName = 'Cherry' | 'Lemon' | 'Orange' | 'Bell' | 'Bar' | 'Seven';

// The SRS's per-reel odds, out of 32 (SRS-307.1). Each reel draws a roll from
// 0 to 31; the first 10 are Cherry, the next 8 Lemon, and so on.
export const REEL_ROLLS = 32;
export const SYMBOL_WEIGHTS: readonly [SlotSymbolName, number][] = [
  ['Cherry', 10],
  ['Lemon', 8],
  ['Orange', 6],
  ['Bell', 4],
  ['Bar', 3],
  ['Seven', 1],
];

/** The symbol a reel shows for a roll from 0 to REEL_ROLLS - 1. */
export function symbolForRoll(roll: number): SlotSymbolName {
  if (!Number.isInteger(roll) || roll < 0 || roll >= REEL_ROLLS) throw new Error(`Not a reel roll: ${roll}`);
  let left = roll;
  for (const [symbol, weight] of SYMBOL_WEIGHTS) {
    if (left < weight) return symbol;
    left -= weight;
  }
  throw new Error('Unreachable');
}

/** One row of the paytable: the symbols on reels 1-3 (null = any other symbol) and what it pays. */
export interface PaytableRow {
  label: string;
  reels: readonly [SlotSymbolName, SlotSymbolName, SlotSymbolName | null];
  multiplier: number;
}

// SRS-309.2: the paytable, best row first, as bet multipliers. The slot
// machine page shows it before the player spins (SRS-309.4).
export const PAYTABLE: readonly PaytableRow[] = [
  { label: 'Seven, Seven, Seven', reels: ['Seven', 'Seven', 'Seven'], multiplier: 200 },
  { label: 'Bar, Bar, Bar', reels: ['Bar', 'Bar', 'Bar'], multiplier: 100 },
  { label: 'Bell, Bell, Bell', reels: ['Bell', 'Bell', 'Bell'], multiplier: 50 },
  { label: 'Orange, Orange, Orange', reels: ['Orange', 'Orange', 'Orange'], multiplier: 20 },
  { label: 'Lemon, Lemon, Lemon', reels: ['Lemon', 'Lemon', 'Lemon'], multiplier: 10 },
  { label: 'Cherry, Cherry, Cherry', reels: ['Cherry', 'Cherry', 'Cherry'], multiplier: 6 },
  { label: 'Cherry on reels 1 and 2, any other symbol on reel 3', reels: ['Cherry', 'Cherry', null], multiplier: 4 },
];

const THREE_OF_A_KIND: Record<SlotSymbolName, number> = {
  Seven: 200,
  Bar: 100,
  Bell: 50,
  Orange: 20,
  Lemon: 10,
  Cherry: 6,
};

/** The multiplier of the one paytable row the reels match, or 0 (SRS-309.2, SRS-309.3). */
export function payoutMultiplier(reels: readonly SlotSymbolName[]): number {
  const [a, b, c] = reels;
  if (a === b && b === c) return THREE_OF_A_KIND[a];
  if (a === 'Cherry' && b === 'Cherry') return 4;
  return 0;
}

/** The index in PAYTABLE of the row the reels win, or null for no win (SRS-309.3: at most one). */
export function winningRow(reels: readonly SlotSymbolName[]): number | null {
  const multiplier = payoutMultiplier(reels);
  if (multiplier === 0) return null;
  const row = PAYTABLE.findIndex((r) => r.multiplier === multiplier);
  return row < 0 ? null : row;
}

/**
 * The reels (0-2) whose symbols form the winning combination, for SRS-308.1's
 * highlight: all three for three of a kind, only reels 1 and 2 for Cherry,
 * Cherry, any other symbol; none for no win.
 */
export function winningReels(reels: readonly SlotSymbolName[]): number[] {
  const row = winningRow(reels);
  if (row === null) return [];
  return PAYTABLE[row].reels.flatMap((symbol, i) => (symbol === null ? [] : [i]));
}

/** Coins a spin pays: the bet times the matched row's multiplier, or 0 (SRS-309.1). */
export function slotPayout(bet: number, reels: readonly SlotSymbolName[]): number {
  return bet * payoutMultiplier(reels);
}
