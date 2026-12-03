// The blackjack AI assistant's advice (SRS-1001 - SRS-1004), shared by
// POST /api/blackjack/suggest and the blackjack page. Pure and DB-free: no
// outside AI service or API key is involved.
//
// The recommendation is basic strategy for this table's rules: the dealer
// stands on every 17 (SRS-906.1), Double on any first two cards, including
// after a split (SRS-910.1, SRS-911.3), and one Split per round (SRS-911.1).
// Basic strategy is the move with the best expected result for each player
// hand against each dealer up card, so the advice is the same every time for
// the same cards, and every suggestion comes with a short reason (SRS-1003.1).
// It's only advice: nothing here, or in the routes, limits which legal moves
// the player can make (SRS-1004.1).
//
// Traceability (docs/requirements/SRS):
//   SRS-1001.1  The fee is 10% of the active hand's bet (suggestionFee())
//   SRS-1003.1  Every suggestion has a reason
//   SRS-1004.1  Advice only: it never changes which moves are legal

import { cardPoints, handTotal, type BlackjackMove, type Card } from './blackjack';

export interface BlackjackSuggestion {
  move: BlackjackMove;
  /** One or two sentences on why (SRS-1003.1). */
  reason: string;
}

/** What the player can do right now, rules and coins both. */
export interface SuggestionOptions {
  /** Double is allowed (canDouble()) and the player has another bet's worth of coins. */
  canDouble: boolean;
  /** Split is allowed (canSplit()) and the player has another bet's worth of coins. */
  canSplit: boolean;
}

/** The share of the active hand's bet a suggestion costs (SRS-1001.1). */
export const SUGGESTION_FEE_PERCENT = 10;

/**
 * SRS-1001.1: 10% of the active hand's bet, rounded up to whole coins, since
 * the balance only holds whole coins (a 25-coin bet costs 3). Never under 1.
 */
export function suggestionFee(handBet: number): number {
  return Math.max(1, Math.ceil((handBet * SUGGESTION_FEE_PERCENT) / 100));
}

export const MOVE_LABELS: Record<BlackjackMove, string> = {
  hit: 'Hit',
  stand: 'Stand',
  double: 'Double',
  split: 'Split',
};

/** 'the dealer's 6', 'the dealer's Ace', 'the dealer's 10' (any ten-value card). */
function upCardName(up: number): string {
  return `the dealer's ${up === 11 ? 'Ace' : up}`;
}

/** The dealer is showing a weak card: likely to bust drawing to 17. */
function dealerWeak(up: number): boolean {
  return up >= 2 && up <= 6;
}

function pairName(card: Card): string {
  const rank = card[0] as string;
  if (rank === 'A') return 'Aces';
  if (rank === 'T') return '10s';
  if ('JQK'.includes(rank)) return { J: 'Jacks', Q: 'Queens', K: 'Kings' }[rank] as string;
  return `${rank}s`;
}

/** Split advice for a pair, or null to play it as an ordinary total. */
function pairAdvice(cards: Card[], up: number): BlackjackSuggestion | null {
  const value = cardPoints(cards[0] as Card);
  const name = pairName(cards[0] as Card);
  const against = upCardName(up);
  const split = (reason: string): BlackjackSuggestion => ({ move: 'split', reason });

  switch (value) {
    case 11:
      return split('Always split Aces: each one starts a new hand at 11, where any 10-value card makes 21.');
    case 8:
      return split(
        'Always split 8s: 16 is the worst total in blackjack, while two hands starting at 8 each have a fair chance.'
      );
    case 9:
      return up === 7 || up === 10 || up === 11
        ? null
        : split(`Split 9s against ${against}: two hands starting at 9 should beat it more often than one 18.`);
    case 7:
      return up <= 7
        ? split(`Split 7s against ${against}: 14 is weak, and two hands starting at 7 do better against a low card.`)
        : null;
    case 6:
      return up <= 6
        ? split(`Split 6s against ${against}: the dealer is likely to bust, so put more coins on the table.`)
        : null;
    case 4:
      return up === 5 || up === 6
        ? split(`Split 4s against ${against}: the dealer's most likely card to bust, so it's worth a second bet.`)
        : null;
    case 3:
    case 2:
      return up <= 7
        ? split(`Split ${name} against ${against}: each hand can grow into a strong total while the dealer is weak.`)
        : null;
    default:
      // 10s are already 20, and 5s are better played as a hard 10.
      return null;
  }
}

