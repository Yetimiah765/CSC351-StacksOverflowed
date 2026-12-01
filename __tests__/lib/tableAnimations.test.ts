import { describe, expect, it } from 'vitest';
import { boardHits, boardSlam, impactTime, showdownTimeline, type Slam } from '../../app/poker/tableAnimations';
import { PokerTable } from '../../lib/pokerTable';

// The timing behind the table's slam animations: what lands when, and which
// landings shake the table.

const showdown = (overrides: Partial<Parameters<typeof showdownTimeline>[0]> = {}) => ({
  reason: 'showdown' as const,
  ranOut: false,
  board: ['As', 'Kd', '7c', '2h', '9s'],
  shown: [{ seatNumber: 2 }, { seatNumber: 4 }],
  awards: [{ seatNumber: 4 }],
  ...overrides,
});

describe('board slams', () => {
  it('lands the flop one card after another, each street harder than the last', () => {
    expect([0, 1, 2].map((index) => boardSlam(index).power)).toEqual([1, 1, 1]);
    expect(boardSlam(3).power).toBe(2);
    expect(boardSlam(4).power).toBe(3);
    expect(impactTime(boardSlam(1))).toBeGreaterThan(impactTime(boardSlam(0)));
  });

  it('shakes the table once per new card, and flashes for the river', () => {
    expect(boardHits(0, 3)).toHaveLength(3);
    expect(boardHits(3, 4)).toEqual([expect.objectContaining({ flash: false })]);
    expect(boardHits(4, 5)).toEqual([expect.objectContaining({ flash: true })]);
    expect(boardHits(4, 5)[0]?.strength).toBeGreaterThan(boardHits(0, 1)[0]?.strength as number);
  });
});

describe('showdown timeline', () => {
  it('reveals hands one after another, the winner hardest, then pays out (SRS-6.5)', () => {
    const timeline = showdownTimeline(showdown(), 5);

    expect(timeline.reveal(1, 0).delay).toBeGreaterThan(timeline.reveal(0, 1).delay);
    expect(timeline.hits.map((hit) => hit.strength)).toEqual([4, 9]);
    expect(timeline.runout(4)).toBeNull();
    expect(timeline.winnerStart).toBeGreaterThan(impactTime(timeline.reveal(1, 1)));
  });

  it('after an all-in, reveals the hands first and then runs out the rest of the board street by street (SRS-6.4)', () => {
    const timeline = showdownTimeline(showdown({ ranOut: true }), 0);
    const lastReveal = impactTime(timeline.reveal(1, 1));
    const flop = [0, 1, 2].map((index) => timeline.runout(index));
    const turn = timeline.runout(3);
    const river = timeline.runout(4);

    expect(flop.every((slam) => slam && slam.delay > lastReveal)).toBe(true);
    expect(turn && flop[2] && turn.delay).toBeGreaterThan(flop[2]?.delay as number);
    expect(river && turn && river.delay).toBeGreaterThan(turn?.delay as number);
    expect(timeline.hits).toHaveLength(2 + 5);
    expect(timeline.winnerStart).toBeGreaterThan(impactTime(river as NonNullable<typeof river>));
  });

  it('reveals every hand before the turn and river when the all-in came on the flop (SRS-6.4)', () => {
    const timeline = showdownTimeline(showdown({ ranOut: true, shown: [{ seatNumber: 1 }, { seatNumber: 2 }, { seatNumber: 4 }] }), 3);
    const lastReveal = Math.max(...[0, 1, 2].map((hand) => impactTime(timeline.reveal(hand, 1))));

    expect([0, 1, 2].map((index) => timeline.runout(index))).toEqual([null, null, null]); // the flop was already out
    for (const index of [3, 4]) expect((timeline.runout(index) as Slam).delay).toBeGreaterThan(lastReveal);
  });

  it('only runs out the streets that were still to come', () => {
    const timeline = showdownTimeline(showdown({ ranOut: true }), 3);
    expect([0, 1, 2].map((index) => timeline.runout(index))).toEqual([null, null, null]);
    expect(timeline.runout(3)).not.toBeNull();
  });

  it('pays out straight away when everyone else folded', () => {
    const timeline = showdownTimeline(showdown({ reason: 'fold', shown: [], board: [] }), 0);
    expect(timeline.winnerStart).toBe(0);
    expect(timeline.hits).toEqual([]);
  });
});

