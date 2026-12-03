// SRS-NFR-109: what a screen reader hears on the casino floor and in the
// lobby. The prompts there (the help box at the top left, "Order a drink" at
// the bar, "Opening Blackjack…") come and go as the player walks, with nothing
// focused, so CasinoFloor reads them out through one live region that's
// always on the page. These are its words: what to press is spelled out, and
// nothing ticks, since a countdown in it would be read out every second.

/** A help box in words: its title, its text, then what to press. */
export function helpBoxSpeech(title: string, text: string, action: string): string {
  return [`${title}.`, text, action].filter(Boolean).join(' ');
}

/** On a bar stool, as the buttons at the bottom of the view say it. */
export function barSpeech({ cutOff, drinking }: { cutOff: boolean; drinking: boolean }): string {
  if (cutOff) return "At the bar. The bartender's cut you off for now. Walk to get up.";
  if (drinking) return 'At the bar, having a drink.';
  return 'At the bar. Press Space to order a drink, or walk to get up.';
}

/** After today's wish, in place of the countdown to the next (it's midnight Eastern, SRS-129.2). */
export const NEXT_WISH_SPEECH = 'Your next wish is after midnight, Eastern time.';
