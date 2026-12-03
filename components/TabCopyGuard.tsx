'use client';

import { useEffect } from 'react';
import { notifyBalanceChanged } from '../lib/balanceEvents';
import { forgetPlayerToken, getLoginId, getPlayerToken } from '../lib/playerToken';
import { LOGIN_DUPLICATED_KEY } from '../lib/session';
import { TAB_CHANNEL, answerTabMessage, type TabMessage } from '../lib/tabCopies';

// SRS-103.6: if a logged-in tab is duplicated, both tabs' login ends. This
// page says it's here, on loading and on being brought back into view (a tab
// the browser had frozen in the background hears nothing until then), and
// answers any other page with the same login (lib/tabCopies.ts). Ending the
// login logs it out on the server (POST /api/auth/logout), which invalidates
// the token in both tabs whichever gets there first, and forgets it here;
// then the tab goes to the login page, which says why (SRS-103.7). The
// logout is sent with keepalive, so leaving the page doesn't cut it off.
// A page that has ended its login keeps answering for it, so a copy that
// speaks again (or whose first word crossed the answer) is still told.
// Rendered once, by app/layout.tsx. Browsers without BroadcastChannel do
// nothing (Safari has it from 15.4).

// This page's name, for as long as it's loaded (React may run the effect
// below twice in development; it's still one page).
let pageId: string | null = null;

export default function TabCopyGuard() {
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    pageId ??= typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
    const thisPage = pageId;
    const channel = new BroadcastChannel(TAB_CHANNEL);
    let endedLoginId: string | null = null;

    const endLogin = (loginId: string) => {
      if (endedLoginId) return;
      endedLoginId = loginId;
      const token = getPlayerToken();
      forgetPlayerToken();
      if (token) {
        fetch('/api/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, keepalive: true }).catch(() => {
          // Not reached: the other tab logs it out too.
        });
      }
      notifyBalanceChanged();
      // SRS-103.7: both tabs then go to the login page, which says why.
      try {
        sessionStorage.setItem(LOGIN_DUPLICATED_KEY, '1');
      } catch {
        // The login form just won't say why.
      }
      window.location.assign('/login');
    };

    channel.onmessage = (event: MessageEvent) => {
      const loginId = getLoginId() ?? endedLoginId;
      const answer = answerTabMessage(event.data, { loginId, pageId: thisPage });
      if (answer.reply) channel.postMessage(answer.reply);
      if (answer.endLogin && loginId) endLogin(loginId);
    };

    const sayHere = () => {
      const loginId = getLoginId();
      if (loginId && !endedLoginId) channel.postMessage({ type: 'here', loginId, pageId: thisPage } satisfies TabMessage);
    };
    sayHere();
    const onVisible = () => {
      if (document.visibilityState === 'visible') sayHere();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      channel.close();
    };
  }, []);

  return null;
}
