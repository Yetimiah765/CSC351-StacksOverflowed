'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import BackToHome from '../../components/BackToHome';
import BioEditor from '../../components/profile/BioEditor';
import CosmeticsSection from '../../components/profile/CosmeticsSection';
import CharacterSection from '../../components/profile/CharacterSection';
import DeleteAccountDialog from '../../components/profile/DeleteAccountDialog';
import PasswordEditor, { type PasswordChange } from '../../components/profile/PasswordEditor';
import ProfileField from '../../components/profile/ProfileField';
import ProfilePhoto from '../../components/profile/ProfilePhoto';
import StatsSection, { type PlayerStats } from '../../components/profile/StatsSection';
import TextFieldEditor from '../../components/profile/TextFieldEditor';
import { notifyAppearanceChanged, notifyBalanceChanged } from '../../lib/balanceEvents';
import { deleteAccount } from '../../lib/deleteAccount';
import { askToWalkOut, logOut } from '../../lib/logOut';
import { publicProfilePath } from '../../lib/publicProfile';
import type { Cosmetic, CosmeticCategory } from '../../lib/cosmetics';
import { forgetPlayerToken, forgetRefusedLogin, getPlayerToken } from '../../lib/playerToken';

interface Profile {
  playerId: number;
  firstName: string;
  lastName: string;
  username: string | null;
  bio: string | null;
  balance: number;
  profilePhotoDataUrl: string | null;
}

// The fields PATCH /api/profile edits, one pop-up each.
type EditableField = 'firstName' | 'lastName' | 'username' | 'bio';
// The password has its own route (Change Password, UR-113), not PATCH, and
// deleting the account its own pop-up (UR-106).
type Editing = EditableField | 'password' | 'deleteAccount';

const NAME_HINT = 'Letters, spaces, apostrophes, and hyphens.';
// SRS-112.4, SRS-112.6, SRS-112.7.
const USERNAME_HINT =
  '6-10 letters and numbers. You can change it once every 24 hours, and your old username stays reserved for 24 hours.';

