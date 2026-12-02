import { readFileSync } from 'fs';
import { createRequire } from 'module';
import { join } from 'path';
import * as React from 'react';
import { createElement, type ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import DeleteAccountDialog from '../../components/profile/DeleteAccountDialog';
import EditDialog from '../../components/profile/EditDialog';
import PasswordEditor from '../../components/profile/PasswordEditor';

// SRS-NFR-109, from the VoiceOver pass (task #513). The login form showed
// that VoiceOver with Safari often says nothing about a live region that
// arrives with its text already in it, so the profile's messages go into
// regions that are always on the page: errors in its pop-ups (a taken
// username, a wrong password) had none at all. And its pop-ups give the focus
// back to the pencil that opened them, so a screen reader user isn't left at
// the top of the page.

// As in deleteAccountDialog.test.ts: the classic JSX transform calls the
// global React, and the project has no @types/react-dom.
(globalThis as { React?: typeof React }).React = React;
const { renderToStaticMarkup } = createRequire(__filename)('react-dom/server') as {
  renderToStaticMarkup: (element: ReactElement) => string;
};
const read = (path: string) => readFileSync(join(__dirname, '../..', path), 'utf8');
const noop = () => {};
const alertOf = (html: string) => /<div role="alert">(.*?)<\/div>/.exec(html)?.[1];

describe('Reading out the profile\'s messages (SRS-NFR-109)', () => {
  it('has each pop-up\'s error region there before any error, and puts the error in it', () => {
    const edit = (error: string) =>
      renderToStaticMarkup(createElement(EditDialog, { title: 'Edit username', saving: false, saveDisabled: false, error, onSave: noop, onCancel: noop, children: null }));
    expect(alertOf(edit(''))).toBe('');
    expect(alertOf(edit('That username is taken.'))).toMatch(/^<p [^>]*>That username is taken\.<\/p>$/);

    const remove = (error: string) => renderToStaticMarkup(createElement(DeleteAccountDialog, { deleting: false, error, onConfirm: noop, onCancel: noop }));
    expect(alertOf(remove(''))).toBe('');
    expect(alertOf(remove('Incorrect password.'))).toMatch(/^<p [^>]*>Incorrect password\.<\/p>$/);
  });

  it('has the password pop-up\'s "don\'t match" region there before the passwords differ', () => {
    const html = renderToStaticMarkup(createElement(PasswordEditor, { onSave: async () => null, onCancel: noop }));
    expect(html).toContain('<div role="status"></div>');
  });

  it('has the page\'s error and notice ("Your password has been changed.") regions always there', () => {
    const page = read('app/profile/page.tsx');
    expect(page).toMatch(/<div role="alert">\{error \? <p /);
    expect(page).toMatch(/<div role="status">\s*\{notice \? <p /);
  });

  it('has the photo menu\'s error region there while the menu is', () => {
    expect(read('components/profile/ProfilePhoto.tsx')).toMatch(/<div role="alert">\s*\{error \? <p /);
  });

  it('never brings a live region with its message', () => {
    for (const path of ['app/profile/page.tsx', 'components/profile/EditDialog.tsx', 'components/profile/DeleteAccountDialog.tsx', 'components/profile/PasswordEditor.tsx', 'components/profile/ProfilePhoto.tsx']) {
      expect(read(path), path).not.toMatch(/\? \(?\s*<[a-z]+ (role="(alert|status)"|aria-live="(polite|assertive)")/);
    }
  });
});

describe('The profile\'s pop-ups and the focus (SRS-NFR-109)', () => {
  it('give the focus back to what opened them, noted before the field inside takes it', () => {
    for (const path of ['components/profile/EditDialog.tsx', 'components/profile/DeleteAccountDialog.tsx']) {
      const source = read(path);
      // Read while drawing: children's effects (which focus their field) run before the dialog's own.
      expect(source, path).toContain("const opener = useRef(typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null));");
      expect(source, path).toMatch(/const back = opener\.current;[\s\S]*?return \(\) => back\?\.focus\(\);/);
    }
  });

  it('start the name and username pop-ups in their box', () => {
    expect(read('components/profile/TextFieldEditor.tsx')).toMatch(/inputRef\.current\?\.focus\(\);\s*inputRef\.current\?\.select\(\);/);
  });
});
