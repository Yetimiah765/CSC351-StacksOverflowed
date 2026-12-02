'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useModalDialog } from './useModalDialog';
import { BALANCE_CHANGED_EVENT, notifyBalanceChanged } from '../lib/balanceEvents';
import { buyAgainBlocker, COSMETIC_CATEGORIES, type Cosmetic } from '../lib/cosmetics';
import BlindBoxReveal, { type BoxResult } from './cosmetics/BlindBoxReveal';
import CosmeticArt from './cosmetics/CosmeticArt';
import { getPlayerToken } from '../lib/playerToken';

interface ShopBox {
  boxId: number;
  name: string;
  description: string;
  price: number;
  duplicateRefund: number;
  limited: boolean;
  availableUntil: string | null;
  // SRS-123.9: each regular item's chance and each holographic item's.
  chances: { regular: string | null; holographic: string | null };
  rewards: (Cosmetic & { owned: boolean })[];
}

const KIND: Record<Cosmetic['category'], string> = { Card: 'Card back', Chip: 'Chip', 'Profile Outline': 'Outline' };

type ShopReward = ShopBox['rewards'][number];

// The reward grid's rows: one column per category (card backs, chips,
// outlines), the regular items from the top and the holographic ones at the
// bottom of their column. null is an empty cell, e.g. where a holiday box has
// fewer chips and outlines than card backs.
function rewardRows(rewards: ShopReward[]): (ShopReward | null)[][] {
  const stack = (holographic: boolean) => {
    const columns = COSMETIC_CATEGORIES.map(({ category }) =>
      rewards.filter((reward) => reward.category === category && reward.isHolographic === holographic)
    );
    const height = Math.max(0, ...columns.map((column) => column.length));
    return Array.from({ length: height }, (_, row) => columns.map((column) => column[row] ?? null));
  };
  return [...stack(false), ...stack(true)];
}

const LOAD_FAILED = 'Could not load the blind boxes. Please refresh the page.';
const BUY_FAILED = 'Could not buy the box. You were not charged. Please try again.';

// A limited-time box's last full day, in the Eastern Time the windows use.
// available_until is the midnight it closes, so the last day is the one before.
function lastDay(availableUntil: string) {
  return new Date(Date.parse(availableUntil) - 1).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'America/New_York',
  });
}

