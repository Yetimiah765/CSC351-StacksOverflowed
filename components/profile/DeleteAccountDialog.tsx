'use client';

import { useEffect, useId, useRef } from 'react';
import { useModalDialog } from '../useModalDialog';

// SRS-106.1: the confirmation shown before an account is deleted. Nothing is
// deleted until the player presses Delete my account here; Cancel and Escape
// close it and leave the account as it was. Cancel has the focus to start
// with, so Enter alone doesn't delete anything.
export default function DeleteAccountDialog({
  deleting,
  error,
  confirmDisabled = false,
  errorLink,
  onConfirm,
  onCancel,
  children,
}: {
  deleting: boolean;
  error: string;
  confirmDisabled?: boolean;
  // What to do about the error, shown under it, e.g. the poker table to leave (SRS-106.10).
  errorLink?: React.ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
  children?: React.ReactNode;
}) {
  const titleId = useId();
  const cancelButton = useRef<HTMLButtonElement>(null);
  // SRS-NFR-109: the page behind is inert while it's open, and the focus
  // goes back to the button that opened it when it closes.
  const dialog = useRef<HTMLDivElement>(null);
  useModalDialog(dialog);

  useEffect(() => {
    cancelButton.current?.focus();
  }, []);

  // SRS-NFR-109: a refusal (a wrong password, a seat at a poker table) puts
  // the focus on its message, so a screen reader reads it.
  const errorBox = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error && !deleting) errorBox.current?.focus();
  }, [error, deleting]);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !deleting) onCancel();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [deleting, onCancel]);

  return (
    <div
      ref={dialog}
      role="dialog"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 px-6 backdrop-blur-sm"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!confirmDisabled && !deleting) onConfirm();
        }}
        className="w-full max-w-xl rounded-3xl border border-red-500/50 bg-slate-900 p-6 shadow-2xl shadow-black/50"
      >
        <h2 id={titleId} className="text-xl font-semibold text-red-200">
          Delete your account?
        </h2>
        <p className="mt-3 text-sm leading-relaxed text-slate-300">
          This permanently deletes your account and everything in it: your coins, cosmetics, statistics, game history
          and username. It can&apos;t be undone, and there&apos;s no way to get the account back.
        </p>

        {children ? <div className="mt-4">{children}</div> : null}

        {error ? (
          <p ref={errorBox} tabIndex={-1} className="mt-4 rounded-xl border border-red-800 bg-red-950/60 p-3 text-sm text-red-200">
            {error}
          </p>
        ) : null}
        {error && errorLink ? <div className="mt-3">{errorLink}</div> : null}

        <div className="mt-6 flex justify-end gap-3">
          <button
            ref={cancelButton}
            type="button"
            onClick={onCancel}
            disabled={deleting}
            className="rounded-xl border border-slate-700 bg-slate-800 px-5 py-2 text-sm transition hover:border-slate-500 disabled:opacity-50"
          >
            Cancel
          </button>
          {/* While deleting it's only marked busy (aria-disabled; the form
              ignores it), not disabled: disabling the button that has the
              focus drops the focus, and VoiceOver then sometimes talked over
              "Incorrect password." (SRS-NFR-109). */}
          <button
            type="submit"
            disabled={confirmDisabled}
            aria-disabled={deleting || undefined}
            className="rounded-xl bg-red-500 px-5 py-2 text-sm font-semibold text-white transition hover:bg-red-400 disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-wait aria-disabled:opacity-50"
          >
            {deleting ? 'Deleting…' : 'Delete my account'}
          </button>
        </div>
      </form>
    </div>
  );
}
