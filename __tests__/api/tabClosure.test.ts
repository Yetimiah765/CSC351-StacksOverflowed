import { readFileSync } from 'fs';
import { join } from 'path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// SRS-105.2: closing the tab a login belongs to ends that login. The tab says
// so as it closes (POST /api/auth/closing, sent by LoginHeartbeat on
// pagehide); the server ends the login CLOSE_GRACE_MS later unless the page
// comes straight back and checks in (a reload), and ends a login whose tab
// stops checking in for SILENCE_MS (a crash, the computer switched off).
function makeTableMock() {
  const builder = {
    select: vi.fn(() => builder),
    update: vi.fn((_values: Record<string, unknown>) => ({ eq: builder.updateEq })),
    updateEq: vi.fn(() => Promise.resolve(builder.updateResult)),
    eq: vi.fn(() => builder),
    maybeSingle: vi.fn(() => Promise.resolve(builder.result)),
    result: { data: null as unknown, error: null as unknown },
    updateResult: { error: null as unknown },
  };
  return builder;
}
const sessions = makeTableMock();
vi.mock('../../lib/supabase', () => ({ getSupabaseClient: vi.fn(() => ({ from: vi.fn(() => sessions) })) }));

import { hashSessionToken, sessionStatus, tabClosed } from '../../lib/auth';
import { CLOSED_NOTICE, CLOSE_GRACE_MS, LOGIN_CLOSED_KEY, SILENCE_MS } from '../../lib/session';
import { getSupabaseClient } from '../../lib/supabase';
import { POST as closing } from '../../app/api/auth/closing/route';
import { POST as heartbeat } from '../../app/api/auth/heartbeat/route';

