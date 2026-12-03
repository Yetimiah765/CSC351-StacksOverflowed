'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { Cosmetic } from '../../lib/cosmetics';
import { useModalDialog } from '../useModalDialog';
import CosmeticArt from './CosmeticArt';

export interface BoxResult {
  cosmetic: Pick<Cosmetic, 'cosmeticId' | 'name' | 'category' | 'artKey' | 'isHolographic'>;
  wasDuplicate: boolean;
  refund: number;
}

const TILE_PX = 144; // matches h-36 on the window and each tile
const SPIN_MS = 1600;
const CYCLES = 5;
// Pause between the reel stopping and the result text, as in SlotReveal.
const RESULT_DELAY_MS = 250;

// The blind-box reveal (UR-127): one reel runs through the box's rewards and
// stops on the one won. It only opens after the purchase has been saved, so
// leaving mid-spin loses nothing, and nothing replays later (SRS-127.5).
// Its backdrop covers the nav bar, so the shop refreshes the nav's balance
// as soon as the purchase is saved without a duplicate refund giving the
// result away. A holographic win gets a rainbow frame and its own line (SRS-127.6), shown
// only once the reel has stopped so it doesn't give the result away either.
// With `buyAgain`, the result also offers Buy again (SRS-127.7), which buys
// the same box straight away; it's disabled, with its reason shown, when the
// box can't be bought again right now. While it buys, Close waits too.
export default function BlindBoxReveal({
  boxName,
  rewards,
  result,
  onClose,
  buyAgain,
}: {
  boxName: string;
  rewards: Pick<Cosmetic, 'cosmeticId' | 'category' | 'artKey'>[];
  result: BoxResult;
  onClose: () => void;
  buyAgain?: { label: string; description: string; blocker: string | null; busy: boolean; error: string; onClick: () => void };
}) {
  const [instant] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
  const [stopped, setStopped] = useState(instant);
  const [done, setDone] = useState(instant);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const buyErrorRef = useRef<HTMLParagraphElement>(null);
  // SRS-NFR-109: the page behind is inert while it's open (not aria-modal,
  // inside which VoiceOver skipped the result), and the focus goes back to
  // the box's Buy button when it closes. Called first, so it sees the focus
  // before Close takes it.
  const dialog = useRef<HTMLDivElement>(null);
  useModalDialog(dialog);

  // From the start the focus is on Close, marked busy ("Opening…") while the
  // reel spins, so a screen reader user knows where they are.
  useEffect(() => {
    closeButtonRef.current?.focus();
  }, []);

  // The result takes the focus once it shows, so it's read out.
  useEffect(() => {
    if (done) resultRef.current?.focus();
  }, [done]);

  // A Buy again that failed puts the focus on why.
  useEffect(() => {
    if (buyAgain?.error && !buyAgain.busy) buyErrorRef.current?.focus();
  }, [buyAgain?.error, buyAgain?.busy]);

  // A backup in case animationend arrives late (e.g. in a background tab).
  useEffect(() => {
    if (instant) return;
    const backup = setTimeout(() => setStopped(true), SPIN_MS + 50);
    return () => clearTimeout(backup);
  }, [instant]);

  useEffect(() => {
    if (!stopped || instant) return;
    const timer = setTimeout(() => setDone(true), RESULT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [stopped, instant]);

  useEffect(() => {
    if (!done) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !buyAgain?.busy) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [done, onClose, buyAgain?.busy]);

  const strip = Array.from({ length: (CYCLES + 1) * rewards.length }, (_, i) => rewards[i % rewards.length]);
  const holographic = done && result.cosmetic.isHolographic;
  const wonIndex = Math.max(0, rewards.findIndex((reward) => reward.cosmeticId === result.cosmetic.cosmeticId));
  const stopIndex = CYCLES * rewards.length + wonIndex;

  return (
    <div
      ref={dialog}
      role="dialog"
      aria-label={`${boxName} reveal`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 px-6 backdrop-blur-md"
    >
      <div
        className={`w-full max-w-sm rounded-3xl border bg-slate-900 p-6 text-center shadow-2xl ${
          holographic ? 'border-fuchsia-300 shadow-[0_0_40px_rgba(244,114,182,0.45)]' : 'border-amber-400/60 shadow-black/50'
        }`}
      >
        <p className="text-xs uppercase tracking-[0.25em] text-amber-300">{boxName}</p>

        <div className="relative mx-auto mt-5 h-36 w-36 overflow-hidden rounded-2xl border border-slate-700 bg-slate-950">
          <div
            onAnimationEnd={() => setStopped(true)}
            style={
              instant
                ? { transform: `translateY(-${stopIndex * TILE_PX}px)` }
                : ({
                    '--reel-stop': `-${stopIndex * TILE_PX}px`,
                    animation: `reel-spin ${SPIN_MS}ms cubic-bezier(0.15, 0.7, 0.25, 1) forwards`,
                  } as React.CSSProperties)
            }
          >
            {strip.map((reward, i) => (
              <div key={i} className="flex h-36 items-center justify-center p-3">
                <CosmeticArt artKey={reward.artKey} category={reward.category} />
              </div>
            ))}
          </div>
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-slate-950/60 via-transparent to-slate-950/60" />
        </div>

        {/* Sized but empty until the reel stops, so nothing gives the result away. */}
        <div className="mt-5 flex min-h-[5.5rem] flex-col items-center justify-center">
          {done ? (
            // One label for the whole result: VoiceOver read only the first
            // line of the Daily Login Box's (SRS-NFR-109).
            <div
              ref={resultRef}
              tabIndex={-1}
              role="group"
              aria-label={[
                holographic ? 'Holographic!' : '',
                `${result.cosmetic.name}.`,
                result.wasDuplicate
                  ? `Duplicate: you already own this one. +${result.refund.toLocaleString('en-US')} coins refunded.`
                  : 'New! Added to your collection.',
              ]
                .filter(Boolean)
                .join(' ')}
              className="animate-box-reveal outline-none"
            >
              {holographic ? (
                <p className="bg-gradient-to-r from-pink-300 via-amber-200 to-cyan-300 bg-clip-text text-sm font-bold uppercase tracking-[0.3em] text-transparent">
                  Holographic!
                </p>
              ) : null}
              <p className="text-2xl font-bold text-slate-100">{result.cosmetic.name}</p>
              {result.wasDuplicate ? (
                <>
                  {/* SRS-127.3 / SRS-127.4 */}
                  <p className="mt-1 text-sm text-slate-300">Duplicate: you already own this one.</p>
                  <p className="mt-1 text-lg font-semibold text-amber-300">+{result.refund.toLocaleString('en-US')} coins refunded</p>
                </>
              ) : (
                <>
                  {/* SRS-127.2 */}
                  <p className="mt-1 text-sm font-semibold text-emerald-300">New! Added to your collection.</p>
                  <Link href="/profile" className="mt-1 inline-block text-sm text-slate-300 underline underline-offset-2 hover:text-emerald-200">
                    Equip it on your profile
                  </Link>
                </>
              )}
            </div>
          ) : null}
        </div>

        <div className={`mt-4 grid gap-2 ${done && buyAgain ? 'grid-cols-2' : ''}`}>
          {/* Only once the result shows, so it can't be pressed mid-spin. */}
          {done && buyAgain ? (
            <button
              type="button"
              onClick={() => {
                if (!buyAgain.busy) buyAgain.onClick();
              }}
              // Busy is only marked, not disabled, so the focus stays on it
              // while it buys (SRS-NFR-109).
              disabled={Boolean(buyAgain.blocker)}
              aria-disabled={buyAgain.busy || undefined}
              aria-label={buyAgain.description}
              title={buyAgain.description}
              className="rounded-xl border border-amber-400/60 bg-slate-800 px-3 py-2 text-sm font-semibold text-amber-200 transition hover:border-amber-300 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-wait aria-disabled:opacity-50"
            >
              {buyAgain.label}
            </button>
          ) : null}
          <button
            ref={closeButtonRef}
            type="button"
            onClick={() => {
              if (done && !buyAgain?.busy) onClose();
            }}
            // Marked busy, not disabled, while the reel spins or Buy again
            // works, so it can hold the focus (SRS-NFR-109).
            aria-disabled={!done || buyAgain?.busy || undefined}
            className="w-full rounded-xl bg-emerald-400 px-5 py-2 font-semibold text-slate-950 transition hover:bg-emerald-300 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
          >
            {done ? 'Close' : 'Opening…'}
          </button>
        </div>
        {done && buyAgain?.blocker ? <p className="mt-2 text-xs text-slate-400">{buyAgain.blocker}</p> : null}
        {done && buyAgain?.error ? (
          <p ref={buyErrorRef} tabIndex={-1} className="mt-2 text-xs text-red-300 outline-none">
            {buyAgain.error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
