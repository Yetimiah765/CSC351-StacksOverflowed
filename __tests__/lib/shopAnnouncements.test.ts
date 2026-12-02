import { readFileSync } from 'fs';
import { createRequire } from 'module';
import { join } from 'path';
import * as React from 'react';
import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { returnTarget } from '../../components/useModalDialog';

// SRS-NFR-109, from the VoiceOver pass (task #513), on the shop. Its three
// pop-ups (the Daily Login Box's slot machine, the purchase confirmation and
// the blind box reveal) had what the profile's had (profileAnnouncements.test.ts):
// aria-modal, inside which VoiceOver skipped what changed; their results only
// as live regions in there; buttons disabled while they had the focus. And
// the confirmation never took the focus at all. Each now uses
// useModalDialog(), puts the focus on its result or error, and only marks
// its busy buttons.

(globalThis as { React?: typeof React }).React = React;
const { renderToStaticMarkup } = createRequire(__filename)('react-dom/server') as {
  renderToStaticMarkup: (element: ReactElement) => string;
};
vi.mock('next/font/google', () => ({ Oswald: () => ({ className: 'font-oswald', style: { fontFamily: 'Oswald' } }) }));

const read = (path: string) => readFileSync(join(__dirname, '../..', path), 'utf8');
const POPUPS = ['components/SlotReveal.tsx', 'components/BlindBoxShop.tsx', 'components/cosmetics/BlindBoxReveal.tsx'];

describe('The shop\'s pop-ups and VoiceOver (SRS-NFR-109)', () => {
  it('are not aria-modal: the page around them is made inert instead', () => {
    for (const path of POPUPS) {
      const source = read(path);
      expect(source, path).not.toMatch(/aria-modal=/);
      expect(source, path).toContain('useModalDialog(dialog);');
      expect(source, path).toMatch(/ref=\{dialog\}\s*role="dialog"/);
    }
  });

  it('put the focus on the result once the reel stops, rather than leaving it to a live region', () => {
    for (const path of ['components/SlotReveal.tsx', 'components/cosmetics/BlindBoxReveal.tsx']) {
      const source = read(path);
      expect(source, path).toMatch(/if \(done\) resultRef\.current\?\.focus\(\);/);
      // One label for all of it: VoiceOver read only the first line of a result without one.
      expect(source, path).toMatch(/ref=\{resultRef\}\s*tabIndex=\{-1\}\s*role="group"\s*aria-label=/);
      expect(source, path).not.toContain('aria-live');
    }
  });

  it('keep the focus on a button while it works, marked rather than disabled', () => {
    const lever = read('components/SlotReveal.tsx');
    expect(lever).toContain('aria-disabled={pulled || undefined}');
    expect(lever).toMatch(/function pull\(\) \{\s*if \(pulled\) return;/);

    const spin = read('components/DailyLoginBox.tsx');
    expect(spin).toContain("aria-disabled={state.kind !== 'available' || opening || undefined}");
    expect(spin).toContain("if (!token || opening || state.kind !== 'available') return;");

    const shop = read('components/BlindBoxShop.tsx');
    expect(shop).toMatch(/if \(!buying\) onBuy\(\);\s*\}\}\s*aria-disabled=\{buying \|\| undefined\}/);

    const reveal = read('components/cosmetics/BlindBoxReveal.tsx');
    expect(reveal).toMatch(/if \(done && !buyAgain\?\.busy\) onClose\(\);/);
    expect(reveal).toContain('aria-disabled={!done || buyAgain?.busy || undefined}');
    expect(reveal).toMatch(/if \(!buyAgain\.busy\) buyAgain\.onClick\(\);/);
    expect(reveal).toContain('aria-disabled={buyAgain.busy || undefined}');
  });

  it('starts the reveal on Close, marked busy while the reel spins', async () => {
    const { default: BlindBoxReveal } = await import('../../components/cosmetics/BlindBoxReveal');
    const html = renderToStaticMarkup(
      createElement(BlindBoxReveal, {
        boxName: 'Spring Box',
        rewards: [{ cosmeticId: 1, category: 'Card', artKey: 'classic-navy' }],
        result: { cosmetic: { cosmeticId: 1, name: 'Classic Navy', category: 'Card', artKey: 'classic-navy', isHolographic: false }, wasDuplicate: false, refund: 0 },
        onClose: () => {},
      })
    );
    expect(html).toMatch(/<button type="button" aria-disabled="true"[^>]*>Opening…<\/button>/);
    expect(read('components/cosmetics/BlindBoxReveal.tsx')).toMatch(/useEffect\(\(\) => \{\s*closeButtonRef\.current\?\.focus\(\);\s*\}, \[\]\);/);
  });

  it('opens the confirmation on Cancel, reads its price with it, and puts the focus on a refusal', () => {
    const shop = read('components/BlindBoxShop.tsx');
    expect(shop).toMatch(/useEffect\(\(\) => \{\s*cancelButton\.current\?\.focus\(\);\s*\}, \[\]\);/);
    expect(shop).toContain('aria-describedby="confirm-box-text"');
    expect(shop).toMatch(/<div id="confirm-box-text">[\s\S]*?coins will come out of your balance/);
    expect(shop).toMatch(/if \(error && !buying\) errorBox\.current\?\.focus\(\);/);
    // And a refused Buy again in the reveal.
    expect(read('components/cosmetics/BlindBoxReveal.tsx')).toMatch(/if \(buyAgain\?\.error && !buyAgain\.busy\) buyErrorRef\.current\?\.focus\(\);/);
  });

  it('reads out a Daily Login Box error through a region that is always there', () => {
    expect(read('components/DailyLoginBox.tsx')).toMatch(/<div role="alert">\s*\{error \|\| loadError \? \(/);
  });
});

describe('What the results say (SRS-NFR-109)', () => {
  it('reads the Daily Login Box\'s whole result, not just "+N coins"', () => {
    expect(read('components/SlotReveal.tsx')).toContain("aria-label={`+${reward.toLocaleString('en-US')} coins. Added to your balance.`}");
  });

  it('reads a blind box\'s whole result, refund and all', () => {
    const reveal = read('components/cosmetics/BlindBoxReveal.tsx');
    expect(reveal).toContain("`Duplicate: you already own this one. +${result.refund.toLocaleString('en-US')} coins refunded.`");
    expect(reveal).toContain("'New! Added to your collection.'");
    expect(reveal).toContain("holographic ? 'Holographic!' : ''");
  });
});

describe('Where the focus goes when a pop-up closes (SRS-NFR-109)', () => {
  const el = (connected: boolean) => ({ isConnected: connected }) as unknown as HTMLElement;
  const popup = (inside: HTMLElement[] = []) => ({ contains: (node: HTMLElement) => inside.includes(node) }) as unknown as HTMLElement;

  it('goes back to what opened it', () => {
    const pencil = el(true);
    expect(returnTarget(pencil, el(true), popup())).toBe(pencil);
  });

  it('goes to where the closing pop-up put the focus, if what opened it has gone (the reveal after its confirmation, or after Buy again)', () => {
    const buyButtonInTheList = el(true);
    expect(returnTarget(el(false), buyButtonInTheList, popup())).toBe(buyButtonInTheList);
  });

  it('goes nowhere rather than into the pop-up itself', () => {
    const close = el(true);
    expect(returnTarget(el(false), close, popup([close]))).toBeNull();
    expect(returnTarget(null, null, popup())).toBeNull();
  });
});
