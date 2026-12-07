"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { AccountSignOut } from "@/components/account-sign-out";
import { useAuthSession } from "@/components/auth-session-provider";

type Preference = { autoplay: boolean; allowLongMixes: boolean; showExplicit: boolean; updatedAt?: string };
type Profile = {
  stats: { likedSongs: number; tracksPlayed: number; playlistCount: number; listeningHoursWeek: number };
  topArtists: { name: string; plays: number }[];
  topGenres: { genre: string; score: number }[];
  settings: Preference;
  lastSyncedAt: string | null;
};

function initials(name: string) { return name.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "P"; }
function syncLabel(value: string | null) {
  if (!value) return "Your listening data will appear after your first play.";
  const elapsed = Math.max(0, Date.now() - Date.parse(value));
  if (elapsed < 60_000) return "Synced just now";
  if (elapsed < 3_600_000) return `Last synced ${Math.floor(elapsed / 60_000)} min ago`;
  return `Last synced ${new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(value))}`;
}

export function AccountDashboard({ name, email }: { name: string; email: string }) {
  const { user, loading: authLoading } = useAuthSession();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const requestVersion = useRef(0);
  const stat = (value: number | undefined) => loading ? "…" : error ? "—" : value ?? 0;

  const refresh = useCallback(async () => {
    const version = ++requestVersion.current;
    setError("");
    try {
      const response = await fetch("/api/profile", { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.error?.message ?? "Account data could not be loaded.");
      if (version === requestVersion.current && body.profile) setProfile(body.profile as Profile);
    } catch (cause) {
      if (version === requestVersion.current) setError(cause instanceof Error ? cause.message : "Account data could not be loaded.");
    } finally { if (version === requestVersion.current) setLoading(false); }
  }, []);

  useEffect(() => {
    requestVersion.current += 1;
    queueMicrotask(() => {
      setProfile(null);
      setLoading(true);
      setError("");
    });
    if (!authLoading) queueMicrotask(() => { void refresh(); });
  }, [refresh, user?.id, authLoading]);

  const displayName = user?.displayName ?? name;
  const displayEmail = user?.email ?? email;

  async function updatePreference<K extends keyof Preference>(key: K, value: Preference[K]) {
    const previous = profile?.settings;
    if (!profile || !previous) return;
    setProfile({ ...profile, settings: { ...previous, [key]: value } });
    setBusy(key);
    setNotice("");
    try {
      const response = await fetch("/api/settings", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ [key]: value }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.error?.message ?? "Setting could not be saved.");
      setProfile((current) => current ? { ...current, settings: body.settings } : current);
    } catch (cause) {
      setProfile((current) => current ? { ...current, settings: previous } : current);
      setNotice(cause instanceof Error ? cause.message : "Setting could not be saved.");
    } finally { setBusy(""); }
  }

  async function deleteHistory() {
    if (!window.confirm("Delete your liked songs, listening history, and recommendation signals? This cannot be undone.")) return;
    setBusy("delete");
    setNotice("");
    try {
      const response = await fetch("/api/profile", { method: "DELETE" });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.error?.message ?? "Listening history could not be deleted.");
      setNotice("Your listening history has been cleared.");
      await refresh();
    } catch (cause) { setNotice(cause instanceof Error ? cause.message : "Listening history could not be deleted."); }
    finally { setBusy(""); }
  }

  return <div className="account-dashboard">
    <section className="account-hero-card">
      <div className="account-avatar">{initials(displayName)}</div>
      <div className="account-hero-copy"><div className="eyebrow">YOUR ACCOUNT</div><h1>{displayName ? `Good to have you, ${displayName}.` : "Listening with you."}</h1><p>Your music, saved to one personal profile.</p></div>
      <span className="account-status"><i /> Signed in</span>
    </section>

    <section className="account-panel account-sync-row">
      <div><div className="eyebrow muted">LIBRARY SYNC</div><strong>{loading ? "Checking your profile…" : syncLabel(profile?.lastSyncedAt ?? null)}</strong><span>Your likes, playback position, and recommendations follow this account.</span></div>
      <button className="outline-button" disabled={loading} onClick={() => void refresh()}>{loading ? "Syncing…" : "Sync now"}</button>
    </section>

    {error && <p className="account-notice" role="alert">{error}</p>}
    {notice && <p className="account-notice" role="status">{notice}</p>}

    <section className="account-stat-grid" aria-label="Listening statistics">
      <article className="account-stat"><span>Listening this week</span><strong>{stat(profile?.stats.listeningHoursWeek)}<small> hr</small></strong><em>from your listening sessions</em></article>
      <article className="account-stat"><span>Tracks played</span><strong>{stat(profile?.stats.tracksPlayed)}</strong><em>songs in your history</em></article>
      <article className="account-stat"><span>Liked songs</span><strong>{stat(profile?.stats.likedSongs)}</strong><em>saved to your library</em></article>
      <article className="account-stat"><span>Playlists</span><strong>{stat(profile?.stats.playlistCount)}</strong><em>made for your sound</em></article>
    </section>

    <div className="account-detail-grid">
      <section className="account-panel">
        <div className="account-panel-heading"><div><div className="eyebrow muted">YOUR LISTENING PROFILE</div><h2>Your sound, so far</h2></div><Link href="/" className="text-link">Refresh your picks ↗</Link></div>
        <div className="taste-columns"><div><h3>Artists you return to</h3>{profile?.topArtists.length ? <ol className="taste-list">{profile.topArtists.map((artist, index) => <li key={artist.name}><span>{String(index + 1).padStart(2, "0")}</span><strong>{artist.name}</strong><small>{artist.plays} plays</small></li>)}</ol> : <p className="taste-empty">Play or like a few songs and your favorite artists will show here.</p>}</div><div><h3>Genres in your mix</h3>{profile?.topGenres.length ? <div className="genre-chips">{profile.topGenres.map((genre) => <span key={genre.genre}>{genre.genre}</span>)}</div> : <p className="taste-empty">Your genre mix will appear as your listening history grows.</p>}</div></div>
      </section>

      <section className="account-panel account-preferences">
        <div className="eyebrow muted">PLAYBACK PREFERENCES</div><h2>Make Pulse yours</h2>
        <label className="preference-row"><span><strong>Autoplay radio</strong><small>Continue with similar music when your queue ends.</small></span><input type="checkbox" checked={profile?.settings.autoplay ?? false} disabled={!profile || busy === "autoplay"} onChange={(event) => void updatePreference("autoplay", event.target.checked)} /></label>
        <label className="preference-row"><span><strong>Allow long mixes in autoplay</strong><small>Keep autoplay focused on regular-length songs by default.</small></span><input type="checkbox" checked={profile?.settings.allowLongMixes ?? false} disabled={!profile || busy === "allowLongMixes"} onChange={(event) => void updatePreference("allowLongMixes", event.target.checked)} /></label>
        <label className="preference-row"><span><strong>Show explicit songs</strong><small>Include tracks marked explicit in search and recommendations.</small></span><input type="checkbox" checked={profile?.settings.showExplicit ?? false} disabled={!profile || busy === "showExplicit"} onChange={(event) => void updatePreference("showExplicit", event.target.checked)} /></label>
      </section>
    </div>

    <section className="account-panel account-data-panel">
      <div><div className="eyebrow muted">ACCOUNT &amp; DATA</div><h2>Keep your library with you.</h2><p>{displayEmail}</p></div>
      <div className="account-data-actions"><a className="outline-button" href="/api/profile?export=1">Export my data</a><button className="outline-button danger-button" disabled={busy === "delete"} onClick={() => void deleteHistory()}>{busy === "delete" ? "Clearing…" : "Delete listening history"}</button><AccountSignOut /></div>
    </section>
  </div>;
}
