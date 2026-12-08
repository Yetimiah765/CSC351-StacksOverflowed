import { describe, expect, it } from 'vitest';
import { suggestMove, suggestionFee } from '../../lib/blackjackAdvice';

const all = { canDouble: true, canSplit: true };
const none = { canDouble: false, canSplit: false };

describe('suggestionFee (SRS-1001.1)', () => {
  it('is 10% of the bet', () => {
    expect(suggestionFee(50)).toBe(5);
    expect(suggestionFee(100)).toBe(10);
    expect(suggestionFee(10)).toBe(1);
    expect(suggestionFee(500)).toBe(50);
  });

  it('rounds up to whole coins', () => {
    expect(suggestionFee(25)).toBe(3);
    expect(suggestionFee(35)).toBe(4);
  });
});

describe('suggestMove (basic strategy)', () => {
  it('stands on hard 17 or more', () => {
    expect(suggestMove(['Ts', '7h'], 'Ad', all).move).toBe('stand');
    expect(suggestMove(['Ts', '9h'], '6d', all).move).toBe('stand');
  });

  it('stands on 13 - 16 against a weak dealer card and hits against a strong one', () => {
    expect(suggestMove(['Ts', '6h'], '6d', all).move).toBe('stand');
    expect(suggestMove(['Ts', '6h'], 'Kd', all).move).toBe('hit');
    expect(suggestMove(['Ts', '3h'], '2d', all).move).toBe('stand');
    expect(suggestMove(['Ts', '3h'], '7d', all).move).toBe('hit');
  });

  it('stands on 12 only against 4 - 6', () => {
    expect(suggestMove(['Ts', '2h'], '3d', all).move).toBe('hit');
    expect(suggestMove(['Ts', '2h'], '4d', all).move).toBe('stand');
    expect(suggestMove(['Ts', '2h'], '7d', all).move).toBe('hit');
  });

  it('doubles 11 except against an Ace, and 10 against 2 - 9', () => {
    expect(suggestMove(['5s', '6h'], 'Td', all).move).toBe('double');
    expect(suggestMove(['5s', '6h'], 'Ad', all).move).toBe('hit');
    expect(suggestMove(['4s', '6h'], '9d', all).move).toBe('double');
    expect(suggestMove(['4s', '6h'], 'Td', all).move).toBe('hit');
  });

  it('doubles 9 against 3 - 6 only', () => {
    expect(suggestMove(['4s', '5h'], '3d', all).move).toBe('double');
    expect(suggestMove(['4s', '5h'], '2d', all).move).toBe('hit');
  });

  it('hits instead of doubling when Double isn’t possible', () => {
    expect(suggestMove(['5s', '6h'], 'Td', none).move).toBe('hit');
    expect(suggestMove(['5s', '2c', '4h'], 'Td', none).move).toBe('hit');
  });

  it('plays soft hands by the chart', () => {
    expect(suggestMove(['As', '9h'], 'Td', all).move).toBe('stand');
    expect(suggestMove(['As', '7h'], '5d', all).move).toBe('double');
    expect(suggestMove(['As', '7h'], '5d', none).move).toBe('stand');
    expect(suggestMove(['As', '7h'], '8d', all).move).toBe('stand');
    expect(suggestMove(['As', '7h'], '9d', all).move).toBe('hit');
    expect(suggestMove(['As', '6h'], '3d', all).move).toBe('double');
    expect(suggestMove(['As', '2h'], '4d', all).move).toBe('hit');
    expect(suggestMove(['As', '2h'], '5d', all).move).toBe('double');
  });

  it('splits Aces and 8s always, never 10s or 5s', () => {
    expect(suggestMove(['As', 'Ah'], 'Td', all).move).toBe('split');
    expect(suggestMove(['8s', '8h'], 'Ad', all).move).toBe('split');
    expect(suggestMove(['Ks', 'Kh'], '6d', all).move).toBe('stand');
    expect(suggestMove(['5s', '5h'], '6d', all).move).toBe('double');
  });

  it('splits 9s except against 7, 10 and Ace', () => {
    expect(suggestMove(['9s', '9h'], '6d', all).move).toBe('split');
    expect(suggestMove(['9s', '9h'], '7d', all).move).toBe('stand');
    expect(suggestMove(['9s', '9h'], 'Ad', all).move).toBe('stand');
  });

  it('plays a pair as its total when Split isn’t possible', () => {
    expect(suggestMove(['8s', '8h'], 'Td', none).move).toBe('hit');
    expect(suggestMove(['8s', '8h'], '6d', none).move).toBe('stand');
  });

  it('never tells a hand of three or more cards to double or split', () => {
    expect(suggestMove(['2s', '3h', '6c'], '6d', none).move).toBe('hit');
  });

  it('always gives a short reason that names the move (SRS-1003.1)', () => {
    const ups = ['2d', '5d', '6d', '7d', '9d', 'Td', 'Ad'];
    const hands = [
      ['Ts', '6h'], ['Ts', '2h'], ['As', '7h'], ['As', '9h'], ['As', '2h'], ['8s', '8h'], ['As', 'Ah'],
      ['9s', '9h'], ['5s', '6h'], ['4s', '5h'], ['2s', '3h'], ['Ts', 'Kh'], ['2s', '3h', '6c'],
    ];
    const words = { hit: 'Hit', stand: 'Stand', double: 'Double', split: 'split' };
    for (const up of ups) {
      for (const cards of hands) {
        for (const options of [all, none]) {
          const { move, reason } = suggestMove(cards, up, options);
          expect(reason.length).toBeGreaterThan(20);
          expect(reason.length).toBeLessThan(160);
          expect(reason.toLowerCase()).toContain(words[move].toLowerCase());
        }
      }
    }
  });
});
