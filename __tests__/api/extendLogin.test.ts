import { beforeEach, describe, expect, it, vi } from 'vitest';

// SRS-105.8: POST /api/auth/extend, the warning's "Stay logged in". See
// __tests__/api/auth.test.ts for the builder shape: chain methods return the
// same object, and .maybeSingle() resolves with `result`.
function makeTableMock() {
  const builder = {
    update: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    gt: vi.fn(() => builder),
    select: vi.fn(() => builder),
    maybeSingle: vi.fn(() => Promise.resolve(builder.result)),
    result: { data: null as unknown, error: null as unknown },
  };
  return builder;
}

const sessions = makeTableMock();

vi.mock('../../lib/supabase', () => ({
  getSupabaseClient: vi.fn(() => ({ from: vi.fn(() => sessions) })),
}));

import { hashSessionToken } from '../../lib/auth';
import { SESSION_MS, sessionExpired } from '../../lib/session';
import { POST } from '../../app/api/auth/extend/route';

function req(token: string | null = 'session-token') {
  return new Request('http://localhost/api/auth/extend', {
    method: 'POST',
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

describe('Stay logged in: POST /api/auth/extend (SRS-105.8)', () => {
  beforeEach(() => {
    for (const fn of [sessions.update, sessions.eq, sessions.gt, sessions.select, sessions.maybeSingle]) fn.mockClear();
    sessions.result = { data: { player_id: 7 }, error: null };
  });

  it('starts a new 3-hour login for a live session and says when it now ends', async () => {
    const before = Date.now();
    const res = await POST(req());
    const after = Date.now();

    expect(res.status).toBe(200);
    const { expiresAt } = await res.json();
    expect(Date.parse(expiresAt)).toBeGreaterThanOrEqual(before + SESSION_MS);
    expect(Date.parse(expiresAt)).toBeLessThanOrEqual(after + SESSION_MS);

    // The session's start (what SRS-105.7 counts from) moves to now...
    const [{ created_at: startedAt }] = sessions.update.mock.calls[0] as unknown as [{ created_at: string }];
    expect(Date.parse(startedAt)).toBeGreaterThanOrEqual(before);
    expect(Date.parse(expiresAt) - Date.parse(startedAt)).toBe(SESSION_MS);
    expect(sessionExpired(startedAt, after)).toBe(false);
    // ...for this token's session only, and only while it hasn't ended.
    expect(sessions.eq).toHaveBeenCalledWith('token_hash', hashSessionToken('session-token'));
    const [column, since] = sessions.gt.mock.calls[0] as unknown as [string, string];
    expect(column).toBe('created_at');
    expect(Date.parse(startedAt) - Date.parse(since)).toBe(SESSION_MS);
  });

  it('refuses a login that has ended or been replaced, so the player logs in again', async () => {
    sessions.result = { data: null, error: null };
    const res = await POST(req());
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe('Your login has expired. Log in again.');
  });

  it('refuses without a token, touching nothing', async () => {
    const res = await POST(req(null));
    expect(res.status).toBe(401);
    expect(sessions.update).not.toHaveBeenCalled();
  });

  it('sends a plain message, not the database error, if the update fails (SRS-NFR-111)', async () => {
    sessions.result = { data: null, error: { message: 'relation "player_sessions" does not exist', code: '42P01' } };
    const res = await POST(req());
    expect(res.status).toBe(500);
    const body = JSON.stringify(await res.json());
    expect(body).toContain('Could not keep you logged in');
    expect(body).not.toContain('player_sessions');
  });
});
