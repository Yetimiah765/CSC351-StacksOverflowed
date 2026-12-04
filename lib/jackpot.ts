// The lobby's progressive jackpot board (SRS-107.12). The board is for show:
// no game pays it out. Its amount is worked out from the time alone, so
// everyone looking at it sees the same amount at the same moment, and
// opening or reloading the page carries on where it was instead of
// starting over. Pure, with no clock of its own (pass `now`), so it's
// unit-tested in __tests__/lib/jackpot.test.ts.
//
// The jackpot's history is a run of rounds from JACKPOT_EPOCH. Each round
// starts at JACKPOT_SEED and lasts 2 to 6 days (picked by the round's
// number), and ends in a win. During a round, bets add to it unevenly:
// each minute adds a different amount, scaled by how busy that hour of the
// evening or night is, and within a minute it ticks up in irregular steps,
// on the seconds a "bet" lands. All of the randomness comes from hashing
// the round, minute and second numbers, so it's the same in every browser.

/** What every round starts at, in coins. */
export const JACKPOT_SEED = 250_000;
/** The jackpot's history starts here (any fixed moment in the past). */
export const JACKPOT_EPOCH = Date.UTC(2026, 9, 1, 4); // 1 Oct 2026, midnight Eastern
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** A round lasts between these. */
export const MIN_ROUND_MS = 2 * DAY;
export const MAX_ROUND_MS = 6 * DAY;
/** How long the board announces a win. */
export const WIN_SHOW_MS = MINUTE;
/** On average, coins a minute added at the busiest hour's pace of 1. */
const COINS_PER_MINUTE = 260;
/**
 * How busy each hour is, by the hour on the clock in the Eastern time zone
 * (standard time, UTC-5; it stays an hour out during daylight saving time,
 * which only shifts when the evening rush comes). Quiet overnight, busiest
 * in the evening.
 */
export const HOURLY_PACE = [
  0.55, 0.45, 0.35, 0.28, 0.24, 0.24, 0.28, 0.35, 0.45, 0.55, 0.62, 0.68, // midnight to 11 am
  0.74, 0.78, 0.82, 0.86, 0.92, 1.05, 1.25, 1.45, 1.6, 1.62, 1.4, 0.9, // noon to 11 pm
];
const EASTERN_OFFSET_MS = -5 * 60 * MINUTE;

/** A number from 0 to 1 that's always the same for the same inputs (a small integer hash). */
function noise(...parts: number[]): number {
  let h = 0x9e3779b9;
  for (const part of parts) {
    h = Math.imul(h ^ (part | 0), 0x85ebca6b);
    h = Math.imul(h ^ Math.floor(part / 4294967296), 0xc2b2ae35);
    h ^= h >>> 13;
  }
  h = Math.imul(h ^ (h >>> 16), 0x27d4eb2d);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** How long round `round` lasts, from 2 to 6 days, to the minute. */
export function roundLength(round: number): number {
  return MIN_ROUND_MS + Math.floor((noise(1, round) * (MAX_ROUND_MS - MIN_ROUND_MS)) / MINUTE) * MINUTE;
}

/** How busy the given minute is (by the Eastern hour). */
export function paceAt(minuteStart: number): number {
  const hour = Math.floor(((minuteStart + EASTERN_OFFSET_MS) % DAY + DAY) % DAY / (60 * MINUTE));
  return HOURLY_PACE[hour];
}

/** The coins one whole minute adds: its hour's pace, varied by 40% either way. */
function minuteCoins(minute: number): number {
  return Math.round(COINS_PER_MINUTE * paceAt(minute * MINUTE) * (0.6 + 0.8 * noise(2, minute)));
}

/** How much of minute `minute`'s coins have come in by second `second` (0 to 60), in whole bets. */
function minuteShare(minute: number, second: number): number {
  // About half the seconds have a bet in them, each a different size.
  let total = 0;
  let sofar = 0;
  for (let s = 0; s < 60; s++) {
    const bet = noise(3, minute, s) < 0.5 ? 0 : noise(4, minute, s);
    total += bet;
    if (s < second) sofar += bet;
  }
  return total === 0 ? 0 : sofar / total;
}

interface Round {
  index: number;
  start: number;
  end: number;
}

// Round boundaries, found once and kept, since they only ever extend forward.
const rounds: Round[] = [];
function roundAt(now: number): Round {
  if (now < JACKPOT_EPOCH) return { index: -1, start: -Infinity, end: JACKPOT_EPOCH };
  if (!rounds.length) rounds.push({ index: 0, start: JACKPOT_EPOCH, end: JACKPOT_EPOCH + roundLength(0) });
  while (rounds[rounds.length - 1].end <= now) {
    const last = rounds[rounds.length - 1];
    rounds.push({ index: last.index + 1, start: last.end, end: last.end + roundLength(last.index + 1) });
  }
  // Usually the last one; otherwise search back (an earlier moment was asked for).
  for (let i = rounds.length - 1; i >= 0; i--) if (rounds[i].start <= now) return rounds[i];
  return rounds[0];
}

// For each round, the coins added by the end of each whole minute so far, worked out once.
const added = new Map<number, number[]>();
function coinsByMinute(round: Round, minutes: number): number {
  let sums = added.get(round.index);
  if (!sums) {
    sums = [0];
    added.set(round.index, sums);
  }
  const first = Math.floor(round.start / MINUTE);
  while (sums.length <= minutes) sums.push(sums[sums.length - 1] + minuteCoins(first + sums.length - 1));
  return sums[minutes];
}

/** The jackpot during `round` at `now` (which must be inside it). */
function amountIn(round: Round, now: number): number {
  if (round.index < 0) return JACKPOT_SEED;
  const elapsed = now - round.start;
  const minutes = Math.floor(elapsed / MINUTE);
  const minute = Math.floor(round.start / MINUTE) + minutes;
  const second = Math.floor((elapsed % MINUTE) / 1000);
  return JACKPOT_SEED + coinsByMinute(round, minutes) + Math.floor(minuteCoins(minute) * minuteShare(minute, second));
}

export interface JackpotState {
  /** What the board shows, in coins. */
  amount: number;
  /** The last win before now: when and how much; null before the first. */
  lastWin: { at: number; amount: number } | null;
  /** True for WIN_SHOW_MS after a win, while the board announces it. */
  justWon: boolean;
}

/** The jackpot board at the moment `now` (milliseconds since 1970, as from Date.now()). */
export function jackpotAt(now: number): JackpotState {
  const round = roundAt(now);
  let lastWin: JackpotState['lastWin'] = null;
  if (round.index > 0) {
    const previous = roundAt(round.start - 1);
    lastWin = { at: round.start, amount: amountIn(previous, round.start - 1) };
  }
  const justWon = lastWin !== null && now - lastWin.at < WIN_SHOW_MS;
  return { amount: justWon && lastWin ? lastWin.amount : amountIn(round, now), lastWin, justWon };
}

/** "TODAY", "YESTERDAY" or "3 DAYS AGO": when the jackpot was last won, by calendar days in Eastern time. */
export function wonWhen(at: number, now: number): string {
  const day = (t: number) => Math.floor((t + EASTERN_OFFSET_MS) / DAY);
  const days = day(now) - day(at);
  if (days <= 0) return 'TODAY';
  if (days === 1) return 'YESTERDAY';
  return `${days} DAYS AGO`;
}
