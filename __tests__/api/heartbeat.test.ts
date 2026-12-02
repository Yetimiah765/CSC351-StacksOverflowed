import { readFileSync } from 'fs';
import { join } from 'path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// SRS-103.5: POST /api/auth/heartbeat, which the logged-in tab calls every
// HEARTBEAT_MS so it finds out when a newer login has replaced its session.
// See __tests__/api/auth.test.ts for the builder shape.
function makeTableMock() {
  const builder = {
    select: vi.fn(() => builder),
    // SRS-105.2: a live check-in is noted; awaiting the chain gives updateResult.
    update: vi.fn(() => ({ eq: vi.fn(() => Promise.resolve(builder.updateResult)) })),
    eq: vi.fn(() => builder),
    maybeSingle: vi.fn(() => Promise.resolve(builder.result)),
    result: { data: null as unknown, error: null as unknown },
    updateResult: { error: null as unknown },
  };
  return builder;
}
const sessions = makeTableMock();
vi.mock('../../lib/supabase', () => ({ getSupabaseClient: vi.fn(() => ({ from: vi.fn(() => sessions) })) }));

import { hashSessionToken } from '../../lib/auth';
import { HEARTBEAT_MS, LOGIN_REPLACED_KEY, REPLACED_NOTICE, SESSION_EXPIRED_KEY, SESSION_MS } from '../../lib/session';
import { POST } from '../../app/api/auth/heartbeat/route';

const req = (token: string | null = 'tab-token') =>
  new Request('http://localhost/api/auth/heartbeat', { method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {} });

describe('Replacement login: the earlier tab finds out (SRS-103.5)', () => {
  beforeEach(() => {
    sessions.eq.mockClear();
    sessions.result = { data: { player_id: 7, created_at: new Date().toISOString() }, error: null };
  });

  it('says a live login is still live, looked up by the token\'s hash', async () => {
    const res = await POST(req());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(sessions.eq).toHaveBeenCalledWith('token_hash', hashSessionToken('tab-token'));
  });

  it('says the login was replaced once a newer login has taken the account\'s only session', async () => {
    sessions.result = { data: null, error: null };
    const res = await POST(req());
    expect(res.status).toBe(401);
    expect((await res.json()).reason).toBe('replaced');
  });

  it('says the login expired when it has run its 3 hours (SRS-105.7)', async () => {
    sessions.result = { data: { player_id: 7, created_at: new Date(Date.now() - SESSION_MS - 1000).toISOString() }, error: null };
    const res = await POST(req());
    expect(res.status).toBe(401);
    expect((await res.json()).reason).toBe('expired');
  });

  it('never logs a tab out over a database error: a 500 with a plain message (SRS-NFR-111)', async () => {
    sessions.result = { data: null, error: { message: 'relation "player_sessions" does not exist', code: '42P01' } };
    const res = await POST(req());
    expect(res.status).toBe(500);
    const body = JSON.stringify(await res.json());
    expect(body).not.toContain('player_sessions');
    expect(body).not.toContain('reason');
  });

  it('refuses a request with no token', async () => {
    expect((await POST(req(null))).status).toBe(401);
  });

  it('is checked from the logged-in tab every 30 seconds and on coming back to it, and logs it out only on a 401', () => {
    expect(HEARTBEAT_MS).toBe(30_000);
    const tab = readFileSync(join(__dirname, '../../components/LoginHeartbeat.tsx'), 'utf8');
    expect(readFileSync(join(__dirname, '../../app/layout.tsx'), 'utf8')).toContain('<LoginHeartbeat />');
    expect(tab).toContain('window.setInterval(beat, HEARTBEAT_MS)');
    expect(tab).toMatch(/visibilityState === 'visible'\) beat\(\)/);
    expect(tab).toContain('if (res.status !== 401) return;');
    // Then: forget the login, say why, and go to the login form.
    expect(tab).toMatch(/forgetPlayerToken\(\);[\s\S]*?reason === 'expired' \? SESSION_EXPIRED_KEY : [\s\S]*?LOGIN_REPLACED_KEY[\s\S]*?window\.location\.assign\('\/login'\)/);
  });

  it('tells the player why on the login form', () => {
    const form = readFileSync(join(__dirname, '../../components/auth/LoginScreen.tsx'), 'utf8');
    expect(form).toMatch(/sessionStorage\.getItem\(LOGIN_REPLACED_KEY\) === '1'\) \{\s*sessionStorage\.removeItem\(LOGIN_REPLACED_KEY\);\s*setNotice\(REPLACED_NOTICE\);/);
    expect(REPLACED_NOTICE).toMatch(/logged in from another tab or device, so you were logged out here/);
    expect([LOGIN_REPLACED_KEY, SESSION_EXPIRED_KEY]).toEqual(['login-replaced', 'session-expired']);
  });
});
