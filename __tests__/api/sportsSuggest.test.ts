import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EventRow } from '../../lib/sports/events';

// Each table answers its next queued { data, error } on .maybeSingle(), and
// records the filters it was asked for.
const mocks = vi.hoisted(() => ({
  results: {} as Record<string, { data: unknown; error: unknown }[]>,
  filters: [] as [string, string, unknown][],
}));

vi.mock('../../lib/supabase', () => ({
  getSupabaseClient: vi.fn(() => ({
    from: (table: string) => {
      const builder = {
        select: () => builder,
        eq: (column: string, value: unknown) => {
          mocks.filters.push([table, column, value]);
          return builder;
        },
        maybeSingle: () => Promise.resolve(mocks.results[table]?.shift() ?? { data: null, error: null }),
      };
      return builder;
    },
  })),
}));

import { POST } from '../../app/api/sports/suggest/route';

function signedIn() {
  (mocks.results.player_sessions ??= []).push({ data: { player_id: 1 }, error: null });
}

function gameInDatabase(row: EventRow | null, error: unknown = null) {
  (mocks.results.sports_events ??= []).push({ data: row, error });
}

function ask(body: unknown, token: string | null = 'valid-token') {
  return POST(
    new Request('http://localhost/api/sports/suggest', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    })
  );
}

const MARKET_TYPE = { display_name: 'Moneyline', description: '', rules_text: '', tie_rules: null, refund_conditions: '' };

// A week ahead, so betting is open whenever the test runs.
function row(overrides: Partial<EventRow> = {}): EventRow {
  return {
    event_id: 7,
    start_time: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    status: 'Upcoming',
    home_score: null,
    away_score: null,
    home_team_id: 10,
    away_team_id: 11,
    league: { league_id: 5, league_name: 'NFL', sport: { sport_name: 'American Football' } },
    home: { team_name: 'Dallas Cowboys' },
    away: { team_name: 'Tampa Bay Buccaneers' },
    betting_markets: [
      {
        market_id: 101,
        market_type_code: 'moneyline',
        line: null,
        is_open: true,
        market_types: MARKET_TYPE,
        betting_options: [
          { option_id: 3, team_id: 10, option_label: 'Dallas Cowboys', winning_condition: '', decimal_odds: '1.210' },
          { option_id: 4, team_id: 11, option_label: 'Tampa Bay Buccaneers', winning_condition: '', decimal_odds: '4.600' },
        ],
      },
    ],
    ...overrides,
  };
}

beforeEach(() => {
  mocks.results = {};
  mocks.filters = [];
});

describe('POST /api/sports/suggest (SRS-1005.1)', () => {
  it('suggests a bet for the game asked about, from its stored odds', async () => {
    signedIn();
    gameInDatabase(row());

    const response = await ask({ eventId: 7 });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(mocks.filters).toContainEqual(['sports_events', 'event_id', 7]);
    expect(body.suggestion).toMatchObject({
      eventId: 7,
      marketId: 101,
      optionId: 3,
      pick: 'Dallas Cowboys',
      decimalOdds: 1.21,
      payoutPer100: 121,
    });
    expect(body.suggestion.reason).toContain('Dallas Cowboys the favorite');
  });

  it('refuses for a game that has started (409)', async () => {
    signedIn();
    gameInDatabase(row({ status: 'In Progress' }));

    const response = await ask({ eventId: 7 });

    expect(response.status).toBe(409);
    expect((await response.json()).error).toBe('Betting on this game has closed, so there is nothing to suggest.');
  });

  it('answers 404 for a game that does not exist', async () => {
    signedIn();
    gameInDatabase(null);

    expect((await ask({ eventId: 99 })).status).toBe(404);
  });

  it('answers 500 when the game cannot be read', async () => {
    signedIn();
    gameInDatabase(null, { message: 'boom' });

    expect((await ask({ eventId: 7 })).status).toBe(500);
  });

  it.each([{}, { eventId: '7' }, { eventId: 0 }, { eventId: 1.5 }])('rejects a bad body %s', async (body) => {
    signedIn();

    expect((await ask(body)).status).toBe(400);
  });

  it('is only for logged-in players', async () => {
    expect((await ask({ eventId: 7 }, null)).status).toBe(401);
    // No session row for the token.
    expect((await ask({ eventId: 7 })).status).toBe(401);
  });
});
