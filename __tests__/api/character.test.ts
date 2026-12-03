import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// See __tests__/api/auth.test.ts for the rationale behind this builder shape.
function makeTableMock() {
  const builder: {
    select: ReturnType<typeof vi.fn>;
    eq: ReturnType<typeof vi.fn>;
    upsert: ReturnType<typeof vi.fn>;
    maybeSingle: ReturnType<typeof vi.fn>;
    then: (onResolve: (value: unknown) => unknown, onReject?: (reason: unknown) => unknown) => Promise<unknown>;
    defaultResult: { data?: unknown; error: unknown };
    maybeSingleResult: { data: unknown; error: unknown };
  } = {
    select: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    upsert: vi.fn(() => builder),
    maybeSingle: vi.fn(() => Promise.resolve(builder.maybeSingleResult)),
    then: (onResolve, onReject) => Promise.resolve(builder.defaultResult).then(onResolve, onReject),
    defaultResult: { data: null, error: null },
    maybeSingleResult: { data: null, error: null },
  };
  return builder;
}

const tables = {
  player_sessions: makeTableMock(),
  player_characters: makeTableMock(),
};

vi.mock('../../lib/supabase', () => ({
  getSupabaseClient: vi.fn(() => ({ from: vi.fn((table: keyof typeof tables) => tables[table]) })),
}));

import { GET, POST } from '../../app/api/profile/character/route';
import { CHARACTERS, DEFAULT_CHARACTER_ID, characterToDraw, isCharacterId } from '../../lib/characters';

function req(method: 'GET' | 'POST', body?: unknown, token: string | null = 'valid-token') {
  return new Request('http://localhost/api/profile/character', {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  for (const table of Object.values(tables)) {
    table.select.mockClear();
    table.eq.mockClear();
    table.upsert.mockClear();
    table.defaultResult = { data: null, error: null };
    table.maybeSingleResult = { data: null, error: null };
  }
  tables.player_sessions.maybeSingleResult = { data: { player_id: 7 }, error: null };
});

describe('GET /api/profile/character', () => {
  it('needs a logged-in player', async () => {
    expect((await GET(req('GET', undefined, null))).status).toBe(401);
  });

  it('is Michelle for a player who has never picked', async () => {
    const response = await GET(req('GET'));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ characterId: DEFAULT_CHARACTER_ID });
    expect(tables.player_characters.eq).toHaveBeenCalledWith('player_id', 7);
  });

  it("returns the player's own pick", async () => {
    tables.player_characters.maybeSingleResult = { data: { character_id: 'remy' }, error: null };

    expect(await (await GET(req('GET'))).json()).toEqual({ characterId: 'remy' });
  });

  it('falls back to Michelle for a character no longer on the list', async () => {
    tables.player_characters.maybeSingleResult = { data: { character_id: 'retired' }, error: null };

    expect(await (await GET(req('GET'))).json()).toEqual({ characterId: DEFAULT_CHARACTER_ID });
  });

  it('is a 500 when the database fails', async () => {
    tables.player_characters.maybeSingleResult = { data: null, error: { message: 'boom' } };

    expect((await GET(req('GET'))).status).toBe(500);
  });
});

describe('POST /api/profile/character', () => {
  it('needs a logged-in player', async () => {
    expect((await POST(req('POST', { characterId: 'remy' }, null))).status).toBe(401);
    expect(tables.player_characters.upsert).not.toHaveBeenCalled();
  });

  it("saves the pick as the player's own row", async () => {
    const response = await POST(req('POST', { characterId: 'sophie' }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ characterId: 'sophie' });
    expect(tables.player_characters.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ player_id: 7, character_id: 'sophie' }),
      { onConflict: 'player_id' }
    );
  });

  it('refuses a character that is not on the list, saving nothing', async () => {
    for (const characterId of ['nobody', '', 42, null]) {
      expect((await POST(req('POST', { characterId }))).status).toBe(400);
    }
    expect(tables.player_characters.upsert).not.toHaveBeenCalled();
  });

  it('refuses a body that is not JSON', async () => {
    expect((await POST(req('POST', 'not json'))).status).toBe(400);
  });

  it('is a 500 when the save fails', async () => {
    tables.player_characters.defaultResult = { data: null, error: { message: 'boom' } };

    expect((await POST(req('POST', { characterId: 'adam' }))).status).toBe(500);
  });
});

describe('character list', () => {
  it('starts with Michelle and has the casual and everyday Mixamo characters, each once', () => {
    const ids = CHARACTERS.map((character) => character.id);
    expect(ids[0]).toBe('michelle');
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(
      expect.arrayContaining(['adam', 'bryce', 'david', 'elizabeth', 'james', 'joe', 'josh', 'leonard', 'louise', 'megan', 'remy', 'sophie', 'suzie'])
    );
    expect(isCharacterId('remy')).toBe(true);
    expect(isCharacterId('Remy')).toBe(false);
  });

  it('matches the CHECK constraint in schema.sql and the migration', () => {
    for (const file of ['supabase/schema.sql', 'supabase/migrations/2026-12-03_player_characters.sql']) {
      const sql = readFileSync(join(process.cwd(), file), 'utf8');
      const check = sql.match(/chk_player_characters_character_id\s+CHECK \(character_id IN \(([^)]*)\)\)/);
      expect(check, file).not.toBeNull();
      const inSql = [...(check as RegExpMatchArray)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
      expect(inSql, file).toEqual(CHARACTERS.map((character) => character.id));
    }
  });

  it('has a model and a portrait on disk for Michelle and every installed character', () => {
    const publicDir = join(process.cwd(), 'public');
    const installed: string[] = JSON.parse(readFileSync(join(publicDir, 'models/characters/installed.json'), 'utf8'));
    for (const character of CHARACTERS.filter((c) => c.id === DEFAULT_CHARACTER_ID || installed.includes(c.id))) {
      expect(existsSync(join(publicDir, character.modelUrl)), character.modelUrl).toBe(true);
      expect(existsSync(join(publicDir, character.portraitUrl)), character.portraitUrl).toBe(true);
    }
    expect(installed.every((id) => isCharacterId(id))).toBe(true);
  });

  it("draws the player's pick only once its model has been added, otherwise Michelle", () => {
    expect(characterToDraw('remy', ['remy']).id).toBe('remy');
    expect(characterToDraw('remy', []).id).toBe('michelle');
    expect(characterToDraw(null, ['remy']).id).toBe('michelle');
    expect(characterToDraw('michelle', []).id).toBe('michelle');
  });
});
