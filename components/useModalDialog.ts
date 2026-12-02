'use client';

import { useEffect, useRef, type RefObject } from 'react';

// SRS-NFR-109: what the profile's and the shop's pop-ups do for keyboard and screen reader
// users. Found in the VoiceOver pass (task #513): messages inside a pop-up
// marked aria-modal ("don't match", the bio's word count, a save's error)
// went unread in Safari, while the same messages outside one were read. So
// the pop-ups aren't marked aria-modal; instead everything around them is
// made inert while one is open, which keeps the focus and the screen reader
// in it just the same.
//
// `dialog` is the pop-up's outermost element. Going up from it to <body>,
// every element beside the way is made inert (its ancestors can't be, since
// inert would cover the pop-up too). Something added later, like the login
// expiry warning (SRS-105.8), isn't, so it can still be answered.

// How long a closing pop-up waits before giving the focus back (see below).
export const RETURN_FOCUS_DELAY_MS = 100;

// Where a closing pop-up is giving the focus back to, until it has: a pop-up
// that replaces it (the reveal after the confirmation) goes back there too.
let handingBackTo: HTMLElement | null = null;

export function useModalDialog(dialog: RefObject<HTMLElement>) {
  // What opened it (a pencil, a Buy button), read as it first draws, before a field inside
  // takes the focus.
  const opener = useRef(typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null));

  useEffect(() => {
    const self = dialog.current;
    const back = returnTarget(opener.current, handingBackTo ?? (document.activeElement as HTMLElement | null), self);
    const madeInert = makeInertAround(self, document.body);
    return () => {
      // The page first (an inert element can't take the focus), then, a
      // moment later, the focus back to what opened the pop-up, so the player
      // carries on from there. Not at once: Safari rebuilds what VoiceOver
      // sees of the page once it's no longer inert, and VoiceOver highlighted
      // a button focused before that but didn't say it (the VoiceOver pass).
      for (const element of madeInert) element.inert = false;
      if (!back) return;
      handingBackTo = back;
      window.setTimeout(() => {
        if (handingBackTo === back) handingBackTo = null;
        // Does nothing if another pop-up has made it inert meanwhile.
        back.focus();
      }, RETURN_FOCUS_DELAY_MS);
    };
  }, [dialog]);
}

/**
 * Makes inert every element beside the way from `node` up to `top`, leaving
 * alone any already inert, and returns the ones it changed, to undo.
 */
export function makeInertAround(node: Element | null, top: Element): HTMLElement[] {
  const madeInert: HTMLElement[] = [];
  for (let at = node; at && at !== top; at = at.parentElement) {
    for (const beside of Array.from(at.parentElement?.children ?? [])) {
      // Only HTML elements can be inert (an SVG one can't).
      if (beside !== at && 'inert' in beside && !(beside as HTMLElement).inert) {
        (beside as HTMLElement).inert = true;
        madeInert.push(beside as HTMLElement);
      }
    }
  }
  return madeInert;
}

/**
 * Where the focus goes back to when a pop-up closes: what opened it, or, if
 * that's gone from the page by the time the pop-up is up, where the pop-up it
 * replaced is giving the focus back to (or wherever the focus is), unless
 * that's inside the pop-up itself.
 */
export function returnTarget(opener: HTMLElement | null, focused: HTMLElement | null, self: HTMLElement | null): HTMLElement | null {
  if (opener?.isConnected) return opener;
  return focused && !self?.contains(focused) ? focused : null;
}