describe('waiting for the action callout to pass', () => {
  it('holds a new street back by the wait', () => {
    expect(boardSlam(0, 1350).delay).toBe(boardSlam(0).delay + 1350);
    expect(boardSlam(2, 1350).delay).toBe(boardSlam(2).delay + 1350);
    expect(boardHits(0, 3, 1350).map((hit) => hit.at)).toEqual(boardHits(0, 3).map((hit) => hit.at + 1350));
  });

  it('holds the whole end of the hand back by the wait', () => {
    const now = showdownTimeline(showdown({ ranOut: true }), 0);
    const later = showdownTimeline(showdown({ ranOut: true }), 0, 1700);

    expect(later.reveal(0, 0).delay).toBe(now.reveal(0, 0).delay + 1700);
    expect(later.runout(4)?.delay).toBe((now.runout(4)?.delay as number) + 1700);
    expect(later.winnerStart).toBe(now.winnerStart + 1700);
    expect(later.hits.map((hit) => hit.at)).toEqual(now.hits.map((hit) => hit.at + 1700));
  });

  it('pays out after the fold callout when everyone else folded', () => {
    expect(showdownTimeline(showdown({ reason: 'fold', shown: [], board: [] }), 0, 1500).winnerStart).toBe(1500);
  });
});

describe('showdown reveal order on the table page (SRS-6.5)', () => {
  // Plays a three-handed hand to showdown (button 1, SB 2, BB 3), checking
  // every street except the river, where `riverBettor` bets (or nobody does).
  function showdownResult(riverBettor: number | null) {
    const table = new PokerTable('table-1', 6, 10, 5);
    [1, 2, 3].forEach((n) => table.join(`player-${n}`, `P${n}`, 1000, null, n));
    table.startHand(() => 0);
    const act = (n: number, move: Parameters<PokerTable['act']>[1], amount?: number) =>
      expect(table.act(`player-${n}`, move, amount)).toEqual({ ok: true });
    act(1, 'call');
    act(2, 'call');
    act(3, 'check');
    for (let street = 0; street < 2; street++) [2, 3, 1].forEach((n) => act(n, 'check'));
    if (riverBettor === null) {
      [2, 3, 1].forEach((n) => act(n, 'check'));
    } else {
      const order = [2, 3, 1];
      const at = order.indexOf(riverBettor);
      order.slice(0, at).forEach((n) => act(n, 'check'));
      act(riverBettor, 'bet', 20);
      [...order.slice(at + 1), ...order.slice(0, at)].forEach((n) => act(n, 'call'));
    }
    return table.getState().lastHandResult!;
  }

  // When each seat's cards land, the way the page works it out: by the
  // seat's place in the engine's reveal order (shown.findIndex).
  function revealTimes(result: ReturnType<typeof showdownResult>) {
    const timeline = showdownTimeline(result, 5);
    return Object.fromEntries(
      [1, 2, 3].map((n) => [n, timeline.reveal(result.shown.findIndex((hand) => hand.seatNumber === n), 0).delay])
    );
  }

  it('shows the last river bettor first, then the rest clockwise', () => {
    const result = showdownResult(3);
    expect(result.shown.map((hand) => hand.seatNumber)).toEqual([3, 1, 2]);

    const at = revealTimes(result);
    expect(at[3]).toBeLessThan(at[1]);
    expect(at[1]).toBeLessThan(at[2]);
  });

  it('with no bet on the river, starts with the first player clockwise of the button', () => {
    const result = showdownResult(null);
    expect(result.shown.map((hand) => hand.seatNumber)).toEqual([2, 3, 1]);

    const at = revealTimes(result);
    expect(at[2]).toBeLessThan(at[3]);
    expect(at[3]).toBeLessThan(at[1]);
  });
});
