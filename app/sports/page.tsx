'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import BackToHome from '../../components/BackToHome';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EventListing, OptionSide, SportsEvent, SportsMarket, SportsOption } from '../../lib/sports/events';
import { potentialPayout } from '../../lib/sports/payout';
import { MIN_WAGER, canWinCoins, checkWagerAmount } from '../../lib/sports/wagers';
import {
  MAX_PARLAY_LEGS,
  canParlayWinCoins,
  legCountProblem,
  parlayOdds,
  parlayPayout,
  removeLeg,
  toggleLeg,
} from '../../lib/sports/parlays';
import { notifyBalanceChanged } from '../../lib/balanceEvents';
import type { MyBet, MyBets, WagerResult } from '../../lib/sports/myBets';
import type { LegResult, MyParlay, MyParlays } from '../../lib/sports/myParlays';
import type { MyShowdownEntry, MyShowdowns } from '../../lib/sports/showdown';
import { LogoNotice, SPORT_ICONS, StatusBadge, TeamCrest, formatDateTime, startsIn } from '../../components/sports/shared';
import { BetPlacedStamp, type PlacedBet } from '../../components/sports/BetPlacedStamp';
import { HighlightReel } from '../../components/sports/HighlightReel';
import { SportsLeaderboard } from '../../components/sports/SportsLeaderboard';
import { forgetRefusedLogin, getPlayerToken } from '../../lib/playerToken';
import type { WagerSuggestion } from '../../lib/sports/suggest';

type Selection = { event: SportsEvent; market: SportsMarket; option: SportsOption };
// SRS-1005.1: the AI assistant's suggestion for one game, as the card shows it.
type SuggestionState =
  | { status: 'loading' }
  | { status: 'done'; suggestion: WagerSuggestion }
  | { status: 'error'; error: string };
// SRS-219.1 / SRS-219.5: one outcome in a parlay, keyed by its option and its
// game for the shared rules.
type ParlayPick = Selection & { optionId: number; eventId: number };

function toPick(selection: Selection): ParlayPick {
  return { ...selection, optionId: selection.option.id, eventId: selection.event.id };
}
type SlipMode = 'single' | 'parlay';
type SlipMessage = { kind: 'success' | 'error'; text: string } | null;
// GET /api/sports/wagers: regular bets plus the player's Showdown entries;
// GET /api/sports/parlays: their parlays (SRS-219.3).
type BetsData = MyBets & { showdowns: MyShowdowns; parlays: MyParlays };

// The sync job only refreshes the database a few times a day, so polling
// our own API (free) once a minute is plenty.
const REFRESH_MS = 60_000;
const QUICK_AMOUNTS = [50, 100, 250, 500];
const COLUMNS: { type: SportsMarket['type']; heading: string }[] = [
  { type: 'point_spread', heading: 'Spread' },
  { type: 'total', heading: 'Total' },
  { type: 'moneyline', heading: 'Moneyline' },
];

function formatOdds(odds: number) {
  return odds.toFixed(2);
}

function formatPoint(point: number) {
  return point > 0 ? `+${point}` : String(point);
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function dayHeading(iso: string) {
  return new Date(iso).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
}

function canBet(event: SportsEvent, market: SportsMarket) {
  return event.status === 'Upcoming' && market.isOpen;
}

// The short text shown inside an odds button; the full label goes in the slip.
function cellCaption(market: SportsMarket, option: SportsOption) {
  if (market.type === 'point_spread') {
    const point = option.side === 'home' ? market.line : market.line === null ? null : -market.line;
    return point === null ? null : formatPoint(point);
  }
  if (market.type === 'total' && market.line !== null) return `${option.side === 'over' ? 'O' : 'U'} ${market.line}`;
  return null;
}

const ROW_SIDES: Record<SportsMarket['type'], [OptionSide, OptionSide, OptionSide]> = {
  point_spread: ['away', 'home', 'draw'],
  total: ['over', 'under', 'draw'],
  moneyline: ['away', 'home', 'draw'],
};

// SRS-201.1 / SRS-202.1: filter the list by status as well as sport and
// league. Finished games stay listed (with their final score) but are hidden by
// default, so the games you can still bet on or watch come first.
type StatusFilter = 'current' | 'finished' | 'all';

function isFinished(event: SportsEvent) {
  return event.status === 'Completed' || event.status === 'Canceled' || event.status === 'Postponed';
}

// A filter as a compact dropdown (SRS-201.1). The label is for screen readers;
// each list's first option ("All sports", …) says what it filters.
function FilterSelect({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: React.ReactNode;
}) {
  return (
    <label className="relative min-w-[9rem] flex-1 sm:flex-none">
      <span className="sr-only">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full cursor-pointer appearance-none rounded-xl border border-slate-700 bg-slate-900 py-2 pl-3 pr-9 text-sm font-semibold text-slate-100 outline-none transition hover:border-slate-500 focus:border-sky-400"
      >
        {children}
      </select>
      <span aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-sky-400">
        ▼
      </span>
    </label>
  );
}

// SRS-1005.1: the AI assistant's suggestion under a game, made only when the
// player asks for that game. Adding it to the slip is the player's choice.
function SuggestionPanel({
  event,
  state,
  selectedOptionIds,
  onAsk,
  onSelect,
}: {
  event: SportsEvent;
  state: SuggestionState | undefined;
  selectedOptionIds: number[];
  onAsk: () => void;
  onSelect: (selection: Selection) => void;
}) {
  const suggestion = state?.status === 'done' ? state.suggestion : null;
  const market = suggestion ? event.markets.find((m) => m.id === suggestion.marketId) : undefined;
  const option = market?.options.find((o) => o.id === suggestion?.optionId);
  const canAdd = market && option && canBet(event, market) && !selectedOptionIds.includes(option.id);

  return (
    <div className="mt-3 border-t border-slate-800 pt-3" aria-live="polite">
      {suggestion ? (
        <div className="rounded-xl border border-emerald-400/20 bg-emerald-400/5 p-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-emerald-300/80">AI suggestion</p>
          <p className="mt-1 font-semibold text-slate-100">
            {suggestion.pick}
            <span className="ml-2 text-sm font-normal text-slate-400">
              {suggestion.marketName} · {formatOdds(suggestion.decimalOdds)}
            </span>
          </p>
          <p className="mt-1 text-sm text-slate-300">{suggestion.reason}</p>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            {market && option ? (
              <button
                type="button"
                disabled={!canAdd}
                onClick={() => onSelect({ event, market, option })}
                className="rounded-lg bg-emerald-400 px-3 py-1.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {selectedOptionIds.includes(option.id) ? 'On your bet slip' : 'Add to bet slip'}
              </button>
            ) : null}
            <span className="text-xs text-slate-500">Only a suggestion: whether to bet is up to you.</span>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onAsk}
            disabled={state?.status === 'loading'}
            className="rounded-lg border border-emerald-400/40 px-3 py-1.5 text-sm font-semibold text-emerald-200 transition hover:bg-emerald-400/10 disabled:cursor-wait disabled:opacity-60"
          >
            {state?.status === 'loading' ? 'Thinking…' : '✨ Get AI suggestion'}
          </button>
          {state?.status === 'error' ? (
            <span role="alert" className="text-sm text-red-400">
              {state.error}
            </span>
          ) : (
            <span className="text-xs text-slate-500">Free. Based on this game&apos;s current odds.</span>
          )}
        </div>
      )}
    </div>
  );
}

