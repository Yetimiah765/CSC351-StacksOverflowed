import { beforeEach, describe, expect, it, vi } from 'vitest';

// See __tests__/api/auth.test.ts for the rationale behind this builder shape:
// chain methods return the same object, and awaiting it resolves to `result`.
function makeTableMock() {
  const builder: {
    select: ReturnType<typeof vi.fn>;
    eq: ReturnType<typeof vi.fn>;
    then: (onResolve: (value: unknown) => unknown, onReject?: (reason: unknown) => unknown) => Promise<unknown>;
    result: { data: unknown; error: unknown };
  } = {
    select: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    then: (onResolve, onReject) => Promise.resolve(builder.result).then(onResolve, onReject),
    result: { data: [], error: null },
  };
  return builder;
}

// A live session for player 9, the one asking (lib/auth.ts looks the token up here).
const sessions = {
  select: vi.fn(() => sessions),
  eq: vi.fn(() => sessions),
  maybeSingle: vi.fn(() => Promise.resolve(sessions.result)),
  result: { data: { player_id: 9 } as unknown, error: null as unknown },
};

const tables = {
  player_equipped_cosmetics: makeTableMock(),
  player_sessions: sessions,
};

vi.mock('../../lib/supabase', () => ({
  getSupabaseClient: vi.fn(() => ({
    from: vi.fn((table: keyof typeof tables) => tables[table]),
  })),
}));

import { GET } from '../../app/api/players/[playerId]/cosmetics/route';

const LOGGED_IN = { authorization: 'Bearer live-token' };

function get(playerId: string, headers: Record<string, string> = LOGGED_IN) {
  return GET(new Request(`http://localhost/api/players/${playerId}/cosmetics`, { headers }), { params: { playerId } });
}

describe("A player's equipped cosmetics (shown at the poker table)", () => {
  beforeEach(() => {
    const table = tables.player_equipped_cosmetics;
    table.select.mockClear();
    table.eq.mockClear();
    table.result = { data: [], error: null };
    sessions.result = { data: { player_id: 9 }, error: null };
  });

  it('refuses a request without a live session, before reading anything', async () => {
    expect((await get('7', {})).status).toBe(401);
    expect((await get('7', { authorization: 'not-a-bearer-token' })).status).toBe(401);
    sessions.result = { data: null, error: null };
    expect((await get('7', { authorization: 'Bearer not-a-live-session' })).status).toBe(401);
    expect(tables.player_equipped_cosmetics.select).not.toHaveBeenCalled();
  });

  it("returns the art key equipped in each category, for any player (SRS-120.1)", async () => {
    tables.player_equipped_cosmetics.result = {
      data: [
        { category: 'Card', cosmetics: { asset_path: 'neon-horizon' } },
        { category: 'Chip', cosmetics: { asset_path: 'classic-red' } },
        { category: 'Profile Outline', cosmetics: { asset_path: 'golden-laurel' } },
      ],
      error: null,
    };

    const response = await get('7');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ card: 'neon-horizon', chip: 'classic-red', outline: 'golden-laurel' });
    expect(tables.player_equipped_cosmetics.eq).toHaveBeenCalledWith('player_id', 7);
  });

  it('returns null for a category with nothing equipped', async () => {
    tables.player_equipped_cosmetics.result = {
      data: [{ category: 'Chip', cosmetics: { asset_path: 'ocean-tide' } }],
      error: null,
    };

    expect(await (await get('7')).json()).toEqual({ card: null, chip: 'ocean-tide', outline: null });
  });

  it('rejects a player id that is not a whole number', async () => {
    const response = await get('abc');
    expect(response.status).toBe(400);
    expect(tables.player_equipped_cosmetics.select).not.toHaveBeenCalled();
  });

  it('returns 500 when the lookup fails', async () => {
    tables.player_equipped_cosmetics.result = { data: null, error: { message: 'boom' } };
    const response = await get('7');
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Could not load this player's cosmetics." });
  });
});
