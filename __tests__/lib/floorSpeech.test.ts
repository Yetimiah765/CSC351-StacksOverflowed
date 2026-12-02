import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import { NEXT_WISH_SPEECH, barSpeech, helpBoxSpeech } from '../../lib/floorSpeech';

// SRS-NFR-109, found in the VoiceOver pass (task #513): walking up to the
// check-in kiosk showed its help box but VoiceOver said nothing. The lobby's
// and the floor's prompts come and go with nothing focused, so CasinoFloor
// reads them out through one live region that's always on the page.

const floor = readFileSync(join(__dirname, '../../components/casinoFloor/CasinoFloor.tsx'), 'utf8');

describe('Reading out the casino floor\'s prompts (SRS-NFR-109)', () => {
  it('says a help box\'s title, its text and what to press', () => {
    expect(helpBoxSpeech('Check-in kiosk', 'Sign up, or log in if you already have an account, to play the games.', 'Press Space to check in.')).toBe(
      'Check-in kiosk. Sign up, or log in if you already have an account, to play the games. Press Space to check in.'
    );
    // After a wish there's nothing left to press.
    expect(helpBoxSpeech('Wishing fountain', 'No luck this time.', '')).toBe('Wishing fountain. No luck this time.');
  });

  it('says what a seat at the bar offers, as its buttons do', () => {
    expect(barSpeech({ cutOff: false, drinking: false })).toBe('At the bar. Press Space to order a drink, or walk to get up.');
    expect(barSpeech({ cutOff: false, drinking: true })).toBe('At the bar, having a drink.');
    expect(barSpeech({ cutOff: true, drinking: false })).toBe("At the bar. The bartender's cut you off for now. Walk to get up.");
  });

  it('says when the next wish is without a ticking countdown, which would be read every second', () => {
    expect(NEXT_WISH_SPEECH).not.toMatch(/\d/);
    const spoken = floor.slice(floor.indexOf('const spoken = '), floor.indexOf(';', floor.indexOf('const spoken = ')));
    expect(spoken).not.toMatch(/formatCountdown|clock/);
  });

  it('keeps the announcer on the page all the time, fed by what is showing', () => {
    expect(floor).toMatch(/\) : null\}\s*<div role="status" className="sr-only">\s*\{spoken\}\s*<\/div>/);
    // One help box, drawn from the same description that's spoken...
    expect(floor.match(/\{help \? \(/g)).toHaveLength(1);
    expect(floor).toContain('helpBoxSpeech(help.title, help.text, help.say)');
    // ...and every help box says what to press in words.
    const boxes = floor.match(/help = \{[\s\S]*?\n {4}\};/g) ?? [];
    expect(boxes).toHaveLength(6);
    for (const box of boxes) expect(box).toMatch(/\n {6}say: /);
    // No other live region that arrives with its text.
    expect(floor).not.toContain('aria-live');
  });

  it('keeps the Games menu\'s arrow out of its name', () => {
    expect(floor).toMatch(/<span aria-hidden="true" className="inline-block transition group-open:rotate-180">\s*▾\s*<\/span>/);
  });
});