// The blind boxes on the Cosmetic Shop page (UR-122 - UR-127): each box on
// sale with its description, price, odds and possible rewards (SRS-122.1,
// SRS-122.2, SRS-123.2), a confirmation before any coins are taken
// (SRS-124.1 - SRS-124.3), then the reveal, whose Buy again buys the same
// box straight away, without asking again (SRS-127.7). Guests can browse but
// must log in to buy.
export default function BlindBoxShop() {
  const [token, setToken] = useState<string | null>(null);
  const [boxes, setBoxes] = useState<ShopBox[] | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [balance, setBalance] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState<ShopBox | null>(null);
  const [buying, setBuying] = useState(false);
  const [buyError, setBuyError] = useState('');
  // `id` counts purchases, so a Buy again result remounts the reveal and its
  // reel spins from the start.
  const [reveal, setReveal] = useState<{ id: number; box: ShopBox; result: BoxResult } | null>(null);
  const purchases = useRef(0);
  // Set at once, unlike `buying`, so a double click can't buy twice.
  const buyingRef = useRef(false);

  const load = useCallback(async (playerToken: string | null) => {
    const headers: HeadersInit = playerToken ? { Authorization: `Bearer ${playerToken}` } : {};
    const res = await fetch('/api/shop/boxes', { headers });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || LOAD_FAILED);
      return;
    }
    setBoxes(data.boxes);
    setSignedIn(data.signedIn);
    if (data.signedIn) {
      const balanceRes = await fetch('/api/profile/balance', { headers });
      if (balanceRes.ok) setBalance((await balanceRes.json()).balance);
    }
  }, []);

  useEffect(() => {
    const stored = getPlayerToken();
    setToken(stored);
    load(stored).catch(() => setError(LOAD_FAILED));
  }, [load]);

  // The Daily Login Box on the same page credits coins without a reload, so
  // re-read the balance whenever it changes; otherwise a box the player can
  // now afford would stay disabled (SRS-124.5) until the page is refreshed.
  useEffect(() => {
    if (!token) return;
    const refresh = () => {
      fetch('/api/profile/balance', { headers: { Authorization: `Bearer ${token}` } })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data) setBalance(data.balance);
        })
        .catch(() => {});
    };
    window.addEventListener(BALANCE_CHANGED_EVENT, refresh);
    return () => window.removeEventListener(BALANCE_CHANGED_EVENT, refresh);
  }, [token]);

  // Escape closes the confirmation without buying (SRS-124.2, SRS-124.3).
  useEffect(() => {
    if (!confirming) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !buying) setConfirming(null);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [confirming, buying]);

  // Buys one box: from its confirmation (SRS-124.1), or straight from the
  // reveal's Buy again, whose box the player already confirmed (SRS-127.7).
  async function purchase(box: ShopBox) {
    if (!token || buyingRef.current) return;
    buyingRef.current = true;
    setBuying(true);
    setBuyError('');
    try {
      const res = await fetch('/api/shop/buy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ boxId: box.boxId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBuyError(data.error || BUY_FAILED);
        // The box closed or the balance changed elsewhere: show the shop as it is now.
        if (res.status === 409 || res.status === 400) load(token).catch(() => {});
        return;
      }
      setConfirming(null);
      setBalance(data.balance);
      purchases.current += 1;
      setReveal({ id: purchases.current, box, result: { cosmetic: data.cosmetic, wasDuplicate: data.wasDuplicate, refund: data.refund } });
      // The new cosmetic now shows as owned in every box that has it.
      setBoxes((previous) =>
        previous?.map((b) => ({
          ...b,
          rewards: b.rewards.map((r) => (r.cosmeticId === data.cosmetic.cosmeticId ? { ...r, owned: true } : r)),
        })) ?? previous
      );
      // The reveal's backdrop covers the nav bar, so the nav's balance can
      // refresh now (SRS-NFR-104): the new balance, refund included, is
      // ready behind the pop-up without giving the result away.
      notifyBalanceChanged();
    } catch {
      setBuyError(BUY_FAILED);
    } finally {
      buyingRef.current = false;
      setBuying(false);
    }
  }

  function handleBuy() {
    if (confirming) purchase(confirming);
  }

  if (error) {
    return <p className="rounded-xl border border-red-800 bg-red-900/30 p-3 text-sm text-red-300">{error}</p>;
  }
  if (!boxes) return <p className="text-sm text-slate-400">Loading blind boxes…</p>;

  return (
    <section aria-labelledby="blind-boxes-title" className="space-y-4">
      <div>
        <h2 id="blind-boxes-title" className="text-xl font-semibold">Blind boxes</h2>
        <p className="mt-1 text-sm text-slate-400">
          Each box gives you one cosmetic at random. Every regular item in a box is equally likely, and each box also
          has a rare holographic card, chip and outline. If you already own the one you get, half the price comes back as coins.
        </p>
      </div>

      {boxes.length === 0 ? <p className="text-sm text-slate-400">No blind boxes are on sale right now.</p> : null}

      {boxes.map((box) => {
        const short = balance !== null && balance < box.price;
        return (
          <article key={box.boxId} className="rounded-3xl border border-slate-800 bg-slate-900/90 p-6 shadow-2xl shadow-black/30">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-lg font-semibold">{box.name}</h3>
                  {box.limited && box.availableUntil ? (
                    <span className="rounded-full bg-amber-400 px-2.5 py-0.5 text-xs font-semibold text-slate-950">
                      Limited time · last day {lastDay(box.availableUntil)}
                    </span>
                  ) : null}
                </div>
                <p className="mt-1 text-sm text-slate-400">{box.description}</p>
              </div>
              <p className="shrink-0 text-2xl font-bold text-amber-300">
                {box.price.toLocaleString('en-US')} <span className="text-sm font-medium text-slate-400">coins</span>
              </p>
            </div>

            <p className="mt-2 text-xs text-slate-400">
              {box.rewards.filter((reward) => !reward.isHolographic).length} items · {box.chances.regular} each
              {box.chances.holographic ? (
                <>
                  {' · '}
                  <span className="bg-gradient-to-r from-pink-300 via-amber-200 to-cyan-300 bg-clip-text font-semibold text-transparent">
                    holographic
                  </span>{' '}
                  {box.chances.holographic} each
                </>
              ) : null}{' '}
              · a duplicate refunds {box.duplicateRefund.toLocaleString('en-US')} coins
            </p>

            {/* Card backs, chips and outlines each in their own column, holographic ones in the last row. */}
            <ul className="mt-4 grid grid-cols-3 gap-3">
              {rewardRows(box.rewards)
                .flat()
                .map((reward, cell) =>
                  reward ? (
                    <li key={reward.cosmeticId} className="min-w-0">
                      <div
                        className={`relative flex h-28 items-center justify-center rounded-xl border bg-slate-950 p-2 sm:h-32 ${
                          reward.isHolographic ? 'border-fuchsia-300/70 shadow-[0_0_14px_rgba(244,114,182,0.35)]' : 'border-slate-800'
                        }`}
                      >
                        <CosmeticArt artKey={reward.artKey} category={reward.category} />
                        {reward.owned ? (
                          <span className="absolute right-1.5 top-1.5 rounded-full bg-emerald-400 px-1.5 text-[10px] font-bold text-slate-950">
                            Owned
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-1 truncate text-xs font-semibold text-slate-200" title={reward.name}>
                        {reward.name}
                      </p>
                      {/* SRS-123.9: each item's chance. */}
                      <p className="text-[11px] text-slate-400">
                        {reward.isHolographic ? (
                          <span className="bg-gradient-to-r from-pink-300 via-amber-200 to-cyan-300 bg-clip-text font-semibold text-transparent">Holographic</span>
      
                  ) : (
                            KIND[reward.category]
                          )}{' '}
                          · {(reward.isHolographic ? box.chances.holographic : box.chances.regular) ?? ''}
                        </p>
                      </li>
                  ) : (
                    <li key={`empty-${cell}`} aria-hidden="true" />
                  )
                )}
            </ul>

            <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
              {signedIn ? (
                <>
                  {short ? (
                    <span className="text-sm text-slate-400">
                      You need {(box.price - (balance ?? 0)).toLocaleString('en-US')} more coins.
                    </span>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      setBuyError('');
                      setConfirming(box);
                    }}
                    disabled={short}
                    className="rounded-xl bg-emerald-400 px-5 py-2 font-semibold text-slate-950 transition hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Buy for {box.price.toLocaleString('en-US')} coins
                  </button>
                </>
              ) : (
                <Link href="/login" className="rounded-xl border border-slate-700 px-5 py-2 text-sm font-semibold transition hover:border-emerald-400">
                  Log in to buy
                </Link>
              )}
            </div>
          </article>
        );
      })}

      {confirming ? (
        <ConfirmPurchase
          box={confirming}
          balance={balance}
          buying={buying}
          error={buyError}
          onBuy={handleBuy}
          onCancel={() => setConfirming(null)}
        />
      ) : null}

      {reveal ? (
        <BlindBoxReveal
          key={reveal.id}
          boxName={reveal.box.name}
          rewards={reveal.box.rewards}
          result={reveal.result}
          onClose={() => setReveal(null)}
          // SRS-127.7: buys the same box again at once, with no second
          // confirmation, and opens the next reveal.
          buyAgain={{
            label: buying ? 'Buying…' : `Buy again · ${reveal.box.price.toLocaleString('en-US')}`,
            description: `Buy the ${reveal.box.name} again for ${reveal.box.price.toLocaleString('en-US')} coins`,
            blocker: buyAgainBlocker(reveal.box, Boolean(boxes?.some((box) => box.boxId === reveal.box.boxId)), balance),
            busy: buying,
            error: buyError,
            onClick: () => purchase(boxes?.find((candidate) => candidate.boxId === reveal.box.boxId) ?? reveal.box),
          }}
        />
      ) : null}
    </section>
  );
}

// SRS-124.1: the confirmation before a box is bought. Nothing is bought until
// the player presses Buy; Cancel and Escape (handled by the shop) close it.
// SRS-NFR-109, from the VoiceOver pass: it isn't aria-modal (VoiceOver
// skipped what changed inside such pop-ups); the page behind is inert
// instead, and the focus goes back to the box's Buy button when it closes.
// It opens on Cancel, so Enter alone buys nothing, and a screen reader reads
// the title and the price (aria-describedby). A failed purchase puts the
// focus on why; Buy is only marked busy while it works, so it keeps the focus.
function ConfirmPurchase({
  box,
  balance,
  buying,
  error,
  onBuy,
  onCancel,
}: {
  box: ShopBox;
  balance: number | null;
  buying: boolean;
  error: string;
  onBuy: () => void;
  onCancel: () => void;
}) {
  const dialog = useRef<HTMLDivElement>(null);
  useModalDialog(dialog);
  const cancelButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancelButton.current?.focus();
  }, []);
  const errorBox = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error && !buying) errorBox.current?.focus();
  }, [error, buying]);

  return (
    <div
      ref={dialog}
      role="dialog"
      aria-labelledby="confirm-box-title"
      aria-describedby="confirm-box-text"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 px-6 backdrop-blur-sm"
    >
      <div className="w-full max-w-md rounded-3xl border border-emerald-400/40 bg-slate-900 p-6 shadow-2xl shadow-black/50">
        <h2 id="confirm-box-title" className="text-xl font-semibold">
          Buy the {box.name}?
        </h2>
        <div id="confirm-box-text">
          <p className="mt-3 text-sm text-slate-300">
            {box.price.toLocaleString('en-US')} coins will come out of your balance
            {balance !== null ? ` (you have ${balance.toLocaleString('en-US')})` : ''}. You get one of its {box.rewards.length} items at
            random.
          </p>
          <p className="mt-2 text-sm text-slate-400">
            If it&apos;s one you already own, {box.duplicateRefund.toLocaleString('en-US')} coins come back.
          </p>
        </div>
        {error ? (
          <p ref={errorBox} tabIndex={-1} className="mt-4 rounded-xl border border-red-800 bg-red-950/60 p-3 text-sm text-red-200">
            {error}
          </p>
        ) : null}
        <div className="mt-6 flex justify-end gap-3">
          <button
            ref={cancelButton}
            type="button"
            onClick={onCancel}
            disabled={buying}
            className="rounded-xl border border-slate-700 bg-slate-800 px-5 py-2 text-sm transition hover:border-slate-500 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              if (!buying) onBuy();
            }}
            aria-disabled={buying || undefined}
            className="rounded-xl bg-emerald-400 px-5 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-300 aria-disabled:cursor-wait aria-disabled:opacity-50"
          >
            {buying ? 'Buying…' : `Buy for ${box.price.toLocaleString('en-US')} coins`}
          </button>
        </div>
      </div>
    </div>
  );
}
