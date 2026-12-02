// SRS-103.6: finding a duplicated tab. Duplicating a tab copies its storage,
// login and all (SRS-103.4 keeps a login in its own tab), so the copy and the
// original would both be logged in to the account. Every page that's logged
// in says so on the site's broadcast channel as it loads and whenever it's
// brought back into view ('here', with its login's name and a name for the
// page). A page that hears its own login from another page has found a copy:
// it answers 'copy', so the other ends its login too, and ends its own. Pages
// that hear a different login, or none, do nothing. A reload is never taken
// for a copy: the page before it has gone by the time the new one speaks.

export const TAB_CHANNEL = 'stacks-overflowed-login';

export type TabMessage = { type: 'here'; loginId: string; pageId: string } | { type: 'copy'; loginId: string };

/** What a page should do about a message from another page. */
export function answerTabMessage(
  message: unknown,
  mine: { loginId: string | null; pageId: string }
): { endLogin: boolean; reply?: TabMessage } {
  if (!mine.loginId || !message || typeof message !== 'object') return { endLogin: false };
  const heard = message as Partial<{ type: string; loginId: string; pageId: string }>;
  if (heard.loginId !== mine.loginId) return { endLogin: false };
  if (heard.type === 'here' && heard.pageId !== mine.pageId) return { endLogin: true, reply: { type: 'copy', loginId: mine.loginId } };
  if (heard.type === 'copy') return { endLogin: true };
  return { endLogin: false };
}
