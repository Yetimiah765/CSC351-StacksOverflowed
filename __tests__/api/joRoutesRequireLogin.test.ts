import { beforeEach, describe, expect, it, vi } from 'vitest';

// Every route JO wrote that reads or changes a player's own data answers
// 401 unless the request carries a live session token, and reads or
// changes nothing before it has checked it. The player is always the one
// the token belongs to (requirePlayerId() in lib/auth.ts); no route takes a
// player id from the browser. Here no session matches any token, so the
// only table a route may look at is player_sessions, to find that out.

const touched: string[] = [];
const rpcCalls: string[] = [];

/** A query builder that finds nothing, whatever is chained onto it. */
function emptyQuery(): unknown {
  const nothing = { data: null, error: null };
  const builder: unknown = new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === 'then') return (resolve: (value: unknown) => void) => resolve(nothing);
        if (prop === 'maybeSingle' || prop === 'single') return () => Promise.resolve(nothing);
        return () => builder;
      },
    },
  );
  return builder;
}

vi.mock('../../lib/supabase', () => ({
  getSupabaseClient: vi.fn(() => ({
    from: vi.fn((table: string) => {
      touched.push(table);
      return emptyQuery();
    }),
    rpc: vi.fn((name: string) => {
      rpcCalls.push(name);
      return Promise.resolve({ data: null, error: null });
    }),
  })),
}));

import * as profile from '../../app/api/profile/route';
import * as avatar from '../../app/api/profile/avatar/route';
import * as balance from '../../app/api/profile/balance/route';
import * as password from '../../app/api/profile/password/route';
import * as stats from '../../app/api/profile/stats/route';
import * as cosmetics from '../../app/api/cosmetics/route';
import * as equip from '../../app/api/cosmetics/equip/route';
import * as buy from '../../app/api/shop/buy/route';
import * as dailyLoginBox from '../../app/api/daily-login-box/route';
import * as wishingFountain from '../../app/api/wishing-fountain/route';
import * as extend from '../../app/api/auth/extend/route';
import * as heartbeat from '../../app/api/auth/heartbeat/route';
import * as logout from '../../app/api/auth/logout/route';
import * as closing from '../../app/api/auth/closing/route';

type Handler = (request: Request) => Promise<Response>;

/** Routes that act for the logged-in player: method, path, handler. */
const PLAYER_ROUTES: [string, string, Handler][] = [
  ['GET', '/api/profile', profile.GET],
  ['PATCH', '/api/profile', profile.PATCH],
  ['DELETE', '/api/profile', profile.DELETE],
  ['POST', '/api/profile/avatar', avatar.POST],
  ['DELETE', '/api/profile/avatar', avatar.DELETE],
  ['GET', '/api/profile/balance', balance.GET],
  ['POST', '/api/profile/password', password.POST],
  ['GET', '/api/profile/stats', stats.GET],
  ['GET', '/api/cosmetics', cosmetics.GET],
  ['POST', '/api/cosmetics/equip', equip.POST],
  ['POST', '/api/shop/buy', buy.POST],
  ['GET', '/api/daily-login-box', dailyLoginBox.GET],
  ['POST', '/api/daily-login-box', dailyLoginBox.POST],
  ['GET', '/api/wishing-fountain', wishingFountain.GET],
  ['POST', '/api/wishing-fountain', wishingFountain.POST],
  ['POST', '/api/auth/extend', extend.POST],
  ['POST', '/api/auth/heartbeat', heartbeat.POST],
];

/** Routes that end a login: they need a token, but an unknown one has nothing to end. */
const TOKEN_ROUTES: [string, string, Handler][] = [
  ['POST', '/api/auth/logout', logout.POST],
  ['POST', '/api/auth/closing', closing.POST],
];

// A body that would make a change if the route got that far: another
// player's id included, to show it is never what decides whose data it is.
const BODY = JSON.stringify({ playerId: 2, bio: 'Changed', cosmeticId: 1, boxId: 1, password: 'Password123' });

function request(method: string, path: string, authorization?: string) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (authorization) headers.authorization = authorization;
  return new Request(`http://localhost${path}`, { method, headers, body: method === 'GET' ? undefined : BODY });
}

beforeEach(() => {
  touched.length = 0;
  rpcCalls.length = 0;
});

describe("JO's routes check the login before anything else", () => {
  const cases: [string, string | undefined][] = [
    ['no token', undefined],
    ['a header that is not a bearer token', 'Basic dXNlcjpwYXNz'],
    ['an unknown or expired token', 'Bearer not-a-live-session'],
  ];

  for (const [method, path, handler] of PLAYER_ROUTES) {
    for (const [what, authorization] of cases) {
      it(`${method} ${path} answers 401 to ${what}, and reads or changes nothing`, async () => {
        const response = await handler(request(method, path, authorization));
        expect(response.status).toBe(401);
        expect(touched.filter((table) => table !== 'player_sessions')).toEqual([]);
        expect(rpcCalls).toEqual([]);
      });
    }
  }

  for (const [method, path, handler] of TOKEN_ROUTES) {
    it(`${method} ${path} answers 401 to no token, and changes nothing`, async () => {
      const response = await handler(request(method, path));
      expect(response.status).toBe(401);
      expect(touched).toEqual([]);
      expect(rpcCalls).toEqual([]);
    });
  }

  it('sends no error details with the 401, only a plain message', async () => {
    for (const [method, path, handler] of PLAYER_ROUTES) {
      const body = await (await handler(request(method, path))).json();
      expect(Object.keys(body).filter((key) => key !== 'error' && key !== 'reason'), path).toEqual([]);
      expect(typeof body.error, path).toBe('string');
    }
  });
});
