import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Security checklist: a reply never carries error details or tells the
// browser how the server is built. When a server setting is missing (the
// poker secret, or the database credentials), JN's routes log which one on
// the server and send the player only a plain message.

vi.mock('../../lib/supabase', () => ({ getSupabaseClient: vi.fn(() => null) }));

import { SERVER_UNAVAILABLE } from '../../lib/serverError';
import { POST as pokerAction } from '../../app/api/poker/action/route';
import { POST as holeCards } from '../../app/api/poker/hole-cards/route';
import { POST as notices } from '../../app/api/poker/notices/route';
import { POST as presence } from '../../app/api/poker/presence/route';
import { GET as pokerStatus } from '../../app/api/poker/status/route';
import { GET as avatar } from '../../app/api/players/[playerId]/avatar/route';
import { GET as cosmetics } from '../../app/api/players/[playerId]/cosmetics/route';
import { GET as getCharacter, POST as setCharacter } from '../../app/api/profile/character/route';

const post = () => new Request('http://localhost/api', { method: 'POST', headers: { authorization: 'Bearer a-token' }, body: '{}' });
const get = () => new Request('http://localhost/api', { headers: { authorization: 'Bearer a-token' } });
const params = { params: { playerId: '7' } };

const ROUTES: [string, () => Promise<Response>][] = [
  ['POST /api/poker/action', () => pokerAction(post())],
  ['POST /api/poker/hole-cards', () => holeCards(post())],
  ['POST /api/poker/notices', () => notices(post())],
  ['POST /api/poker/presence', () => presence(post())],
  ['GET /api/poker/status', () => pokerStatus()],
  ['GET /api/players/[playerId]/avatar', () => avatar(get(), params)],
  ['GET /api/players/[playerId]/cosmetics', () => cosmetics(get(), params)],
  ['GET /api/profile/character', () => getCharacter(get())],
  ['POST /api/profile/character', () => setCharacter(post())],
];

/** Anything in a reply that names how the server is set up. */
const SETTING_NAMES = /POKER_SERVER_SECRET|SUPABASE|Supabase|credential|configured|env/i;

let logged: ReturnType<typeof vi.spyOn>;
const savedSecret = process.env.POKER_SERVER_SECRET;

beforeEach(() => {
  logged = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  logged.mockRestore();
  if (savedSecret === undefined) delete process.env.POKER_SERVER_SECRET;
  else process.env.POKER_SERVER_SECRET = savedSecret;
});

describe("JN's routes when a server setting is missing", () => {
  it('never name the missing setting in the reply, and log it on the server instead', async () => {
    delete process.env.POKER_SERVER_SECRET;
    for (const [name, call] of ROUTES) {
      logged.mockClear();
      const response = await call();
      const body = await response.json();
      expect(response.status, name).toBeGreaterThanOrEqual(500);
      expect(body.error, name).toBe(SERVER_UNAVAILABLE);
      expect(JSON.stringify(body), name).not.toMatch(SETTING_NAMES);
      expect(String(logged.mock.calls[0]?.[0]), name).toMatch(/POKER_SERVER_SECRET|Supabase credentials/);
    }
  });

  it('log the database credentials, not the secret, when only the database is missing', async () => {
    process.env.POKER_SERVER_SECRET = 'a-test-secret';
    const response = await pokerAction(post());
    expect(await response.json()).toEqual({ error: SERVER_UNAVAILABLE });
    expect(String(logged.mock.calls[0][0])).toBe('poker action: Supabase credentials is not configured');
  });

  it('keep the uptime check readable: the status route still says the server is down', async () => {
    const response = await pokerStatus();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ up: false, error: SERVER_UNAVAILABLE });
  });
});