// The player's own profile (UR-111): photo and Log out, names, username and
// password, the bio, cosmetics, and game statistics (SRS-111.2).
export default function ProfilePage() {
  const router = useRouter();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [editing, setEditing] = useState<Editing | null>(null);
  // The player's cosmetics (UR-119, UR-120), loaded after the profile.
  const [cosmetics, setCosmetics] = useState<{ owned: Cosmetic[]; equipped: Partial<Record<CosmeticCategory, number>> } | null>(null);
  const [cosmeticsError, setCosmeticsError] = useState('');
  // Money won and lost (UR-117, UR-118), loaded after the profile.
  const [stats, setStats] = useState<PlayerStats | null>(null);
  const [statsError, setStatsError] = useState('');

  // A one-line confirmation, e.g. after a password change, which otherwise
  // shows nothing new on the page.
  const [notice, setNotice] = useState('');

  const [loggingOut, setLoggingOut] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [deletePassword, setDeletePassword] = useState('');
  // The poker table to leave before the account can be deleted (SRS-106.10).
  const [deleteTableKey, setDeleteTableKey] = useState<string | null>(null);

  useEffect(() => {
    const stored = getPlayerToken();
    setToken(stored);
    // SRS-111.3: guests are redirected to log in.
    if (!stored) {
      router.replace('/login');
      return;
    }
    fetchProfile(stored);
  }, []);

  async function fetchProfile(playerToken: string) {
    setLoading(true);
    const res = await fetch('/api/profile', {
      headers: { Authorization: `Bearer ${playerToken}` },
    });
    // The session ended elsewhere (a newer login, SRS-103.5), so this
    // browser is no longer logged in.
    if (res.status === 401) {
      forgetRefusedLogin();
      router.replace('/login');
      return;
    }
    const data = await res.json();
    setLoading(false);
    if (!res.ok) {
      setError(data.error || 'Failed to load profile.');
      return;
    }
    setProfile(data.profile);
    fetchCosmetics(playerToken);
    fetchStats(playerToken);
  }

  async function fetchCosmetics(playerToken: string) {
    try {
      const res = await fetch('/api/cosmetics', { headers: { Authorization: `Bearer ${playerToken}` } });
      const data = await res.json();
      if (!res.ok) {
        setCosmeticsError(data.error || 'Could not load your cosmetics.');
        return;
      }
      setCosmetics(data);
    } catch {
      setCosmeticsError('Could not load your cosmetics.');
    }
  }

  async function fetchStats(playerToken: string) {
    try {
      const res = await fetch('/api/profile/stats', { headers: { Authorization: `Bearer ${playerToken}` } });
      const data = await res.json();
      if (!res.ok) {
        setStatsError(data.error || 'Could not load your statistics.');
        return;
      }
      setStats(data);
    } catch {
      setStatsError('Could not load your statistics.');
    }
  }

  // SRS-120.4 / SRS-120.5: equips one of the player's cosmetics. Returns an
  // error message, or null once equipped.
  async function equipCosmetic(cosmetic: Cosmetic): Promise<string | null> {
    if (!token) return 'You are not logged in.';
    try {
      const res = await fetch('/api/cosmetics/equip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ cosmeticId: cosmetic.cosmeticId }),
      });
      const data = await res.json();
      if (!res.ok) return data.error || 'Could not equip that cosmetic.';
      setCosmetics((previous) => (previous ? { ...previous, equipped: { ...previous.equipped, [data.category]: data.cosmeticId } } : previous));
      if (data.category === 'Profile Outline') notifyAppearanceChanged();
      return null;
    } catch {
      return 'Could not equip that cosmetic. Please try again.';
    }
  }

  // Saves one field from its pop-up. Returns an error message for the pop-up
  // to show, or null once saved, which also closes it.
  async function saveField(field: EditableField, value: string): Promise<string | null> {
    if (!token) return 'You are not logged in.';
    try {
      const res = await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ [field]: value }),
      });
      const data = await res.json();
      if (!res.ok) return data.error || 'Could not save your changes.';
      setProfile(data.profile);
      setEditing(null);
      return null;
    } catch {
      return 'Could not save your changes. Please try again.';
    }
  }

  // Opening any pop-up clears the last confirmation.
  useEffect(() => {
    if (editing) setNotice('');
  }, [editing]);

  // Change Password (UR-113). Returns an error message for the pop-up to
  // show, or null once changed, which also closes it.
  async function changePassword(change: PasswordChange): Promise<string | null> {
    if (!token) return 'You are not logged in.';
    try {
      const res = await fetch('/api/profile/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(change),
      });
      const data = await res.json();
      if (!res.ok) return data.error || 'Could not change your password.';
      setEditing(null);
      setNotice('Your password has been changed.');
      return null;
    } catch {
      return 'Could not change your password. Please try again.';
    }
  }

  // SRS-105.1: logOut() ends the session on the server and in this browser.
  // Then the home page shows them leaving the casino (SRS-105.6).
  async function handleLogout() {
    setLoggingOut(true);
    await logOut();
    askToWalkOut();
    router.push('/');
  }

  // SRS-106.1: the account is deleted only from its confirmation pop-up.
  // Its sessions went with it, so the player is logged out here as with Log
  // out, and the home page shows them leaving the casino (SRS-105.6).
  async function confirmDeletion() {
    if (!token) return;
    setDeleting(true);
    setDeleteError('');
    setDeleteTableKey(null);
    const result = await deleteAccount(token, deletePassword);
    if (!result.ok) {
      setDeleting(false);
      if (result.expired) {
        forgetRefusedLogin();
        router.replace('/login');
        return;
      }
      setDeleteError(result.error);
      setDeleteTableKey(result.tableKey ?? null);
      return;
    }
    forgetPlayerToken();
    notifyBalanceChanged();
    askToWalkOut();
    router.push('/');
  }

  // Guests stay on this view until the redirect to /login completes.
  if (loading) {
    return (
      <main className="min-h-page bg-slate-950 text-slate-100 flex items-center justify-center">
        <p className="text-slate-400">Loading…</p>
      </main>
    );
  }

  return (
    <main className="min-h-page bg-slate-950 px-6 py-12 text-slate-100">
      <div className="mx-auto w-full max-w-4xl space-y-6">
        {/* SRS-111.4: the way back to the casino floor. */}
        <BackToHome />
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-3xl font-semibold">Your profile</h1>
          {/* What other players see (UR-121). */}
          {profile ? (
            <Link
              href={publicProfilePath(profile.playerId)}
              className="text-sm text-slate-400 underline-offset-2 hover:text-emerald-200 hover:underline"
            >
              View your public profile
            </Link>
          ) : null}
        </div>

        {/* SRS-NFR-109: always on the page, with only the message coming
            and going, so a screen reader reads each one (VoiceOver with Safari
            often misses a live region that arrives with its text). */}
        <div role="alert">{error ? <p className="rounded-xl border border-red-800 bg-red-900/30 p-3 text-sm text-red-300">{error}</p> : null}</div>
        <div role="status">
          {notice ? <p className="rounded-xl border border-emerald-800 bg-emerald-900/30 p-3 text-sm text-emerald-200">{notice}</p> : null}
        </div>

        {profile ? (
          <>
            <section className="rounded-3xl border border-slate-800 bg-slate-900/90 p-6 shadow-2xl shadow-black/30 sm:p-8">
              <div className="flex flex-col gap-8 sm:flex-row">
                {/* Photo, with Log out underneath */}
                <div className="flex flex-col items-center gap-3 sm:w-44 sm:shrink-0">
                  <ProfilePhoto
                    photoUrl={profile.profilePhotoDataUrl}
                    token={token}
                    outlineArtKey={
                      cosmetics?.owned.find((c) => c.cosmeticId === cosmetics.equipped['Profile Outline'])?.artKey ?? null
                    }
                    onChange={(photoUrl) =>
                      setProfile((previous) => (previous ? { ...previous, profilePhotoDataUrl: photoUrl } : previous))
                    }
                  />
                  <button
                    type="button"
                    onClick={handleLogout}
                    disabled={loggingOut}
                    className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-sm transition hover:border-red-400 hover:text-red-200 disabled:opacity-70"
                  >
                    {loggingOut ? 'Logging out…' : 'Log out'}
                  </button>
                </div>

                {/* Names on top, then username and password on one line */}
                <div className="grid flex-1 content-start gap-4 sm:grid-cols-2">
                  <ProfileField label="First name" value={profile.firstName} onEdit={() => setEditing('firstName')} />
                  <ProfileField label="Last name" value={profile.lastName} onEdit={() => setEditing('lastName')} />
                  <ProfileField label="Username" value={profile.username ?? ''} onEdit={() => setEditing('username')} />
                  <ProfileField label="Password" value="" secret onEdit={() => setEditing('password')} />
                </div>
              </div>

              {/* SRS-114.3: a new account shows an empty bio box. */}
              <div className="mt-6">
                <ProfileField label="Bio" value={profile.bio ?? ''} multiline onEdit={() => setEditing('bio')} />
              </div>
            </section>

            <CosmeticsSection
              owned={cosmetics?.owned ?? null}
              equipped={cosmetics?.equipped ?? {}}
              loadError={cosmeticsError}
              onEquip={equipCosmetic}
            />
            <CharacterSection />
            <StatsSection stats={stats} loadError={statsError} />

            {/* UR-106: deleting the account, apart at the bottom of the page. */}
            <section className="rounded-3xl border border-red-900/60 bg-slate-900/90 p-6 shadow-2xl shadow-black/30 sm:p-8">
              <h2 className="text-lg font-semibold">Delete account</h2>
              <p className="mt-1 text-sm text-slate-400">
                Permanently delete your account and everything in it. This can&apos;t be undone.
              </p>
              <button
                type="button"
                onClick={() => {
                  setDeleteError('');
                  setDeletePassword('');
                  setDeleteTableKey(null);
                  setEditing('deleteAccount');
                }}
                className="mt-4 rounded-xl border border-red-500/60 px-4 py-2 text-sm font-semibold text-red-200 transition hover:bg-red-500/10"
              >
                Delete account
              </button>
            </section>
          </>
        ) : (
          <p className="text-slate-300">Unable to load your profile.</p>
        )}
      </div>

      {editing === 'firstName' && profile ? (
        <TextFieldEditor
          title="Edit first name"
          label="First name"
          initialValue={profile.firstName}
          hint={NAME_HINT}
          onSave={(value) => saveField('firstName', value)}
          onCancel={() => setEditing(null)}
        />
      ) : null}
      {editing === 'lastName' && profile ? (
        <TextFieldEditor
          title="Edit last name"
          label="Last name"
          initialValue={profile.lastName}
          hint={NAME_HINT}
          onSave={(value) => saveField('lastName', value)}
          onCancel={() => setEditing(null)}
        />
      ) : null}
      {editing === 'username' && profile ? (
        <TextFieldEditor
          title="Edit username"
          label="Username"
          initialValue={profile.username ?? ''}
          hint={USERNAME_HINT}
          onSave={(value) => saveField('username', value)}
          onCancel={() => setEditing(null)}
        />
      ) : null}
      {editing === 'password' ? (
        <PasswordEditor onSave={changePassword} onCancel={() => setEditing(null)} />
      ) : null}
      {editing === 'deleteAccount' ? (
        <DeleteAccountDialog
          deleting={deleting}
          error={deleteError}
          confirmDisabled={!deletePassword}
          errorLink={
            // SRS-106.10: refused while seated at poker; the way to the table to leave.
            deleteTableKey ? (
              <Link
                href={`/poker/${deleteTableKey}`}
                className="text-sm font-semibold text-emerald-300 underline-offset-2 hover:text-emerald-200 hover:underline"
              >
                Go to your poker table
              </Link>
            ) : null
          }
          onConfirm={confirmDeletion}
          onCancel={() => setEditing(null)}
        >
          {/* SRS-106.2: the password is checked before anything is deleted. */}
          <label className="block text-sm text-slate-300">
            Enter your password to confirm
            <input
              type="password"
              autoComplete="current-password"
              value={deletePassword}
              onChange={(event) => setDeletePassword(event.target.value)}
              disabled={deleting}
              className="mt-2 w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-slate-100 outline-none focus:border-red-400"
            />
          </label>
        </DeleteAccountDialog>
      ) : null}
      {editing === 'bio' && profile ? (
        <BioEditor
          initialBio={profile.bio ?? ''}
          onSave={(value) => saveField('bio', value)}
          onCancel={() => setEditing(null)}
        />
      ) : null}
    </main>
  );
}
