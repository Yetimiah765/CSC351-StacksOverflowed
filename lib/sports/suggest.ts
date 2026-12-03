// The AI assistant's sports betting suggestion (SRS-1005.1), used by
// POST /api/sports/suggest. Pure and DB-free: it works only from the event
// data the sync has already stored (the game and its markets' current odds),
// with no outside AI service, API key or extra call to The Odds API.
//
// Each market's decimal odds give an implied chance for each outcome (1 /
// odds). Those add up to a little over 100% because of the bookmaker's
// margin, so they're scaled back to 100% to get a fair chance. The suggestion
// is the open outcome with the best fair chance of winning, with a short reason
// that gives that chance, what a 100-coin bet would pay, and what the riskier
// side would pay instead. It's only a suggestion: placing (or not placing) the
// bet is up to the player.

import type { SportsEvent, SportsMarket, SportsOption } from './events';
import { potentialPayout } from './payout';

export type WagerSuggestion = {
  eventId: number;
  marketId: number;
  optionId: number;
  /** The market's name, e.g. "Moneyline". */
  marketName: string;
  marketType: SportsMarket['type'];
  /** The outcome to back, e.g. "Dallas Cowboys" or "Over 48.5". */
  pick: string;
  decimalOdds: number;
  /** Fair chance of winning, 0 to 1, with the bookmaker's margin taken out. */
  chance: number;
  /** What a 100-coin bet on the pick would pay back, stake included. */
  payoutPer100: number;
  /** One or two sentences on why. */
  reason: string;
};

export type SuggestionResult = { ok: true; suggestion: WagerSuggestion } | { ok: false; error: string };

// When markets tie on chance, the simplest bet to understand comes first.
const MARKET_PREFERENCE: SportsMarket['type'][] = ['moneyline', 'point_spread', 'total'];

/** Fair chance of each option in a market, in the market's option order. */
export function fairChances(market: SportsMarket): number[] {
  const implied = market.options.map((o) => 1 / o.decimalOdds);
  const total = implied.reduce((sum, p) => sum + p, 0);
  return implied.map((p) => p / total);
}

/** 0.6234 → "62%". */
export function percent(chance: number): string {
  return `${Math.round(chance * 100)}%`;
}

function usable(market: SportsMarket): boolean {
  return market.isOpen && market.options.length >= 2 && market.options.every((o) => o.decimalOdds > 1);
}

function explain(market: SportsMarket, option: SportsOption, chance: number, other: SportsOption | undefined, otherChance: number): string {
  const odds = option.decimalOdds.toFixed(2);
  const pays = potentialPayout(100, option.decimalOdds);
  const close = chance < 0.55;
  const alternative = other
    ? ` ${other.label} would pay more (${other.decimalOdds.toFixed(2)}) but wins only about ${percent(otherChance)} of the time.`
    : '';

  let lead: string;
  if (market.type === 'moneyline') {
    lead =
      option.side === 'draw'
        ? `A draw is the likeliest result at ${odds}, about ${percent(chance)} once the bookmaker's margin is taken out.`
        : `The odds make ${option.label} the favorite to win at ${odds}, about ${percent(chance)} once the bookmaker's margin is taken out.`;
  } else if (market.type === 'point_spread') {
    lead = `${option.label} is the stronger side of the spread at ${odds}, about ${percent(chance)} to cover.`;
  } else {
    lead = `${option.label} points is the likelier side of the total at ${odds}, about ${percent(chance)}.`;
  }

  const caution = close ? ' It is close to a coin flip, so keep the stake small.' : '';
  return `${lead} A 100-coin bet pays back ${pays} coins.${alternative}${caution}`;
}

/**
 * SRS-1005.1: the suggestion for one game, from its stored odds. Refused for a
 * game that can no longer be bet on, or that has no open market with odds.
 */
export function suggestWager(event: SportsEvent): SuggestionResult {
  if (event.status !== 'Upcoming') {
    return { ok: false, error: 'Betting on this game has closed, so there is nothing to suggest.' };
  }
  const markets = event.markets.filter(usable);
  if (markets.length === 0) return { ok: false, error: 'This game has no open odds to base a suggestion on yet.' };

  let best: { market: SportsMarket; option: SportsOption; chance: number; chances: number[] } | null = null;
  for (const market of [...markets].sort((a, b) => MARKET_PREFERENCE.indexOf(a.type) - MARKET_PREFERENCE.indexOf(b.type))) {
    const chances = fairChances(market);
    market.options.forEach((option, i) => {
      const chance = chances[i]!;
      // Strictly better only, so ties keep the earlier market and option.
      if (!best || chance > best.chance + 1e-9) best = { market, option, chance, chances };
    });
  }

  const { market, option, chance, chances } = best!;
  // The riskier choice in the same market: the likeliest of the rest.
  let other: SportsOption | undefined;
  let otherChance = 0;
  market.options.forEach((o, i) => {
    if (o.id !== option.id && chances[i]! > otherChance) {
      other = o;
      otherChance = chances[i]!;
    }
  });

  return {
    ok: true,
    suggestion: {
      eventId: event.id,
      marketId: market.id,
      optionId: option.id,
      marketName: market.name,
      marketType: market.type,
      pick: option.label,
      decimalOdds: option.decimalOdds,
      chance,
      payoutPer100: potentialPayout(100, option.decimalOdds),
      reason: explain(market, option, chance, other, otherChance),
    },
  };
}