function EventCard({
  event,
  selectedOptionIds,
  onSelect,
  suggestion,
  onSuggest,
}: {
  event: SportsEvent;
  // The single bet's pick, or every pick in the parlay (SRS-219.1).
  selectedOptionIds: number[];
  onSelect: (selection: Selection) => void;
  suggestion: SuggestionState | undefined;
  onSuggest: (event: SportsEvent) => void;
}) {
  const hasDraw = event.markets.some((m) => m.options.some((o) => o.side === 'draw'));
  const rows = [
    { name: event.awayTeam, score: event.awayScore },
    { name: event.homeTeam, score: event.homeScore },
    ...(hasDraw ? [{ name: 'Draw', score: null }] : []),
  ];
  const showScore = event.status !== 'Upcoming' && event.homeScore !== null && event.awayScore !== null;
  // Finished games stay listed for a day so players can see the result.
  const finished = isFinished(event);

  const countdown = event.status === 'Upcoming' ? startsIn(event.startTime, Date.now()) : null;

  return (
    <article
      className={`rounded-2xl border p-3 transition sm:p-5 ${
        finished
          ? 'border-slate-800/60 bg-slate-900/40 opacity-60'
          : 'border-slate-800 bg-gradient-to-br from-slate-900 to-slate-900/60 hover:border-sky-500/40 hover:shadow-lg hover:shadow-sky-500/5'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <span className="flex items-center gap-2">
          <span className="rounded-md bg-slate-800 px-1.5 py-0.5 font-semibold text-slate-300">{event.league}</span>
          {formatTime(event.startTime)}
          {countdown ? <span className="text-sky-300">· {countdown}</span> : null}
        </span>
        <span className="flex items-center gap-2">
          {event.resultPending ? <span className="text-slate-500">Final score pending</span> : null}
          <StatusBadge status={event.status} />
        </span>
      </div>

      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[19rem] border-separate border-spacing-x-1 border-spacing-y-1.5 text-sm sm:border-spacing-x-2">
          <thead>
            <tr className="text-xs uppercase tracking-wide text-slate-500">
              <th className="text-left font-normal">Team</th>
              {COLUMNS.map((c) => (
                <th key={c.type} className="w-16 font-normal sm:w-28">
                  {c.heading}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rowIndex) => (
              <tr key={row.name}>
                <td className="pr-2">
                  <div className="flex items-center justify-between gap-3">
                    <span className="flex items-center gap-2.5">
                      {row.name === 'Draw' ? null : <TeamCrest name={row.name} className="hidden sm:flex" />}
                      <span className={`font-medium leading-tight ${row.name === 'Draw' ? 'text-slate-400' : 'text-slate-100'}`}>
                        {row.name}
                        {rowIndex === 1 ? <span className="ml-1.5 text-xs font-normal text-slate-500">home</span> : null}
                      </span>
                    </span>
                    {showScore && row.score !== null ? (
                      <span className="text-lg font-semibold tabular-nums text-slate-100">{row.score}</span>
                    ) : null}
                  </div>
                </td>
                {COLUMNS.map((column) => {
                  const market = event.markets.find((m) => m.type === column.type);
                  const option = market?.options.find((o) => o.side === ROW_SIDES[column.type][rowIndex]);
                  if (!market || !option) {
                    return (
                      <td key={column.type} className="text-center text-slate-600">
                        {row.name === 'Draw' ? '' : '–'}
                      </td>
                    );
                  }

                  const open = canBet(event, market);
                  const selected = selectedOptionIds.includes(option.id);
                  const caption = cellCaption(market, option);
                  return (
                    <td key={column.type}>
                      <button
                        type="button"
                        disabled={!open}
                        onClick={() => onSelect({ event, market, option })}
                        aria-pressed={selected}
                        aria-label={`${option.label} at ${formatOdds(option.decimalOdds)}`}
                        className={`flex min-h-[3.25rem] w-full flex-col items-center justify-center rounded-xl border px-1 py-2 transition sm:px-2 ${
                          selected
                            ? 'border-sky-300 bg-sky-400 text-slate-950 shadow-lg shadow-sky-500/20'
                            : 'border-slate-700 bg-slate-800/80 text-slate-100 hover:-translate-y-0.5 hover:border-sky-400/70 hover:bg-slate-800'
                        } disabled:cursor-not-allowed disabled:border-slate-800 disabled:bg-slate-900 disabled:text-slate-500`}
                      >
                        {caption ? (
                          <span className={`text-xs ${selected ? 'text-slate-900' : 'text-slate-400'}`}>{caption}</span>
                        ) : null}
                        <span className="font-semibold tabular-nums">{formatOdds(option.decimalOdds)}</span>
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {event.markets.some((m) => canBet(event, m)) ? (
        <SuggestionPanel
          event={event}
          state={suggestion}
          selectedOptionIds={selectedOptionIds}
          onAsk={() => onSuggest(event)}
          onSelect={onSelect}
        />
      ) : null}
    </article>
  );
}

function SlipNotice({ message }: { message: SlipMessage }) {
  if (!message) return null;
  return (
    <p
      role={message.kind === 'error' ? 'alert' : 'status'}
      className={`mt-4 rounded-xl border p-3 text-sm ${
        message.kind === 'success'
          ? 'border-emerald-700 bg-emerald-950/60 text-emerald-200'
          : 'border-red-800 bg-red-950/60 text-red-200'
      }`}
    >
      {message.text}
    </p>
  );
}

// SRS-219.1: switches the slip between a single bet and a parlay.
function SlipModeSwitch({ mode, onChange }: { mode: SlipMode; onChange: (mode: SlipMode) => void }) {
  return (
    <div role="radiogroup" aria-label="Bet type" className="mt-4 grid grid-cols-2 rounded-full border border-slate-800 bg-slate-950 p-1 text-sm">
      {(
        [
          ['single', 'Single'],
          ['parlay', 'Parlay'],
        ] as const
      ).map(([key, label]) => (
        <button
          key={key}
          type="button"
          role="radio"
          aria-checked={mode === key}
          onClick={() => onChange(key)}
          className={`rounded-full px-3 py-1.5 font-semibold transition ${
            mode === key ? 'bg-sky-400 text-slate-950' : 'text-slate-300 hover:text-slate-100'
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

// SRS-219.1: the slip in Parlay mode, listing the picks made so far.
// SRS-219.2: once it has enough picks, its combined odds and the payout for
// the amount entered. SRS-219.3: placing it, once the player confirms.
function ParlaySlip({
  legs,
  modeSwitch,
  balance,
  token,
  message,
  onMessage,
  onRemove,
  onClear,
  onBalance,
  onOddsChanged,
  onRefresh,
  onPlaced,
  onCelebrate,
}: {
  legs: ParlayPick[];
  modeSwitch: React.ReactNode;
  balance: number | null;
  token: string | null;
  message: SlipMessage;
  onMessage: (message: SlipMessage) => void;
  onRemove: (optionId: number) => void;
  onClear: () => void;
  onBalance: (balance: number) => void;
  onOddsChanged: (changes: { optionId: number; currentOdds: number }[]) => void;
  onRefresh: () => void;
  onPlaced: () => void;
  onCelebrate: (bet: PlacedBet) => void;
}) {
  const [amountText, setAmountText] = useState('');
  const [stage, setStage] = useState<'edit' | 'confirm' | 'placing'>('edit');
  const problem = legCountProblem(legs.length);
  const odds = legs.map((leg) => leg.option.decimalOdds);
  const combinedOdds = parlayOdds(odds);

  // If a pick or its odds change while the player is confirming, make them
  // look again.
  const legsKey = legs.map((leg) => `${leg.optionId}@${leg.option.decimalOdds}`).join(',');
  useEffect(() => {
    setStage((current) => (current === 'confirm' ? 'edit' : current));
  }, [legsKey]);

  const check = checkWagerAmount(amountText);
  const amount = check.ok ? check.amount : null;
  const payout = amount !== null && !problem ? parlayPayout(amount, odds) : 0;

  // The same rules as a single bet (SRS-206.1, SRS-206.3), shown early.
  let amountError = '';
  if (amountText && !check.ok) amountError = check.error;
  else if (amount !== null && !canParlayWinCoins(amount, odds)) {
    amountError = "This parlay can't win any coins at these odds. Try a larger amount.";
  } else if (amount !== null && balance !== null && amount > balance) {
    amountError = "You don't have enough coins for this parlay.";
  }
  const canPlace = amount !== null && !problem && !amountError;

  function clearSuccess() {
    if (message?.kind === 'success') onMessage(null);
  }

  async function placeParlay() {
    if (!token || amount === null) return;
    setStage('placing');
    onMessage(null);
    try {
      const res = await fetch('/api/sports/parlays', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ amount, legs: legs.map((leg) => ({ optionId: leg.optionId, odds: leg.option.decimalOdds })) }),
      });
      const data = await res.json();

      if (res.ok) {
        onBalance(data.balance);
        onPlaced();
        onCelebrate({
          amount,
          label: `${legs.length}-pick parlay`,
          odds: formatOdds(data.parlay.combinedOdds),
          payout: Number(data.parlay.potentialPayout),
        });
        setAmountText('');
        setStage('edit');
        onClear();
        return;
      }
      onMessage({ kind: 'error', text: data.error || 'Could not place your parlay.' });
      if (typeof data.balance === 'number') onBalance(data.balance);
      if (Array.isArray(data.changes)) onOddsChanged(data.changes);
      // A game may have started or a line moved; reload what's open, which
      // also takes closed picks out of the parlay.
      if (res.status === 409 || res.status === 404) onRefresh();
    } catch {
      onMessage({ kind: 'error', text: 'Could not reach the server. Your coins were not taken. Please try again.' });
    }
    setStage('edit');
  }

  return (
    <div className="rounded-3xl border border-slate-700 bg-slate-900 p-6 shadow-2xl shadow-black/60 lg:border-slate-800">
      <div className="flex items-center justify-between">
        <p className="text-sm uppercase tracking-[0.25em] text-sky-300">Bet slip</p>
        {legs.length > 0 ? (
          <button type="button" onClick={onClear} className="text-sm text-slate-400 hover:text-slate-200">
            Clear
          </button>
        ) : null}
      </div>
      {modeSwitch}

      {legs.length === 0 ? (
        <p className="mt-4 text-sm text-slate-400">
          Pick 2 to {MAX_PARLAY_LEGS} outcomes from different games. Every pick has to win for the parlay to win.
        </p>
      ) : (
        <ol className="mt-4 space-y-2" aria-label="Parlay picks">
          {legs.map((leg, index) => (
            <li key={leg.optionId} className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs text-slate-400">
                    {index + 1}. {leg.event.awayTeam} @ {leg.event.homeTeam}
                  </p>
                  <p className="font-semibold">{leg.option.label}</p>
                  <p className="text-xs text-slate-400">{leg.market.name}</p>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <span className="font-semibold tabular-nums text-sky-300">{formatOdds(leg.option.decimalOdds)}</span>
                  <button
                    type="button"
                    onClick={() => onRemove(leg.optionId)}
                    aria-label={`Remove ${leg.option.label} from the parlay`}
                    className="rounded-full px-2 text-lg leading-none text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                  >
                    ×
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}

      <SlipNotice message={message} />

      {legs.length > 0 ? (
        <p className={`mt-4 text-sm ${problem ? 'text-amber-300' : 'text-emerald-300'}`}>
          {problem ??
            (legs.length === MAX_PARLAY_LEGS
              ? `${legs.length}-pick parlay. That's the most a parlay can have.`
              : `${legs.length}-pick parlay. Every pick has to win for it to win.`)}
        </p>
      ) : null}

      {legs.length > 0 && !problem ? (
        <>
          <label htmlFor="parlay-amount" className="mt-5 block text-sm text-slate-300">
            Wager (coins, minimum {MIN_WAGER})
          </label>
          <input
            id="parlay-amount"
            inputMode="numeric"
            value={amountText}
            disabled={stage !== 'edit'}
            onChange={(e) => {
              setAmountText(e.target.value.trim());
              clearSuccess();
            }}
            placeholder={String(MIN_WAGER)}
            className="mt-2 w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-lg tabular-nums text-slate-100 outline-none transition focus:border-sky-400 disabled:opacity-60"
          />
          <div className="mt-2 flex flex-wrap gap-2">
            {QUICK_AMOUNTS.map((value) => (
              <button
                key={value}
                type="button"
                disabled={stage !== 'edit'}
                onClick={() => {
                  setAmountText(String(value));
                  clearSuccess();
                }}
                className="rounded-full border border-slate-700 bg-slate-800 px-3 py-1 text-xs text-slate-300 hover:border-sky-400/70 disabled:opacity-60"
              >
                {value}
              </button>
            ))}
          </div>
          {amountError ? <p className="mt-2 text-sm text-red-300">{amountError}</p> : null}

          <dl className="mt-5 space-y-2 text-sm">
            <div className="flex justify-between">
              <dt className="text-slate-400">Combined odds</dt>
              <dd className="font-semibold tabular-nums text-sky-300">{formatOdds(combinedOdds)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-400">Potential payout</dt>
              <dd className="font-semibold tabular-nums">{payout.toLocaleString()} coins</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-400">Profit if it wins</dt>
              <dd className="tabular-nums text-emerald-300">+{Math.max(payout - (amount ?? 0), 0).toLocaleString()}</dd>
            </div>
          </dl>
          <p className="mt-2 text-xs text-slate-500">
            {formatOdds(odds[0])}
            {odds.slice(1).map((o) => ` × ${formatOdds(o)}`).join('')} = {formatOdds(combinedOdds)}
          </p>

          {!token ? (
            <Link
              href="/login"
              className="mt-5 block w-full rounded-xl bg-sky-400 px-6 py-3 text-center font-semibold text-slate-950 transition hover:bg-sky-300"
            >
              Log in to place bets
            </Link>
          ) : stage === 'edit' ? (
            <button
              type="button"
              disabled={!canPlace}
              onClick={() => setStage('confirm')}
              className="mt-5 w-full rounded-xl bg-sky-400 px-6 py-3 font-semibold text-slate-950 transition hover:bg-sky-300 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Place parlay
            </button>
          ) : (
            // SRS-219.3: placed only once the player confirms it.
            <div className="mt-5 rounded-xl border border-sky-700/60 bg-sky-950/40 p-4">
              <p className="text-sm text-slate-200">
                Bet <span className="font-semibold">{amount?.toLocaleString()} coins</span> on this{' '}
                <span className="font-semibold">{legs.length}-pick parlay</span> at{' '}
                <span className="font-semibold">{formatOdds(combinedOdds)}</span>? Pays{' '}
                <span className="font-semibold">{payout.toLocaleString()} coins</span> if every pick wins. The coins come
                out of your balance now. You can cancel the whole parlay for a full refund until 1 hour before its first
                game starts.
              </p>
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  onClick={placeParlay}
                  disabled={stage === 'placing'}
                  className="flex-1 rounded-xl bg-sky-400 px-4 py-2.5 font-semibold text-slate-950 transition hover:bg-sky-300 disabled:opacity-60"
                >
                  {stage === 'placing' ? 'Placing…' : 'Confirm parlay'}
                </button>
                <button
                  type="button"
                  onClick={() => setStage('edit')}
                  disabled={stage === 'placing'}
                  className="rounded-xl border border-slate-700 px-4 py-2.5 text-slate-300 transition hover:border-slate-500 disabled:opacity-60"
                >
                  Back
                </button>
              </div>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}

function BetSlip({
  selection,
  modeSwitch,
  balance,
  token,
  message,
  onMessage,
  onBalance,
  onOddsChanged,
  onRefresh,
  onPlaced,
  onCelebrate,
  onClear,
}: {
  selection: Selection | null;
  modeSwitch: React.ReactNode;
  balance: number | null;
  token: string | null;
  message: SlipMessage;
  onMessage: (message: SlipMessage) => void;
  onBalance: (balance: number) => void;
  onOddsChanged: (odds: number) => void;
  onRefresh: () => void;
  onPlaced: () => void;
  onCelebrate: (bet: PlacedBet) => void;
  onClear: () => void;
}) {
  const [amountText, setAmountText] = useState('');
  // SRS-205.2: the wager is only placed once the player confirms it.
  const [stage, setStage] = useState<'edit' | 'confirm' | 'placing'>('edit');

  useEffect(() => {
    setAmountText('');
    setStage('edit');
  }, [selection?.option.id]);

  // If the odds move while the player is confirming, make them look again.
  useEffect(() => {
    setStage((current) => (current === 'confirm' ? 'edit' : current));
  }, [selection?.option.decimalOdds]);

  if (!selection) {
    return (
      <div className="rounded-3xl border border-slate-800 bg-slate-900/90 p-6">
        <p className="text-sm uppercase tracking-[0.25em] text-sky-300">Bet slip</p>
        {modeSwitch}
        <SlipNotice message={message} />
        <p className="mt-4 text-sm text-slate-400">Pick an outcome to see its rules and what you could win.</p>
      </div>
    );
  }

  const { event, market, option } = selection;
  const check = checkWagerAmount(amountText);
  const amount = check.ok ? check.amount : null;
  const payout = amount ? potentialPayout(amount, option.decimalOdds) : 0;

  // SRS-206.1 / SRS-206.3: the same rules the server enforces, shown early.
  let amountError = '';
  if (amountText && !check.ok) amountError = check.error;
  else if (amount !== null && !canWinCoins(amount, option.decimalOdds)) {
    amountError = "This bet can't win any coins at these odds. Try a larger amount.";
  } else if (amount !== null && balance !== null && amount > balance) {
    amountError = "You don't have enough coins for this bet.";
  }
  const canPlace = amount !== null && !amountError;

  function clearSuccess() {
    if (message?.kind === 'success') onMessage(null);
  }

  async function placeBet() {
    if (!token || amount === null) return;
    setStage('placing');
    onMessage(null);
    try {
      const res = await fetch('/api/sports/wagers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ optionId: option.id, amount, odds: option.decimalOdds }),
      });
      const data = await res.json();

      if (res.ok) {
        onBalance(data.balance);
        onPlaced();
        onCelebrate({
          amount,
          label: option.label,
          odds: formatOdds(data.wager.odds),
          payout: Number(data.wager.potentialPayout),
        });
        setAmountText('');
      } else {
        onMessage({ kind: 'error', text: data.error || 'Could not place your bet.' });
        if (typeof data.balance === 'number') onBalance(data.balance);
        if (typeof data.currentOdds === 'number') onOddsChanged(data.currentOdds);
        // The game may have started or the line moved; reload what's open.
        if (res.status === 409 || res.status === 404) onRefresh();
      }
    } catch {
      onMessage({ kind: 'error', text: 'Could not reach the server. Your coins were not taken. Please try again.' });
    }
    setStage('edit');
  }

  return (
    <div className="rounded-3xl border border-slate-700 bg-slate-900 p-6 shadow-2xl shadow-black/60 lg:border-slate-800">
      <div className="flex items-center justify-between">
        <p className="text-sm uppercase tracking-[0.25em] text-sky-300">Bet slip</p>
        <button type="button" onClick={onClear} className="text-sm text-slate-400 hover:text-slate-200">
          Clear
        </button>
      </div>
      {modeSwitch}

      <p className="mt-4 text-xs text-slate-400">
        {event.awayTeam} @ {event.homeTeam}
      </p>
      <div className="mt-1 flex items-baseline justify-between gap-3">
        <p className="text-lg font-semibold">{option.label}</p>
        <p className="text-lg font-semibold tabular-nums text-sky-300">{formatOdds(option.decimalOdds)}</p>
      </div>
      <p className="text-sm text-slate-400">{market.name}</p>
      <p className="mt-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-sm text-slate-300">
        Wins if: {option.winningCondition}.
      </p>

      <SlipNotice message={message} />

      <label htmlFor="wager-amount" className="mt-5 block text-sm text-slate-300">
        Wager (coins, minimum {MIN_WAGER})
      </label>
      <input
        id="wager-amount"
        inputMode="numeric"
        value={amountText}
        disabled={stage !== 'edit'}
        onChange={(e) => {
          setAmountText(e.target.value.trim());
          clearSuccess();
        }}
        placeholder={String(MIN_WAGER)}
        className="mt-2 w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-lg tabular-nums text-slate-100 outline-none transition focus:border-sky-400 disabled:opacity-60"
      />
      <div className="mt-2 flex flex-wrap gap-2">
        {QUICK_AMOUNTS.map((value) => (
          <button
            key={value}
            type="button"
            disabled={stage !== 'edit'}
            onClick={() => {
              setAmountText(String(value));
              clearSuccess();
            }}
            className="rounded-full border border-slate-700 bg-slate-800 px-3 py-1 text-xs text-slate-300 hover:border-sky-400/70 disabled:opacity-60"
          >
            {value}
          </button>
        ))}
      </div>
      {amountError ? <p className="mt-2 text-sm text-red-300">{amountError}</p> : null}

      <dl className="mt-5 space-y-2 text-sm">
        <div className="flex justify-between">
          <dt className="text-slate-400">Potential payout</dt>
          <dd className="font-semibold tabular-nums">{payout.toLocaleString()} coins</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-slate-400">Profit if it wins</dt>
          <dd className="tabular-nums text-emerald-300">+{Math.max(payout - (amount ?? 0), 0).toLocaleString()}</dd>
        </div>
      </dl>

      {!token ? (
        <Link
          href="/login"
          className="mt-5 block w-full rounded-xl bg-sky-400 px-6 py-3 text-center font-semibold text-slate-950 transition hover:bg-sky-300"
        >
          Log in to place bets
        </Link>
      ) : stage === 'edit' ? (
        <button
          type="button"
          disabled={!canPlace}
          onClick={() => setStage('confirm')}
          className="mt-5 w-full rounded-xl bg-sky-400 px-6 py-3 font-semibold text-slate-950 transition hover:bg-sky-300 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Place bet
        </button>
      ) : (
        <div className="mt-5 rounded-xl border border-sky-700/60 bg-sky-950/40 p-4">
          <p className="text-sm text-slate-200">
            Bet <span className="font-semibold">{amount?.toLocaleString()} coins</span> on{' '}
            <span className="font-semibold">{option.label}</span> at{' '}
            <span className="font-semibold">{formatOdds(option.decimalOdds)}</span>? Pays{' '}
            <span className="font-semibold">{payout.toLocaleString()} coins</span> if it wins. The coins come out of your
            balance now. You can cancel it for a full refund until 1 hour before the game starts.
          </p>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={placeBet}
              disabled={stage === 'placing'}
              className="flex-1 rounded-xl bg-sky-400 px-4 py-2.5 font-semibold text-slate-950 transition hover:bg-sky-300 disabled:opacity-60"
            >
              {stage === 'placing' ? 'Placing…' : 'Confirm bet'}
            </button>
            <button
              type="button"
              onClick={() => setStage('edit')}
              disabled={stage === 'placing'}
              className="rounded-xl border border-slate-700 px-4 py-2.5 text-slate-300 transition hover:border-slate-500 disabled:opacity-60"
            >
              Back
            </button>
          </div>
        </div>
      )}

      <details className="mt-5 text-sm text-slate-400">
        <summary className="cursor-pointer text-slate-300 hover:text-slate-100">How {market.name} bets are settled</summary>
        <div className="mt-2 space-y-2">
          <p>{market.description}</p>
          <p>{market.rules}</p>
          {market.tieRules ? <p>{market.tieRules}</p> : null}
          <p>{market.refundConditions}</p>
        </div>
      </details>
    </div>
  );
}

// SRS-208.1 / SRS-211.1: Pending while open; once decided, the result and the
// coins it paid back (or lost).
function BetOutcome({ bet }: { bet: Pick<MyBet, 'decision' | 'result' | 'amount' | 'payout'> }) {
  if (bet.decision === 'Pending') {
    return (
      <span className="rounded-full border border-slate-700 bg-slate-800 px-2.5 py-0.5 text-xs text-slate-300">Pending</span>
    );
  }
  const styles: Record<WagerResult, string> = {
    Won: 'border-emerald-600 bg-emerald-500/10 text-emerald-200',
    Lost: 'border-red-800 bg-red-950/60 text-red-200',
    Refunded: 'border-slate-600 bg-slate-800 text-slate-200',
    Cancelled: 'border-slate-700 bg-slate-900 text-slate-400',
  };
  const result = bet.result!;
  if (result === 'Cancelled') {
    return (
      <span className={`rounded-full border px-2.5 py-0.5 text-xs ${styles.Cancelled}`}>
        Cancelled · {bet.amount.toLocaleString()} back
      </span>
    );
  }
  const detail =
    result === 'Won'
      ? `+${((bet.payout ?? 0) - bet.amount).toLocaleString()}`
      : result === 'Lost'
        ? `−${bet.amount.toLocaleString()}`
        : `${bet.amount.toLocaleString()} back`;
  return (
    <span className={`rounded-full border px-2.5 py-0.5 text-xs ${styles[result]}`}>
      Decided · {result} {detail}
    </span>
  );
}

function BetCard({
  bet,
  token,
  onCancelled,
}: {
  bet: MyBet;
  token: string | null;
  onCancelled: (balance: number) => void;
}) {
  const { event } = bet;
  const showScore = event.status !== 'Upcoming' && event.homeScore !== null && event.awayScore !== null;
  const [cancelStage, setCancelStage] = useState<'idle' | 'confirm' | 'cancelling'>('idle');
  const [cancelError, setCancelError] = useState('');

  async function cancelBet() {
    if (!token) return;
    setCancelStage('cancelling');
    setCancelError('');
    try {
      const res = await fetch(`/api/sports/wagers/${bet.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (res.ok) {
        onCancelled(data.balance);
        return;
      }
      setCancelError(data.error || 'Could not cancel your bet.');
    } catch {
      setCancelError('Could not reach the server. Your bet is still active.');
    }
    setCancelStage('idle');
  }

  return (
    <article className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <span>
          {event.league ? `${event.league} · ` : ''}
          {formatDateTime(event.startTime)}
        </span>
        <StatusBadge status={event.status} />
      </div>

      <div className="mt-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="font-medium text-slate-100">
          {event.awayTeam} @ {event.homeTeam}
        </p>
        {showScore ? (
          <p className="tabular-nums text-slate-200">
            {event.awayScore} – {event.homeScore}
            {event.status === 'Completed' ? <span className="ml-1.5 text-xs text-slate-500">final</span> : null}
          </p>
        ) : null}
      </div>

      <div className="mt-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-semibold">
            {bet.selection} <span className="font-normal text-slate-400">· {bet.market}</span>
          </p>
          <BetOutcome bet={bet} />
        </div>
        {bet.winningCondition ? <p className="mt-1 text-sm text-slate-400">Wins if: {bet.winningCondition}.</p> : null}
      </div>

      <dl className="mt-3 grid grid-cols-3 gap-2 text-sm">
        <div>
          <dt className="text-xs text-slate-500">Wager</dt>
          <dd className="tabular-nums">{bet.amount.toLocaleString()}</dd>
        </div>
        <div>
          <dt className="text-xs text-slate-500">Odds</dt>
          <dd className="tabular-nums">{formatOdds(bet.odds)}</dd>
        </div>
        <div>
          <dt className="text-xs text-slate-500">{bet.decision === 'Pending' ? 'Pays if it wins' : 'Paid back'}</dt>
          <dd className="tabular-nums">{(bet.decision === 'Pending' ? bet.potentialPayout : bet.payout ?? 0).toLocaleString()}</dd>
        </div>
      </dl>

      {bet.decision === 'Pending' ? (
        <div className="mt-3 border-t border-slate-800 pt-3 text-sm">
          {!bet.canCancel ? (
            <p className="text-xs text-slate-500">Locked in: bets can be cancelled until 1 hour before the game.</p>
          ) : cancelStage === 'idle' ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-slate-500">Can cancel until {formatDateTime(bet.cancelUntil)}</p>
              <button
                type="button"
                onClick={() => setCancelStage('confirm')}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 transition hover:border-red-700 hover:text-red-200"
              >
                Cancel bet
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-slate-300">
                Cancel this bet? You&apos;ll get <span className="font-semibold">{bet.amount.toLocaleString()} coins</span> back.
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={cancelBet}
                  disabled={cancelStage === 'cancelling'}
                  className="rounded-lg bg-red-400 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-red-300 disabled:opacity-60"
                >
                  {cancelStage === 'cancelling' ? 'Cancelling…' : 'Yes, cancel it'}
                </button>
                <button
                  type="button"
                  onClick={() => setCancelStage('idle')}
                  disabled={cancelStage === 'cancelling'}
                  className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 transition hover:border-slate-500 disabled:opacity-60"
                >
                  Keep it
                </button>
              </div>
            </div>
          )}
          {cancelError ? <p className="mt-2 text-xs text-red-300">{cancelError}</p> : null}
        </div>
      ) : null}
    </article>
  );
}

const LEG_RESULT_STYLES: Record<LegResult, string> = {
  Won: 'text-emerald-300',
  Lost: 'text-red-300',
  Refunded: 'text-slate-300',
};

// SRS-219.3: a placed parlay in My bets, with every pick and its game.
// SRS-219.4: once settled, each pick's result and what the parlay paid.
// SRS-219.6: while open, Cancel until 1 hour before its first game.
function ParlayCard({
  parlay,
  token,
  onCancelled,
}: {
  parlay: MyParlay;
  token: string | null;
  onCancelled: (balance: number) => void;
}) {
  const [cancelStage, setCancelStage] = useState<'idle' | 'confirm' | 'cancelling'>('idle');
  const [cancelError, setCancelError] = useState('');

  // SRS-219.6: cancels the whole parlay, every pick, for the whole stake.
  async function cancelParlay() {
    if (!token) return;
    setCancelStage('cancelling');
    setCancelError('');
    try {
      const res = await fetch(`/api/sports/parlays/${parlay.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (res.ok) {
        onCancelled(data.balance);
        return;
      }
      setCancelError(data.error || 'Could not cancel your parlay.');
    } catch {
      setCancelError('Could not reach the server. Your parlay is still active.');
    }
    setCancelStage('idle');
  }

  return (
    <article className="rounded-2xl border border-sky-500/30 bg-gradient-to-br from-sky-500/10 to-slate-900 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <span className="flex items-center gap-2">
          <span className="rounded-md bg-sky-400/15 px-1.5 py-0.5 font-semibold text-sky-200">{parlay.legs.length}-pick parlay</span>
          Placed {formatDateTime(parlay.placedAt)}
        </span>
        <BetOutcome bet={parlay} />
      </div>

      <ol className="mt-3 space-y-2" aria-label="Parlay picks">
        {parlay.legs.map((leg) => {
          const showScore = leg.event.status !== 'Upcoming' && leg.event.homeScore !== null && leg.event.awayScore !== null;
          return (
            <li key={leg.legNumber} className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                <span>
                  {leg.event.awayTeam} @ {leg.event.homeTeam}
                  {showScore ? (
                    <span className="ml-2 tabular-nums text-slate-200">
                      {leg.event.awayScore} – {leg.event.homeScore}
                    </span>
                  ) : (
                    <span className="ml-2">{formatDateTime(leg.event.startTime)}</span>
                  )}
                </span>
                <StatusBadge status={leg.event.status} />
              </div>
              <div className="mt-1 flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-semibold">
                  {leg.selection} <span className="font-normal text-slate-400">· {leg.market}</span>
                </p>
                <p className="text-sm tabular-nums">
                  <span className="text-sky-300">{formatOdds(leg.odds)}</span>
                  {leg.result ? (
                    <span className={`ml-2 ${LEG_RESULT_STYLES[leg.result]}`}>{leg.result}</span>
                  ) : parlay.result === 'Lost' ? (
                    // SRS-219.4: a parlay is lost as soon as one pick loses, so
                    // picks whose games were still to play never needed grading.
                    <span className="ml-2 text-slate-500">Not needed</span>
                  ) : null}
                </p>
              </div>
            </li>
          );
        })}
      </ol>

      <dl className="mt-3 grid grid-cols-3 gap-2 text-sm">
        <div>
          <dt className="text-xs text-slate-500">Wager</dt>
          <dd className="tabular-nums">{parlay.amount.toLocaleString()}</dd>
        </div>
        <div>
          <dt className="text-xs text-slate-500">Combined odds</dt>
          <dd className="tabular-nums">{formatOdds(parlay.combinedOdds)}</dd>
        </div>
        <div>
          <dt className="text-xs text-slate-500">{parlay.decision === 'Pending' ? 'Pays if it wins' : 'Paid back'}</dt>
          <dd className="tabular-nums">
            {(parlay.decision === 'Pending' ? parlay.potentialPayout : parlay.payout ?? 0).toLocaleString()}
          </dd>
        </div>
      </dl>

      {parlay.decision === 'Pending' ? (
        <div className="mt-3 border-t border-slate-800 pt-3 text-sm">
          {!parlay.canCancel ? (
            <p className="text-xs text-slate-500">Locked in: parlays can be cancelled until 1 hour before their first game.</p>
          ) : cancelStage === 'idle' ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-slate-500">Can cancel until {formatDateTime(parlay.cancelUntil)}</p>
              <button
                type="button"
                onClick={() => setCancelStage('confirm')}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 transition hover:border-red-700 hover:text-red-200"
              >
                Cancel parlay
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-slate-300">
                Cancel this whole parlay, all {parlay.legs.length} picks? You&apos;ll get{' '}
                <span className="font-semibold">{parlay.amount.toLocaleString()} coins</span> back.
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={cancelParlay}
                  disabled={cancelStage === 'cancelling'}
                  className="rounded-lg bg-red-400 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-red-300 disabled:opacity-60"
                >
                  {cancelStage === 'cancelling' ? 'Cancelling…' : 'Yes, cancel it'}
                </button>
                <button
                  type="button"
                  onClick={() => setCancelStage('idle')}
                  disabled={cancelStage === 'cancelling'}
                  className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 transition hover:border-slate-500 disabled:opacity-60"
                >
                  Keep it
                </button>
              </div>
            </div>
          )}
          {cancelError ? <p className="mt-2 text-xs text-red-300">{cancelError}</p> : null}
        </div>
      ) : null}
    </article>
  );
}

// A Showdown entry's result, from the player's side.
function showdownResult(entry: MyShowdownEntry): 'Won' | 'Lost' | 'Refunded' | null {
  if (entry.outcome === 'Refunded') return 'Refunded';
  if (entry.outcome === 'Settled') return entry.winningTeamId === entry.teamId ? 'Won' : 'Lost';
  return null;
}

function ShowdownEntryCard({ entry }: { entry: MyShowdownEntry }) {
  const team = entry.teamId === entry.home.id ? entry.home : entry.away;
  const result = showdownResult(entry);
  const showScore = entry.status !== 'Upcoming' && entry.homeScore !== null && entry.awayScore !== null;
  const styles = {
    Won: 'border-emerald-600 bg-emerald-500/10 text-emerald-200',
    Lost: 'border-red-800 bg-red-950/60 text-red-200',
    Refunded: 'border-slate-600 bg-slate-800 text-slate-200',
  };
  let detail = '';
  if (result === 'Won') detail = `+${((entry.payout ?? 0) - entry.amount).toLocaleString()}`;
  else if (result === 'Lost') detail = `−${entry.amount.toLocaleString()}`;
  else if (result === 'Refunded') detail = `${entry.amount.toLocaleString()} back`;

  return (
    <article className="rounded-2xl border border-amber-500/30 bg-gradient-to-br from-amber-500/10 to-slate-900 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <span className="flex items-center gap-2">
          <span className="rounded-md bg-amber-400/15 px-1.5 py-0.5 font-semibold text-amber-200">The Showdown</span>
          {entry.league ? `${entry.league} · ` : ''}
          {formatDateTime(entry.startTime)}
        </span>
        <StatusBadge status={entry.status} />
      </div>
      <div className="mt-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="font-medium text-slate-100">
          {entry.away.name} @ {entry.home.name}
        </p>
        {showScore ? (
          <p className="tabular-nums text-slate-200">
            {entry.awayScore} – {entry.homeScore}
          </p>
        ) : null}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
        <p>
          You backed <span className="font-semibold">{team.name}</span> with{' '}
          <span className="font-semibold tabular-nums">{entry.amount.toLocaleString()} coins</span>
        </p>
        {result ? (
          <span className={`rounded-full border px-2.5 py-0.5 text-xs ${styles[result]}`}>
            Decided · {result} {detail}
          </span>
        ) : (
          <span className="rounded-full border border-slate-700 bg-slate-800 px-2.5 py-0.5 text-xs text-slate-300">Pending</span>
        )}
      </div>
      <Link href="/sports/showdown" className="mt-3 inline-block text-sm text-amber-300 hover:underline">
        View the Showdown →
      </Link>
    </article>
  );
}

function MyBetsView({
  bets,
  error,
  token,
  onBrowse,
  onCancelled,
}: {
  bets: BetsData | null;
  error: string;
  token: string | null;
  onBrowse: () => void;
  onCancelled: (balance: number) => void;
}) {
  if (error) return <p className="rounded-xl border border-red-800 bg-red-950/60 p-4 text-sm text-red-200">{error}</p>;
  if (!bets) return <p className="text-slate-400">Loading your bets…</p>;
  const showdownEntries = [...bets.showdowns.open, ...bets.showdowns.settled];
  const parlays = [...bets.parlays.open, ...bets.parlays.settled];

  return (
    <div className="space-y-10">
      {parlays.length > 0 ? (
        <section aria-label="Parlays">
          <h2 className="mb-3 text-sm font-medium uppercase tracking-wide text-sky-300">Parlays ({parlays.length})</h2>
          <div className="grid gap-3 md:grid-cols-2">
            {parlays.map((parlay) => (
              <ParlayCard key={parlay.id} parlay={parlay} token={token} onCancelled={onCancelled} />
            ))}
          </div>
        </section>
      ) : null}

      {showdownEntries.length > 0 ? (
        <section aria-label="The Showdown">
          <h2 className="mb-3 text-sm font-medium uppercase tracking-wide text-amber-300">The Showdown ({showdownEntries.length})</h2>
          <div className="grid gap-3 md:grid-cols-2">
            {showdownEntries.map((entry) => (
              <ShowdownEntryCard key={entry.entryId} entry={entry} />
            ))}
          </div>
        </section>
      ) : null}

      <section aria-label="Open bets">
        <h2 className="mb-3 text-sm font-medium uppercase tracking-wide text-slate-400">Open bets ({bets.open.length})</h2>
        {bets.open.length === 0 ? (
          <div className="rounded-3xl border border-slate-800 bg-slate-900/80 p-8 text-center">
            <p className="text-lg font-medium">No open bets</p>
            <p className="mt-2 text-sm text-slate-400">
              <button type="button" onClick={onBrowse} className="text-sky-300 hover:underline">
                Browse games
              </button>{' '}
              to place one.
            </p>
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {bets.open.map((bet) => (
              <BetCard key={bet.id} bet={bet} token={token} onCancelled={onCancelled} />
            ))}
          </div>
        )}
      </section>

      <section aria-label="Betting history">
        <h2 className="mb-3 text-sm font-medium uppercase tracking-wide text-slate-400">History ({bets.settled.length})</h2>
        {bets.settled.length === 0 ? (
          <p className="text-sm text-slate-500">Settled bets will show up here once their games are final.</p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {bets.settled.map((bet) => (
              <BetCard key={bet.id} bet={bet} token={token} onCancelled={onCancelled} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

// One line in the results pop-up: a settled wager or Showdown entry.
type ResultItem = {
  key: string;
  selection: string;
  market: string;
  matchup: string;
  result: 'Won' | 'Lost' | 'Refunded';
  amount: number;
  payout: number;
};

function fromWager(bet: MyBet): ResultItem {
  const score = bet.event.awayScore !== null && bet.event.homeScore !== null ? ` · ${bet.event.awayScore}–${bet.event.homeScore} final` : '';
  return {
    key: `w${bet.id}`,
    selection: bet.selection,
    market: bet.market,
    matchup: `${bet.event.awayTeam} @ ${bet.event.homeTeam}${score}`,
    result: bet.result === 'Won' || bet.result === 'Lost' ? bet.result : 'Refunded',
    amount: bet.amount,
    payout: bet.payout ?? 0,
  };
}

function fromShowdown(entry: MyShowdownEntry): ResultItem {
  const team = entry.teamId === entry.home.id ? entry.home : entry.away;
  const score = entry.awayScore !== null && entry.homeScore !== null ? ` · ${entry.awayScore}–${entry.homeScore} final` : '';
  return {
    key: `s${entry.entryId}`,
    selection: team.name,
    market: 'The Showdown',
    matchup: `${entry.away.name} @ ${entry.home.name}${score}`,
    result: showdownResult(entry) ?? 'Refunded',
    amount: entry.amount,
    payout: entry.payout ?? 0,
  };
}

function fromParlay(parlay: MyParlay): ResultItem {
  return {
    key: `p${parlay.id}`,
    selection: `${parlay.legs.length}-pick parlay`,
    market: `Parlay at ${formatOdds(parlay.combinedOdds)}`,
    matchup: parlay.legs.map((leg) => leg.selection).join(' · '),
    result: parlay.result === 'Won' || parlay.result === 'Lost' ? parlay.result : 'Refunded',
    amount: parlay.amount,
    payout: parlay.payout ?? 0,
  };
}

// The coins a settled bet made or lost: profit for a win, the stake for a
// loss, nothing for a refund.
function netChange(item: ResultItem) {
  if (item.result === 'Won') return item.payout - item.amount;
  if (item.result === 'Lost') return -item.amount;
  return 0;
}

// SRS-209.1, SRS-210.2, SRS-210.4, SRS-214.2, SRS-219.4: shows the results of
// wagers, parlays and Showdown entries settled since the player last looked, once. Closing it
// marks them seen on the server.
function ResultsModal({ items, onClose }: { items: ResultItem[]; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const net = items.reduce((sum, item) => sum + netChange(item), 0);
  const wins = items.filter((item) => item.result === 'Won').length;

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  let headline = 'Your bets are in';
  if (wins === items.length) headline = items.length === 1 ? 'Your bet won!' : 'All your bets won!';
  else if (wins === 0 && net < 0) headline = 'Tough break';

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="results-title"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-3xl border border-slate-700 bg-slate-900 p-6 shadow-2xl shadow-black/60"
      >
        <p className="text-sm uppercase tracking-[0.25em] text-sky-300">Bet results</p>
        <h2 id="results-title" className="mt-2 text-2xl font-semibold">
          {headline}
        </h2>
        <p
          className={`mt-3 text-4xl font-bold tabular-nums ${net > 0 ? 'text-emerald-300' : net < 0 ? 'text-red-300' : 'text-slate-200'}`}
        >
          {net > 0 ? '+' : net < 0 ? '−' : ''}
          {Math.abs(net).toLocaleString()} <span className="text-lg font-semibold">coins</span>
        </p>
        <p className="mt-1 text-sm text-slate-400">
          {items.length} {items.length === 1 ? 'bet' : 'bets'} settled while you were away
        </p>

        <ul className="mt-5 space-y-2">
          {items.map((item) => {
            const change = netChange(item);
            return (
              <li key={item.key} className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold">
                      {item.selection} <span className="font-normal text-slate-400">· {item.market}</span>
                    </p>
                    <p className="text-xs text-slate-400">{item.matchup}</p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                      item.result === 'Won'
                        ? 'border-emerald-600 bg-emerald-500/10 text-emerald-200'
                        : item.result === 'Lost'
                          ? 'border-red-800 bg-red-950/60 text-red-200'
                          : 'border-slate-600 bg-slate-800 text-slate-200'
                    }`}
                  >
                    {item.result}
                  </span>
                </div>
                <p className="mt-2 text-sm text-slate-300">
                  {item.result === 'Won'
                    ? `+${change.toLocaleString()} profit · ${item.payout.toLocaleString()} coins paid to your balance`
                    : item.result === 'Lost'
                      ? `−${item.amount.toLocaleString()} coins`
                      : `${item.amount.toLocaleString()} coins refunded to your balance`}
                </p>
              </li>
            );
          })}
        </ul>

        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          className="mt-6 w-full rounded-xl bg-sky-400 px-6 py-3 font-semibold text-slate-950 transition hover:bg-sky-300"
        >
          {net > 0 ? 'Nice!' : 'Got it'}
        </button>
      </div>
    </div>
  );
}

export default function SportsBettingPage() {
  const router = useRouter();
  const [listing, setListing] = useState<EventListing | null>(null);
  const [loadError, setLoadError] = useState('');
  const [sport, setSport] = useState<string | null>(null);
  const [leagueId, setLeagueId] = useState<number | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('current');
  const [selection, setSelection] = useState<Selection | null>(null);
  // SRS-219.1: the slip builds either a single bet or a parlay.
  const [slipMode, setSlipMode] = useState<SlipMode>('single');
  const [parlayLegs, setParlayLegs] = useState<ParlayPick[]>([]);
  const [token, setToken] = useState<string | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  const [slipMessage, setSlipMessage] = useState<SlipMessage>(null);
  const [placedBet, setPlacedBet] = useState<PlacedBet | null>(null);
  const clearPlacedBet = useCallback(() => setPlacedBet(null), []);
  const [view, setView] = useState<'games' | 'bets' | 'leaderboard'>('games');
  const [playerId, setPlayerId] = useState<number | null>(null);
  const [myBets, setMyBets] = useState<BetsData | null>(null);
  const [betsError, setBetsError] = useState('');
  // SRS-1005.1: the AI assistant's suggestion for each game the player asked about.
  const [suggestions, setSuggestions] = useState<Record<number, SuggestionState>>({});

  const loadEvents = useCallback(async () => {
    try {
      const res = await fetch('/api/sports/events', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load games.');
      setListing(data as EventListing);
      setLoadError('');
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Failed to load games.');
    }
  }, []);

  useEffect(() => {
    loadEvents();
    const timer = setInterval(loadEvents, REFRESH_MS);
    return () => clearInterval(timer);
  }, [loadEvents]);

  const loadMyBets = useCallback(async () => {
    if (!token) return;
    try {
      const headers = { Authorization: `Bearer ${token}` };
      const [res, parlaysRes] = await Promise.all([
        fetch('/api/sports/wagers', { cache: 'no-store', headers }),
        fetch('/api/sports/parlays', { cache: 'no-store', headers }),
      ]);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not load your bets.');
      // The single bets still show if the parlays can't be loaded.
      const parlays: MyParlays = parlaysRes.ok ? await parlaysRes.json() : { open: [], settled: [], unseen: [] };
      setMyBets({ ...data, parlays } as BetsData);
      setBetsError('');
    } catch (error) {
      setBetsError(error instanceof Error ? error.message : 'Could not load your bets.');
    }
  }, [token]);

  const dismissResults = useCallback(() => {
    const ids = myBets?.unseen.map((bet) => bet.id) ?? [];
    const showdownEntryIds = myBets?.showdowns.unseen.map((entry) => entry.entryId) ?? [];
    const parlayIds = myBets?.parlays.unseen.map((parlay) => parlay.id) ?? [];
    setMyBets((current) =>
      current
        ? {
            ...current,
            unseen: [],
            showdowns: { ...current.showdowns, unseen: [] },
            parlays: { ...current.parlays, unseen: [] },
          }
        : current,
    );
    // Winnings were credited when the wager settled; make sure the nav bar shows them.
    notifyBalanceChanged();
    if (token && ids.length + showdownEntryIds.length + parlayIds.length > 0) {
      fetch('/api/sports/wagers/seen', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ ids, showdownEntryIds, parlayIds }),
      }).catch(() => {
        // If this fails the pop-up shows again next visit, which is harmless.
      });
    }
  }, [myBets, token]);

  // Bets change status as games start and finish, so refresh them with the odds.
  useEffect(() => {
    if (!token) return;
    loadMyBets();
    const timer = setInterval(loadMyBets, REFRESH_MS);
    return () => clearInterval(timer);
  }, [token, loadMyBets]);

  // SRS-108.3: only logged-in players can bet, so a guest, or a player whose
  // session has run out, is sent to log in, like the other games: the login
  // page hands them to a check-in tablet and brings them back here once
  // they've logged in (SRS-108.8).
  useEffect(() => {
    const stored = getPlayerToken();
    setToken(stored);
    if (!stored) {
      router.replace('/login');
      return;
    }
    // The nav bar shows the balance; the slip only needs it to warn about
    // wagers the player can't afford.
    fetch('/api/profile/balance', { headers: { Authorization: `Bearer ${stored}` } })
      .then((res) => {
        if (res.status === 401) {
          forgetRefusedLogin();
          router.replace('/login');
          return null;
        }
        return res.ok ? res.json() : null;
      })
      .then((data) => {
        setBalance(data?.balance ?? null);
        setPlayerId(data?.playerId ?? null);
      })
      .catch(() => setBalance(null));
  }, [router]);

  // Keep the slip in sync with refreshed odds, and drop it if the market closed.
  useEffect(() => {
    if (!selection || !listing) return;
    const event = listing.events.find((e) => e.id === selection.event.id);
    const market = event?.markets.find((m) => m.id === selection.market.id);
    const option = market?.options.find((o) => o.id === selection.option.id);
    if (!event || !market || !option || !canBet(event, market)) {
      setSelection(null);
      setSlipMessage({ kind: 'error', text: 'Betting on that game has closed.' });
    } else if (option !== selection.option) setSelection({ event, market, option });
  }, [listing]); // eslint-disable-line react-hooks/exhaustive-deps

  // The same for each parlay pick: refreshed odds, and closed games dropped.
  useEffect(() => {
    if (!listing || parlayLegs.length === 0) return;
    let dropped = 0;
    const next: ParlayPick[] = [];
    for (const leg of parlayLegs) {
      const event = listing.events.find((e) => e.id === leg.event.id);
      const market = event?.markets.find((m) => m.id === leg.market.id);
      const option = market?.options.find((o) => o.id === leg.optionId);
      if (!event || !market || !option || !canBet(event, market)) dropped += 1;
      else next.push(toPick({ event, market, option }));
    }
    setParlayLegs(next);
    if (dropped > 0) {
      setSlipMessage({
        kind: 'error',
        text: `Betting closed on ${dropped === 1 ? 'one of your picks' : `${dropped} of your picks`}, so ${dropped === 1 ? 'it was' : 'they were'} taken out of the parlay.`,
      });
    }
  }, [listing]); // eslint-disable-line react-hooks/exhaustive-deps

  // SRS-219.1: in Parlay mode an odds button adds the pick, or takes it out
  // again; in Single mode it picks the one outcome to bet on. SRS-219.5: a
  // second pick from a game already in the parlay is refused, with the reason.
  function pickOutcome(next: Selection) {
    if (slipMode === 'single') {
      setSelection(next);
      setSlipMessage(null);
      return;
    }
    const change = toggleLeg(parlayLegs, toPick(next));
    setParlayLegs(change.legs);
    setSlipMessage(change.ok ? null : { kind: 'error', text: change.error });
  }

  // SRS-1005.1: a suggestion is made only when the player asks for that game.
  async function askForSuggestion(event: SportsEvent) {
    if (!token) {
      setSuggestions((all) => ({ ...all, [event.id]: { status: 'error', error: 'Log in to get a suggestion.' } }));
      return;
    }
    setSuggestions((all) => ({ ...all, [event.id]: { status: 'loading' } }));
    let next: SuggestionState;
    try {
      const res = await fetch('/api/sports/suggest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ eventId: event.id }),
      });
      const data = await res.json().catch(() => ({}));
      next = res.ok
        ? { status: 'done', suggestion: data.suggestion }
        : { status: 'error', error: data.error ?? 'Could not get a suggestion. Please try again.' };
    } catch {
      next = { status: 'error', error: 'Could not reach the server. Please try again.' };
    }
    setSuggestions((all) => ({ ...all, [event.id]: next }));
  }

  function changeSlipMode(mode: SlipMode) {
    if (mode === slipMode) return;
    // Starting a parlay carries the single pick over as its first pick.
    if (mode === 'parlay' && parlayLegs.length === 0 && selection) {
      setParlayLegs([toPick(selection)]);
    }
    setSlipMode(mode);
    setSlipMessage(null);
  }

  const slipOpen = slipMode === 'single' ? selection !== null : parlayLegs.length > 0;
  const selectedOptionIds =
    slipMode === 'single' ? (selection ? [selection.option.id] : []) : parlayLegs.map((leg) => leg.optionId);
  const modeSwitch = <SlipModeSwitch mode={slipMode} onChange={changeSlipMode} />;

  const visibleLeagues = useMemo(
    () => (listing?.leagues ?? []).filter((l) => !sport || l.sport === sport),
    [listing, sport],
  );

  const openCount = myBets ? myBets.open.length + myBets.showdowns.open.length + myBets.parlays.open.length : 0;

  const inLeague = useMemo(
    () => (listing?.events ?? []).filter((e) => (!sport || e.sport === sport) && (!leagueId || e.leagueId === leagueId)),
    [listing, sport, leagueId],
  );
  const finishedCount = inLeague.filter(isFinished).length;

  const days = useMemo(() => {
    let events = inLeague;
    if (statusFilter === 'current') events = events.filter((e) => !isFinished(e));
    // Most recent results first, rather than last week's at the top.
    if (statusFilter === 'finished') events = events.filter(isFinished).reverse();
    const groups = new Map<string, SportsEvent[]>();
    for (const event of events) {
      const key = dayHeading(event.startTime);
      groups.set(key, [...(groups.get(key) ?? []), event]);
    }
    return [...groups.entries()];
  }, [inLeague, statusFilter]);

  return (
    <main
      className={`min-h-page bg-slate-950 bg-[radial-gradient(ellipse_80%_40%_at_50%_-10%,rgba(56,189,248,0.14),transparent)] px-4 py-6 text-slate-100 sm:px-6 ${slipOpen && view === 'games' ? 'pb-[28rem] lg:pb-10' : ''}`}
    >
      <div className="mx-auto w-full max-w-5xl">
        <BackToHome className="mb-4" />
        <header className="relative overflow-hidden rounded-3xl border border-sky-400/20 bg-slate-900">
          <HighlightReel />
          {/* Darken and tint the clips so the title and tabs stay readable. */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-r from-slate-950/95 via-slate-950/70 to-sky-950/60"
          />
          <div className="relative flex min-h-[8.5rem] flex-wrap items-end justify-between gap-3 p-5 sm:min-h-[10rem] sm:p-6">
            <h1 className="text-4xl font-black uppercase italic tracking-tight drop-shadow-lg sm:text-5xl">
              Sportsbook<span className="text-sky-400">.</span>
            </h1>
            <div role="tablist" aria-label="Sportsbook views" className="inline-flex rounded-full border border-slate-800 bg-slate-900 p-1">
              {(
                [
                  ['games', 'Games'],
                  ...(token ? ([['bets', `My bets${openCount > 0 ? ` (${openCount})` : ''}`]] as const) : []),
                  ['leaderboard', 'Leaderboard'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={view === key}
                  onClick={() => {
                    setView(key);
                    if (key === 'bets') loadMyBets();
                  }}
                  className={`whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold uppercase tracking-wide transition sm:px-4 sm:text-sm ${
                    view === key ? 'bg-sky-400 text-slate-950' : 'text-slate-300 hover:text-slate-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </header>

        {view === 'games' ? (
          <Link
            href="/sports/showdown"
            className="showdown-banner group relative mt-4 block overflow-hidden rounded-2xl border border-amber-400/60 bg-gradient-to-r from-amber-600/25 via-slate-900 to-amber-600/25 px-12 py-5 text-center shadow-[0_0_30px_rgba(251,191,36,0.18)] transition hover:border-amber-300 hover:shadow-[0_0_40px_rgba(251,191,36,0.3)]"
          >
            <span aria-hidden="true" className="showdown-banner-shine pointer-events-none absolute inset-y-0 -left-1/3 w-1/3" />
            <span className="block text-xs font-semibold uppercase tracking-[0.3em] text-amber-300">Featured</span>
            <span className="mt-1 block text-3xl font-black uppercase italic tracking-tight sm:text-4xl">The Showdown</span>
            <span className="mt-1 block text-sm text-slate-300">Pick a side. Winners split the pool.</span>
            <span
              className="absolute right-5 top-1/2 -translate-y-1/2 text-2xl text-amber-300 transition group-hover:translate-x-1"
              aria-hidden="true"
            >
              →
            </span>
          </Link>
        ) : null}

        {view === 'leaderboard' ? (
          <div className="mt-6">
            <SportsLeaderboard token={token} playerId={playerId} />
          </div>
        ) : null}

        {view === 'bets' ? (
          <div className="mt-6">
            <MyBetsView
              bets={myBets}
              error={betsError}
              token={token}
              onBrowse={() => setView('games')}
              onCancelled={(next) => {
                setBalance(next);
                notifyBalanceChanged();
                loadMyBets();
              }}
            />
          </div>
        ) : null}

        {view === 'games' && listing && listing.sports.length > 0 ? (
          <nav aria-label="Filter games" className="mt-4 flex flex-wrap gap-2">
            <FilterSelect
              label="Sport"
              value={sport ?? ''}
              onChange={(value) => {
                setSport(value || null);
                setLeagueId(null);
              }}
            >
              <option value="">All sports</option>
              {listing.sports.map((name) => (
                <option key={name} value={name}>
                  {SPORT_ICONS[name] ? `${SPORT_ICONS[name]} ` : ''}
                  {name}
                </option>
              ))}
            </FilterSelect>
            {visibleLeagues.length > 1 ? (
              <FilterSelect label="League" value={leagueId === null ? '' : String(leagueId)} onChange={(value) => setLeagueId(value ? Number(value) : null)}>
                <option value="">All leagues</option>
                {visibleLeagues.map((league) => (
                  <option key={league.id} value={league.id}>
                    {league.name}
                  </option>
                ))}
              </FilterSelect>
            ) : null}
            <FilterSelect label="Games" value={statusFilter} onChange={(value) => setStatusFilter(value as StatusFilter)}>
              <option value="current">Upcoming & live</option>
              <option value="finished">Finished{finishedCount > 0 ? ` (${finishedCount})` : ''}</option>
              <option value="all">All games</option>
            </FilterSelect>
          </nav>
        ) : null}

        <div className={`mt-5 grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start ${view === 'games' ? '' : 'hidden'}`}>
          <section aria-label="Games" className="space-y-8">
            {loadError ? (
              <p className="rounded-xl border border-red-800 bg-red-950/60 p-4 text-sm text-red-200">{loadError}</p>
            ) : null}

            {!listing && !loadError ? <p className="text-slate-400">Loading games…</p> : null}

            {listing && days.length === 0 ? (
              <div className="rounded-3xl border border-slate-800 bg-slate-900/80 p-8 text-center">
                <p className="text-lg font-medium">{statusFilter === 'finished' ? 'No finished games yet' : 'No games right now'}</p>
                <p className="mt-2 text-sm text-slate-400">Odds update a few times a day. Check back soon.</p>
                {statusFilter === 'current' && finishedCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => setStatusFilter('finished')}
                    className="mt-4 rounded-full border border-slate-700 px-4 py-1.5 text-sm text-slate-300 hover:border-slate-500"
                  >
                    See {finishedCount} finished {finishedCount === 1 ? 'game' : 'games'}
                  </button>
                ) : null}
              </div>
            ) : null}

            {days.map(([day, events]) => (
              <div key={day}>
                <h2 className="mb-3 flex items-baseline gap-2 text-sm font-black uppercase italic tracking-wide text-slate-300">
                  {day}
                  <span className="text-xs font-normal normal-case tracking-normal text-slate-500">
                    {events.length} {events.length === 1 ? 'game' : 'games'}
                  </span>
                </h2>
                <div className="space-y-3">
                  {events.map((event) => (
                    <EventCard
                      key={event.id}
                      event={event}
                      selectedOptionIds={selectedOptionIds}
                      onSelect={pickOutcome}
                      suggestion={suggestions[event.id]}
                      onSuggest={askForSuggestion}
                    />
                  ))}
                </div>
              </div>
            ))}
          </section>

          <aside
            aria-label="Bet slip"
            className={`${slipOpen ? 'fixed inset-x-0 bottom-0 z-20 max-h-[75vh] overflow-y-auto px-3 pb-3' : 'hidden'} lg:sticky lg:top-20 lg:block lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto lg:overscroll-contain lg:rounded-3xl lg:p-0`}
          >
            {slipMode === 'parlay' ? (
              <ParlaySlip
                legs={parlayLegs}
                modeSwitch={modeSwitch}
                balance={balance}
                token={token}
                message={slipMessage}
                onMessage={setSlipMessage}
                onBalance={(next) => {
                  setBalance(next);
                  notifyBalanceChanged();
                }}
                onOddsChanged={(changes) =>
                  setParlayLegs((current) =>
                    current.map((leg) => {
                      const change = changes.find((c) => c.optionId === leg.optionId);
                      return change ? { ...leg, option: { ...leg.option, decimalOdds: change.currentOdds } } : leg;
                    }),
                  )
                }
                onRefresh={loadEvents}
                onPlaced={loadMyBets}
                onCelebrate={setPlacedBet}
                onRemove={(optionId) => {
                  setParlayLegs((current) => removeLeg(current, optionId));
                  setSlipMessage(null);
                }}
                onClear={() => {
                  setParlayLegs([]);
                  setSlipMessage(null);
                }}
              />
            ) : (
              <BetSlip
                selection={selection}
                modeSwitch={modeSwitch}
                balance={balance}
                token={token}
                message={slipMessage}
                onMessage={setSlipMessage}
                onBalance={(next) => {
                  setBalance(next);
                  notifyBalanceChanged();
                }}
                onOddsChanged={(odds) =>
                  setSelection((current) =>
                    current ? { ...current, option: { ...current.option, decimalOdds: odds } } : current,
                  )
                }
                onRefresh={loadEvents}
                onPlaced={loadMyBets}
                onCelebrate={setPlacedBet}
                onClear={() => {
                  setSelection(null);
                  setSlipMessage(null);
                }}
              />
            )}
          </aside>
        </div>
      </div>

      <LogoNotice />

      {placedBet ? <BetPlacedStamp bet={placedBet} onDone={clearPlacedBet} /> : null}

      {myBets && myBets.unseen.length + myBets.showdowns.unseen.length + myBets.parlays.unseen.length > 0 ? (
        <ResultsModal
          items={[
            ...myBets.showdowns.unseen.map(fromShowdown),
            ...myBets.parlays.unseen.map(fromParlay),
            ...myBets.unseen.map(fromWager),
          ]}
          onClose={dismissResults}
        />
      ) : null}
    </main>
  );
}