const NOW = Date.parse('2026-12-01T20:00:00Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const read = (path: string) => readFileSync(join(__dirname, '../..', path), 'utf8');

describe('When a closed tab\'s login ends (SRS-105.2)', () => {
  it('ends it 15 seconds after the tab says it is closing, not before', () => {
    expect(CLOSE_GRACE_MS).toBe(15_000);
    const login = { created_at: ago(60_000), last_seen_at: ago(20_000) };
    expect(tabClosed({ ...login, closing_at: ago(5_000) }, NOW)).toBe(false); // a reload checks in by then
    expect(tabClosed({ ...login, closing_at: ago(CLOSE_GRACE_MS + 1) }, NOW)).toBe(true);
  });

  it('ends a login whose tab has stopped checking in for 15 minutes', () => {
    expect(SILENCE_MS).toBe(15 * 60_000);
    expect(tabClosed({ created_at: ago(60 * 60_000), last_seen_at: ago(SILENCE_MS - 1000), closing_at: null }, NOW)).toBe(false);
    expect(tabClosed({ created_at: ago(60 * 60_000), last_seen_at: ago(SILENCE_MS + 1000), closing_at: null }, NOW)).toBe(true);
    // Never checked in yet: counted from the login.
    expect(tabClosed({ created_at: ago(60_000), last_seen_at: null, closing_at: null }, NOW)).toBe(false);
    expect(tabClosed({ created_at: ago(SILENCE_MS + 1000), last_seen_at: null, closing_at: null }, NOW)).toBe(true);
  });

  it('ignores a closing or a check-in left over from the account\'s previous login', () => {
    // The login at created_at replaced the row's previous one, whose tab closed before it.
    expect(tabClosed({ created_at: ago(30_000), last_seen_at: ago(40 * 60_000), closing_at: ago(60_000) }, NOW)).toBe(false);
  });

  it('works as before until the migration has added the columns', () => {
    expect(tabClosed({ created_at: ago(2 * 60 * 60_000) }, NOW)).toBe(false);
  });

  it('refuses the login once it has, saying why', async () => {
    sessions.result = { data: { player_id: 7, created_at: new Date(Date.now() - 60_000).toISOString(), last_seen_at: null, closing_at: new Date(Date.now() - 20_000).toISOString() }, error: null };
    expect(await sessionStatus(getSupabaseClient()!, 'tab-token')).toEqual({ status: 'ended', reason: 'closed' });
  });
});

describe('The tab saying it is closing: POST /api/auth/closing (SRS-105.2)', () => {
  beforeEach(() => {
    sessions.update.mockClear();
    sessions.updateEq.mockClear();
    sessions.updateResult = { error: null };
  });
  const beacon = (body: unknown) => new Request('http://localhost/api/auth/closing', { method: 'POST', body: JSON.stringify(body) });

  it('marks that login as closing, found by the token\'s hash, from a beacon\'s body', async () => {
    const before = Date.now();
    const res = await closing(beacon({ token: 'tab-token' }));
    expect(res.status).toBe(204);
    const [values] = sessions.update.mock.calls[0];
    expect(Date.parse(values.closing_at as string)).toBeGreaterThanOrEqual(before);
    expect(Object.keys(values)).toEqual(['closing_at']);
    expect(sessions.updateEq).toHaveBeenCalledWith('token_hash', hashSessionToken('tab-token'));
  });

  it('takes the token from the Authorization header too', async () => {
    const res = await closing(new Request('http://localhost/api/auth/closing', { method: 'POST', headers: { authorization: 'Bearer header-token' } }));
    expect(res.status).toBe(204);
    expect(sessions.updateEq).toHaveBeenCalledWith('token_hash', hashSessionToken('header-token'));
  });

  it('refuses without a token, touching nothing', async () => {
    expect((await closing(beacon({}))).status).toBe(401);
    expect((await closing(new Request('http://localhost/api/auth/closing', { method: 'POST', body: 'not json' }))).status).toBe(401);
    expect(sessions.update).not.toHaveBeenCalled();
  });

  it('sends a plain message if the database fails (SRS-NFR-111)', async () => {
    sessions.updateResult = { error: { message: 'column "closing_at" does not exist' } };
    const res = await closing(beacon({ token: 'tab-token' }));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain('closing_at');
  });
});

describe('Checking in keeps the login and cancels a closing (SRS-105.2)', () => {
  beforeEach(() => {
    sessions.update.mockClear();
    sessions.result = { data: { player_id: 7, created_at: new Date().toISOString() }, error: null };
    sessions.updateResult = { error: null };
  });
  const req = () => new Request('http://localhost/api/auth/heartbeat', { method: 'POST', headers: { authorization: 'Bearer tab-token' } });

  it('notes the check-in and clears a closing the tab announced just before (a reload)', async () => {
    expect((await heartbeat(req())).status).toBe(200);
    const [values] = sessions.update.mock.calls[0];
    expect(values.closing_at).toBeNull();
    expect(Math.abs(Date.parse(values.last_seen_at as string) - Date.now())).toBeLessThan(5_000);
  });

  it('still says the login is live if the check-in can\'t be noted (before the migration)', async () => {
    sessions.updateResult = { error: { message: 'column "last_seen_at" does not exist' } };
    expect((await heartbeat(req())).status).toBe(200);
  });
});

describe('The tab, the database and the login form (SRS-105.2)', () => {
  it('tells the server as it closes, but not when it goes into the back/forward cache', () => {
    const tab = read('components/LoginHeartbeat.tsx');
    expect(tab).toMatch(/const onPageHide = \(event: PageTransitionEvent\) => \{\s*if \(event\.persisted\) return;/);
    expect(tab).toContain("navigator.sendBeacon('/api/auth/closing', new Blob([JSON.stringify({ token })], { type: 'application/json' }))");
    expect(tab).toContain("window.addEventListener('pagehide', onPageHide);");
    expect(tab).toContain("reason === 'closed' ? LOGIN_CLOSED_KEY");
  });

  it('says why on the login form', () => {
    expect(read('components/auth/LoginScreen.tsx')).toMatch(/sessionStorage\.removeItem\(LOGIN_CLOSED_KEY\);\s*setNotice\(CLOSED_NOTICE\);/);
    expect(CLOSED_NOTICE).toMatch(/this tab was closed/);
    expect(LOGIN_CLOSED_KEY).toBe('login-closed');
  });

  it('has the two columns in schema.sql and a re-runnable migration that adds them', () => {
    expect(read('supabase/schema.sql')).toMatch(/CREATE TABLE player_sessions \([\s\S]*?last_seen_at\s+TIMESTAMPTZ,[\s\S]*?closing_at\s+TIMESTAMPTZ\s*\);/);
    const migration = read('supabase/migrations/2026-12-01_session_tab_closure.sql');
    expect(migration).toContain('ALTER TABLE player_sessions ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;');
    expect(migration).toContain('ALTER TABLE player_sessions ADD COLUMN IF NOT EXISTS closing_at   TIMESTAMPTZ;');
    expect(migration).not.toMatch(/DROP|DELETE|UPDATE/);
  });
});
