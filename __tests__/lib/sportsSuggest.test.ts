import { describe, expect, it } from 'vitest';
import type { SportsEvent, SportsMarket } from '../../lib/sports/events';
import { fairChances, suggestWager } from '../../lib/sports/suggest';

function market(type: SportsMarket['type'], id: number, options: [string, SportsMarket['options'][number]['side'], number][], isOpen = true): SportsMarket {
  return {
    id,
    type,
    name: type === 'moneyline' ? 'Moneyline' : type === 'point_spread' ? 'Point Spread' : 'Over/Under',
    line: null,
    isOpen,
    description: '',
    rules: '',
    tieRules: null,
    refundConditions: '',
    options: options.map(([label, side, decimalOdds], i) => ({ id: id * 10 + i, side, label, winningCondition: '', decimalOdds })),
  };
}

function game(markets: SportsMarket[], status: SportsEvent['status'] = 'Upcoming'): SportsEvent {
  return {
    id: 7,
    sport: 'American Football',
    league: 'NFL',
    leagueId: 5,
    homeTeam: 'Dallas Cowboys',
    awayTeam: 'Tampa Bay Buccaneers',
    startTime: '2026-12-06T18:00:00Z',
    status,
    homeScore: null,
    awayScore: null,
    resultPending: false,
    markets,
  };
}

const moneyline = market('moneyline', 1, [
  ['Tampa Bay Buccaneers', 'away', 4.6],
  ['Dallas Cowboys', 'home', 1.21],
]);
const spread = market('point_spread', 2, [
  ['Tampa Bay Buccaneers +7.5', 'away', 1.91],
  ['Dallas Cowboys -7.5', 'home', 1.91],
]);
const total = market('total', 3, [
  ['Over 48.5', 'over', 1.89],
  ['Under 48.5', 'under', 1.93],
]);

describe('fairChances', () => {
  it('takes the bookmaker’s margin out so the chances add up to 100%', () => {
    const chances = fairChances(moneyline);
    expect(chances[0]! + chances[1]!).toBeCloseTo(1, 10);
    expect(chances[1]).toBeCloseTo(1 / 1.21 / (1 / 1.21 + 1 / 4.6), 10);
  });
});

describe('suggestWager (SRS-1005.1)', () => {
  it('suggests the outcome most likely to win, from the game’s odds', () => {
    const result = suggestWager(game([total, spread, moneyline]));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.suggestion).toMatchObject({
      eventId: 7,
      marketId: 1,
      optionId: 11,
      marketName: 'Moneyline',
      pick: 'Dallas Cowboys',
      decimalOdds: 1.21,
      payoutPer100: 121,
    });
    expect(result.suggestion.chance).toBeCloseTo(0.792, 3);
  });

  it('explains the chance, the payout and the riskier side', () => {
    const result = suggestWager(game([moneyline]));
    if (!result.ok) throw new Error(result.error);

    expect(result.suggestion.reason).toBe(
      "The odds make Dallas Cowboys the favorite to win at 1.21, about 79% once the bookmaker's margin is taken out. " +
        'A 100-coin bet pays back 121 coins. Tampa Bay Buccaneers would pay more (4.60) but wins only about 21% of the time.'
    );
  });

  it('warns when the pick is close to a coin flip', () => {
    const result = suggestWager(game([total]));
    if (!result.ok) throw new Error(result.error);

    expect(result.suggestion.pick).toBe('Over 48.5');
    expect(result.suggestion.reason).toContain('close to a coin flip');
  });

  it('prefers the moneyline when markets are equally likely', () => {
    const even = market('moneyline', 4, [
      ['Tampa Bay Buccaneers', 'away', 1.91],
      ['Dallas Cowboys', 'home', 1.91],
    ]);
    const result = suggestWager(game([spread, even]));
    if (!result.ok) throw new Error(result.error);

    expect(result.suggestion.marketId).toBe(4);
  });

  it('can suggest a draw in a three-way market', () => {
    const soccer = market('moneyline', 5, [
      ['Arsenal', 'away', 3.4],
      ['Chelsea', 'home', 3.3],
      ['Draw', 'draw', 2.2],
    ]);
    const result = suggestWager(game([soccer]));
    if (!result.ok) throw new Error(result.error);

    expect(result.suggestion.pick).toBe('Draw');
    expect(result.suggestion.reason).toContain('A draw is the likeliest result');
  });

  it('skips closed markets', () => {
    const closedMoneyline = { ...moneyline, isOpen: false };
    const result = suggestWager(game([closedMoneyline, total]));
    if (!result.ok) throw new Error(result.error);

    expect(result.suggestion.marketId).toBe(3);
  });

  it.each(['In Progress', 'Completed', 'Canceled', 'Postponed'] as const)('refuses for a game that is %s', (status) => {
    expect(suggestWager(game([moneyline], status))).toEqual({
      ok: false,
      error: 'Betting on this game has closed, so there is nothing to suggest.',
    });
  });

  it('refuses when there are no open odds', () => {
    expect(suggestWager(game([{ ...moneyline, isOpen: false }])).ok).toBe(false);
    expect(suggestWager(game([])).ok).toBe(false);
  });
});