/**
 * The basic-strategy move for the hand being played, with its reason.
 * `cards` is that hand's cards, `dealerUp` the dealer's face-up card.
 */
export function suggestMove(cards: Card[], dealerUp: Card, options: SuggestionOptions): BlackjackSuggestion {
  const up = cardPoints(dealerUp);
  const against = upCardName(up);
  const { total, soft } = handTotal(cards);

  if (options.canSplit && cards.length === 2 && cards[0]![0] === cards[1]![0]) {
    const advice = pairAdvice(cards, up);
    if (advice) return advice;
  }

  // Double when allowed and affordable, otherwise the fallback move.
  const doubleOr = (fallback: 'hit' | 'stand', reason: string, fallbackReason: string): BlackjackSuggestion =>
    options.canDouble ? { move: 'double', reason } : { move: fallback, reason: fallbackReason };

  if (soft && total <= 21) {
    if (total >= 20) return { move: 'stand', reason: `Soft ${total} is already a winning hand. Stand.` };
    if (total === 19) {
      return up === 6
        ? doubleOr(
            'stand',
            `Soft 19 against ${against}: the dealer busts often, and your Ace means one card can't bust you. Double.`,
            `Soft 19 is strong. Stand.`
          )
        : { move: 'stand', reason: `Soft 19 is strong against ${against}. Stand.` };
    }
    if (total === 18) {
      if (dealerWeak(up)) {
        return doubleOr(
          'stand',
          `Soft 18 against ${against}: the dealer is likely to bust, and one more card can't bust you. Double.`,
          `Soft 18 against ${against} is ahead. Stand.`
        );
      }
      if (up === 7 || up === 8) return { move: 'stand', reason: `Soft 18 beats or ties ${against} most of the time. Stand.` };
      return {
        move: 'hit',
        reason: `Soft 18 is behind against ${against}, and your Ace means one card can't bust you. Hit.`,
      };
    }
    // Soft 13 - 17: never a strong total, and a hit can't bust.
    const doubleFrom = total === 17 ? 3 : total >= 15 ? 4 : 5;
    if (up >= doubleFrom && up <= 6) {
      return doubleOr(
        'hit',
        `Soft ${total} against ${against}: the dealer is weak and a card can't bust you, so put more coins in. Double.`,
        `Soft ${total} can't bust with one card, and it needs to improve. Hit.`
      );
    }
    return { move: 'hit', reason: `Soft ${total} is too weak to stand on, and your Ace means one card can't bust you. Hit.` };
  }

  // Hard totals.
  if (total >= 17) {
    return { move: 'stand', reason: `Hard ${total}: most cards would bust you. Stand and let the dealer draw.` };
  }
  if (total >= 13) {
    return dealerWeak(up)
      ? {
          move: 'stand',
          reason: `Hard ${total} against ${against}: the dealer has to draw and will bust often. Don't risk busting first. Stand.`,
        }
      : {
          move: 'hit',
          reason: `Hard ${total} against ${against}: the dealer will likely reach 17 or more, so ${total} usually loses. Hit.`,
        };
  }
  if (total === 12) {
    return up >= 4 && up <= 6
      ? { move: 'stand', reason: `12 against ${against}: the dealer busts often, and only a 10 would bust you. Stand.` }
      : { move: 'hit', reason: `12 against ${against} rarely wins as it is, and only a 10-value card can bust you. Hit.` };
  }
  if (total === 11) {
    return up === 11
      ? { move: 'hit', reason: `11 against an Ace: the dealer is strong, so take a card without doubling the risk. Hit.` }
      : doubleOr(
          'hit',
          `11 against ${against}: any 10-value card makes 21, so this is the best time to double your bet. Double.`,
          `11 can't bust and has a good chance of reaching 21. Hit.`
        );
  }
  if (total === 10) {
    return up <= 9
      ? doubleOr(
          'hit',
          `10 against ${against}: a 10-value card makes 20, and you're ahead of the dealer's card. Double.`,
          `10 can't bust and often improves to 20. Hit.`
        )
      : { move: 'hit', reason: `10 against ${against}: the dealer is strong, so take a card without doubling the risk. Hit.` };
  }
  if (total === 9 && up >= 3 && up <= 6) {
    return doubleOr(
      'hit',
      `9 against ${against}: the dealer is weak, so it's worth doubling for one card. Double.`,
      `9 can't bust and needs to improve. Hit.`
    );
  }
  return { move: 'hit', reason: `${total} can't bust with one more card and is too low to win as it is. Hit.` };
}
