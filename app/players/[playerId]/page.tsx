'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import PublicProfileView from '../../../components/profile/PublicProfileView';
import { usePublicProfile } from '../../../components/profile/usePublicProfile';
import { PROFILE_NOT_OPEN, PROFILE_NOT_OPEN_TITLE } from '../../../lib/publicProfile';

// Another player's public profile (UR-121). Anyone can open it, guests
// included, while the player sits at a poker table, and you can always open
// your own (SRS-121.2, bug #1129); what it shows, and why, is in
// components/profile/PublicProfileView, which the window over the poker table
// uses too (SRS-121.14).
export default function PublicProfilePage() {
  const { playerId } = useParams<{ playerId: string }>();
  const { profile, status } = usePublicProfile(playerId);

  if (status === 'loading') {
    return (
      <main className="min-h-page bg-slate-950 text-slate-100 flex items-center justify-center">
        <p className="text-slate-400">Loading…</p>
      </main>
    );
  }

  if (status !== 'ready' || !profile) {
    return (
      <main className="min-h-page bg-slate-950 px-6 py-12 text-slate-100">
        <div className="mx-auto w-full max-w-4xl space-y-4">
          <h1 className="text-3xl font-semibold">{status === 'not-found' ? PROFILE_NOT_OPEN_TITLE : 'Profile unavailable'}</h1>
          <p className="text-slate-400">
            {status === 'not-found' ? PROFILE_NOT_OPEN : "This profile couldn't be loaded. Please try again."}
          </p>
          <Link href="/" className="inline-block text-sm text-emerald-300 underline-offset-2 hover:underline">
            Back to the home page
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-page bg-slate-950 px-6 py-12 text-slate-100">
      <div className="mx-auto w-full max-w-4xl space-y-6">
        <PublicProfileView profile={profile} />
      </div>
    </main>
  );
}
