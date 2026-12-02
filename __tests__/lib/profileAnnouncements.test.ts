import { readFileSync } from 'fs';
import { createRequire } from 'module';
import { join } from 'path';
import * as React from 'react';
import { createElement, type ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import DeleteAccountDialog from '../../components/profile/DeleteAccountDialog';
import EditDialog from '../../components/profile/EditDialog';
import PasswordEditor from '../../components/profile/PasswordEditor';
import { makeInertAround } from '../../components/useModalDialog';

// SRS-NFR-109, from the VoiceOver pass (task #513). On the profile page,
// messages went unread: some had no live region at all, others arrived with
// their own (which VoiceOver in Safari often skips), and inside the pop-ups,
// marked aria-modal, VoiceOver skipped even a live region that was always
// there (the bio's word count). So:
// - the page's messages sit in live regions that are always there;
// - a pop-up's failed save or refused deletion puts the focus on its message;
// - "don't match" and the word count stay live, and also describe their box,
//   so they're read on coming back to it;
// - the pop-ups aren't aria-modal: the page around them is made inert, and
//   the focus goes back to their pencil when they close.

// As in deleteAccountDialog.test.ts: the classic JSX transform calls the
// global React, and the project has no @types/react-dom.
(globalThis as { React?: typeof React }).React = React;
const { renderToStaticMarkup } = createRequire(__filename)('react-dom/server') as {
  renderToStaticMarkup: (element: ReactElement) => string;
};
const read = (path: string) => readFileSync(join(__dirname, '../..', path), 'utf8');
const noop = () => {};
const DIALOGS = ['components/profile/EditDialog.tsx', 'components/profile/DeleteAccountDialog.tsx'];

describe('Reading out the profile\'s messages (SRS-NFR-109)', () => {
  it('has the page\'s error and notice ("Your password has been changed.") regions always there', () => {
    const page = read('app/profile/page.tsx');
    expect(page).toMatch(/<div role="alert">\{error \? <p /);
    expect(page).toMatch(/<div role="status">\s*\{notice \? <p /);
  });

  it('has the photo menu\'s error region there while the menu is', () => {
    expect(read('components/profile/ProfilePhoto.tsx')).toMatch(/<div role="alert">\s*\{error \? <p /);
  });

  it('puts the focus on a pop-up\'s error once the save or deletion has failed', () => {
    const edit = renderToStaticMarkup(
      createElement(EditDialog, { title: 'Edit username', saving: false, saveDisabled: false, error: 'That username is taken.', onSave: noop, onCancel: noop, children: null })
    );
    expect(edit).toMatch(/<p tabindex="-1"[^>]*>That username is taken\.<\/p>/);
    const remove = renderToStaticMarkup(createElement(DeleteAccountDialog, { deleting: false, error: 'Incorrect password.', onConfirm: noop, onCancel: noop }));
    expect(remove).toMatch(/<p tabindex="-1"[^>]*>Incorrect password\.<\/p>/);
    for (const path of DIALOGS) {
      // Each time a new failure comes back (the busy flag clears), not while busy.
      expect(read(path), path).toMatch(/if \(error && !(saving|deleting)\) errorBox\.current\?\.focus\(\);\s*\}, \[error, (saving|deleting)\]\);/);
    }
  });

  it('keeps "don\'t match" live, and has it describe the confirmation box', () => {
    const html = renderToStaticMarkup(createElement(PasswordEditor, { onSave: async () => null, onCancel: noop }));
    expect(html).toContain('<div role="status"></div>');
    const source = read('components/profile/PasswordEditor.tsx');
    expect(source).toContain('aria-describedby={mismatch ? ids.mismatch : undefined}');
    expect(source).toMatch(/<p id=\{ids\.mismatch\}[^>]*>\s*The new passwords don&apos;t match\./);
  });

  it('has the bio\'s word count describe the bio box as well as being live', () => {
    const source = read('components/profile/BioEditor.tsx');
    expect(source).toContain('aria-describedby="bio-word-count"');
    expect(source).toMatch(/id="bio-word-count"\s*aria-live="polite"/);
  });

  it('never brings a live region with its message', () => {
    for (const path of ['app/profile/page.tsx', ...DIALOGS, 'components/profile/PasswordEditor.tsx', 'components/profile/ProfilePhoto.tsx']) {
      expect(read(path), path).not.toMatch(/\? \(?\s*<[a-z]+ (role="(alert|status)"|aria-live="(polite|assertive)")/);
    }
  });
});

describe('The profile\'s pop-ups and the focus (SRS-NFR-109)', () => {
  it('are not aria-modal, and make the page around them inert instead', () => {
    for (const path of DIALOGS) {
      const source = read(path);
      expect(source, path).not.toMatch(/aria-modal=/);
      expect(source, path).toContain('useModalDialog(dialog);');
      expect(source, path).toMatch(/ref=\{dialog\}\s*role="dialog"/);
    }
  });

  // A tiny stand-in for the page: just what makeInertAround reads.
  type Fake = { name: string; inert: boolean; parentElement: Fake | null; children: Fake[] };
  const el = (name: string, children: Fake[] = []): Fake => {
    const made: Fake = { name, inert: false, parentElement: null, children };
    for (const child of children) child.parentElement = made;
    return made;
  };

  it('makes inert everything beside the way up to <body>, and only that', () => {
    const dialog = el('dialog');
    const main = el('main', [el('back button'), el('profile'), dialog]);
    const body = el('body', [el('nav bar'), el('session expiry'), main]);
    const warning = el('already inert');
    warning.inert = true;
    body.children.push(warning);
    warning.parentElement = body;

    const changed = makeInertAround(dialog as unknown as Element, body as unknown as Element);

    expect(changed.map((e) => (e as unknown as Fake).name)).toEqual(['back button', 'profile', 'nav bar', 'session expiry']);
    // The way up stays usable, or the pop-up would be inert too.
    expect([dialog.inert, main.inert, body.inert]).toEqual([false, false, false]);
    // Something already inert isn't taken over, so closing won't undo another pop-up's work.
    expect(changed).not.toContain(warning);
  });

  it('undoes it before giving the focus back, since an inert pencil can\'t take it', () => {
    const source = read('components/useModalDialog.ts');
    // ...and only a moment later, once Safari has caught up, or VoiceOver
    // highlights the pencil without saying it (found on the shop's Spin).
    expect(source).toMatch(/for \(const element of madeInert\) element\.inert = false;[\s\S]*?window\.setTimeout\(\(\) => \{[\s\S]*?back\.focus\(\);\s*\}, RETURN_FOCUS_DELAY_MS\);/);
    // What opened it is noted while drawing, before the field inside takes the focus.
    expect(source).toContain("const opener = useRef(typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null));");
  });

  it('keep the focus on Save or Delete while it works, marked busy rather than disabled', () => {
    const saving = renderToStaticMarkup(
      createElement(EditDialog, { title: 'Edit username', saving: true, saveDisabled: false, error: '', onSave: noop, onCancel: noop, children: null })
    );
    expect(saving).toMatch(/<button type="submit" aria-disabled="true"[^>]*>Saving…<\/button>/);
    const deleting = renderToStaticMarkup(createElement(DeleteAccountDialog, { deleting: true, error: '', onConfirm: noop, onCancel: noop }));
    expect(deleting).toMatch(/<button type="submit" aria-disabled="true"[^>]*>Deleting…<\/button>/);
    // A busy button does nothing: the forms ignore it.
    expect(read('components/profile/EditDialog.tsx')).toContain('if (!saveDisabled && !saving) onSave();');
    expect(read('components/profile/DeleteAccountDialog.tsx')).toContain('if (!confirmDisabled && !deleting) onConfirm();');
  });

  it('start the name and username pop-ups in their box', () => {
    expect(read('components/profile/TextFieldEditor.tsx')).toMatch(/inputRef\.current\?\.focus\(\);\s*inputRef\.current\?\.select\(\);/);
  });
});
