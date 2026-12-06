'use client';

import dynamic from 'next/dynamic';
import { Oswald } from 'next/font/google';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { APPEARANCE_CHANGED_EVENT, BALANCE_CHANGED_EVENT } from '../lib/balanceEvents';
import { askHomeToCheckIn } from '../lib/checkIn';
import { OUTLINE_ACCENTS } from '../lib/cosmetics';
import DefaultAvatar from './profile/DefaultAvatar';
import { forgetRefusedLogin, getPlayerToken } from '../lib/playerToken';

// The outline artwork is a large module, so it loads only for logged-in
// players, after the page is up, instead of in every page's first load.
const CosmeticArt = dynamic(() => import('./cosmetics/CosmeticArt'), { ssr: false });

// The same display face as the casino floor's signs.
const display = Oswald({ weight: ['700'], subsets: ['latin'], display: 'swap' });

// Rendered on every page by app/layout.tsx. It is h-16 (4rem) tall, which
// is why pages use `min-h-page` (see tailwind.config.js) instead of
// `min-h-screen`. The website's name sits at the left and links home
// (SRS-107.5); games have their own back buttons, and the shop is a stop on
// the casino floor.
export default function NavBar() {
  const pathname = usePathname();
  const [signedIn, setSignedIn] = useState(false);
  const [balance, setBalance] = useState<number | null>(null);
  const [balanceVersion, setBalanceVersion] = useState(0);
  // SRS-120.7 / SRS-120.8: the player's photo, inside their equipped outline.
  const [playerId, setPlayerId] = useState<number | null>(null);
  const [outlineArtKey, setOutlineArtKey] = useState<string | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [appearanceVersion, setAppearanceVersion] = useState(0);

  // Pages that change the balance in place call notifyBalanceChanged();
  // the profile page calls notifyAppearanceChanged() after a new photo or
  // outline.
  useEffect(() => {
    const handleBalance = () => setBalanceVersion((version) => version + 1);
    const handleAppearance = () => setAppearanceVersion((version) => version + 1);
    window.addEventListener(BALANCE_CHANGED_EVENT, handleBalance);
    window.addEventListener(APPEARANCE_CHANGED_EVENT, handleAppearance);
    return () => {
      window.removeEventListener(BALANCE_CHANGED_EVENT, handleBalance);
      window.removeEventListener(APPEARANCE_CHANGED_EVENT, handleAppearance);
    };
  }, []);

  // Re-read the session on every navigation, so logging in (which lands on
  // /profile) and logging out (which lands on /) both update the bar, and
  // whenever a page reports a balance change.
  useEffect(() => {
    const token = getPlayerToken();
    if (!token) {
      setSignedIn(false);
      setBalance(0); // SRS-109.4: guests see a balance of 0 coins.
      setPlayerId(null);
      setOutlineArtKey(null);
      return;
    }

    setSignedIn(true);
    let cancelled = false;

    async function loadBalance(playerToken: string) {
      const res = await fetch('/api/profile/balance', {
        headers: { Authorization: `Bearer ${playerToken}` },
      });
      if (cancelled) return;

      // The session ended elsewhere (a newer login, SRS-103.5), so this
      // browser is no longer logged in.
      if (res.status === 401) {
        forgetRefusedLogin();
        setSignedIn(false);
        setBalance(0);
        setPlayerId(null);
        setOutlineArtKey(null);
        return;
      }

      if (!res.ok) return;
      const data = await res.json();
      if (cancelled) return;
      setBalance(data.balance);
      setPlayerId(data.playerId ?? null);
      setOutlineArtKey(data.outlineArtKey ?? null);
    }

    loadBalance(token).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [pathname, balanceVersion, appearanceVersion]);

  // The small (96px) avatar, fetched only when the player or their photo
  // changes, not on every navigation.
  useEffect(() => {
    if (playerId === null) {
      setAvatarUrl(null);
      return;
    }
    const token = getPlayerToken();
    if (!token) return;
    let cancelled = false;
    fetch(`/api/players/${playerId}/avatar`, { headers: { Authorization: `Bearer ${token}` } })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data) setAvatarUrl(data.avatarUrl ?? null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [playerId, appearanceVersion]);

  // SRS-111.3: guests are sent to sign up (which links to log in) — on the
  // home page, at a check-in tablet on its front desk, which the home page
  // takes over the link for when it's showing the 3D lobby (SRS-103.16).
  const profileHref = signedIn ? '/profile' : '/register';
  const balanceText = balance === null ? '—' : balance.toLocaleString();
  const accent = signedIn && outlineArtKey ? OUTLINE_ACCENTS[outlineArtKey] : undefined;

  return (
    <header className="sticky top-0 z-40 h-16 border-b border-slate-800 bg-slate-950/90 backdrop-blur">
      {/* Full width: the website's name at the left edge, the balance and
          profile at the right, at any window size. */}
      <nav className="flex h-full items-center justify-between gap-3 px-4 sm:px-6">
        <Link
          href="/"
          aria-current={pathname === '/' ? 'page' : undefined}
          className={`${display.className} truncate text-lg font-bold uppercase tracking-[0.12em] text-amber-300 drop-shadow-[0_2px_8px_rgba(251,191,36,0.35)] transition hover:text-amber-200 sm:text-2xl`}
        >
          Stacks Overflowed
        </Link>

        <div className="flex items-center gap-3">
          {/* SRS-120.8: bordered in the equipped outline's colors, as a
              1.5px gradient frame around the pill. */}
          <span
            className="h-12 rounded-full p-[1.5px]"
            style={
              accent
                ? {
                    background: `linear-gradient(90deg, ${accent.colors.join(', ')})`,
                    boxShadow: accent.glow ? `0 0 10px ${accent.glow}55` : undefined,
                  }
                : { background: '#1e293b' }
            }
          >
            <span
              title={`Balance: ${balanceText} coins`}
              className="flex h-full items-center gap-2 rounded-full bg-slate-900 px-4 text-base font-medium text-slate-100"
            >
              <span aria-hidden="true" className="h-4 w-4 rounded-full bg-amber-400 ring-2 ring-amber-300/30" />
              {balanceText}
              <span className="sr-only">coins</span>
            </span>
          </span>
          {signedIn ? (
            <ProfileBadge active={pathname === profileHref} avatarUrl={avatarUrl} outlineArtKey={outlineArtKey} />
          ) : (
            <NavIcon
              href={profileHref}
              label="Log in or sign up"
              active={pathname === profileHref}
              onClick={(event) => {
                if (askHomeToCheckIn('signup')) event.preventDefault();
              }}
            >
              <circle cx="12" cy="8.5" r="3.5" />
              <path d="M5 20c1.2-3.6 4-5.5 7-5.5s5.8 1.9 7 5.5" />
            </NavIcon>
          )}
        </div>
      </nav>
    </header>
  );
}

// SRS-120.7: the logged-in player's photo (or the blank icon) inside their
// equipped profile outline. The outline's drawing is 1.5x the photo, so a
// 40px photo takes a 60px badge, which fits the 64px bar; the ring itself
// reaches about 48px across, the height of the other icons and the balance.
function ProfileBadge({ active, avatarUrl, outlineArtKey }: { active: boolean; avatarUrl: string | null; outlineArtKey: string | null }) {
  return (
    <Link
      href="/profile"
      aria-label="Your profile"
      title="Your profile"
      aria-current={active ? 'page' : undefined}
      className="group relative flex h-[60px] w-[60px] items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400"
    >
      <span
        className={`h-10 w-10 overflow-hidden rounded-full bg-slate-800 transition group-hover:brightness-125 ${
          outlineArtKey ? '' : `border ${active ? 'border-emerald-400' : 'border-slate-700'}`
        }`}
      >
        {avatarUrl ? <img src={avatarUrl} alt="" className="h-full w-full object-cover" /> : <DefaultAvatar />}
      </span>
      {outlineArtKey ? (
        <span aria-hidden="true" className="pointer-events-none absolute inset-0">
          <CosmeticArt artKey={outlineArtKey} avatar={false} className="h-full w-full" />
        </span>
      ) : null}
    </Link>
  );
}

function NavIcon({
  href,
  label,
  active,
  onClick,
  children,
}: {
  href: string;
  label: string;
  active: boolean;
  onClick?: (event: React.MouseEvent<HTMLAnchorElement>) => void;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      onClick={onClick}
      aria-label={label}
      title={label}
      aria-current={active ? 'page' : undefined}
      className={`flex h-12 w-12 items-center justify-center rounded-full border bg-slate-900 transition hover:border-emerald-400 hover:text-emerald-200 ${
        active ? 'border-emerald-400 text-emerald-200' : 'border-slate-800 text-slate-200'
      }`}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="h-6 w-6"
      >
        {children}
      </svg>
    </Link>
  );
}
