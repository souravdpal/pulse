"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { playerActions } from "@/lib/player/usePlayer";
import { highQualityArtwork, type Track } from "@/lib/music";
import { useAuthSession } from "@/components/auth-session-provider";
import { notifyPlaylistsChanged } from "@/lib/playlists/events";
import { artistHref } from "@/lib/artist-url";
import { TrackContextMenu } from "@/components/track-context-menu";

type RecommendedTrack = { id: string; ytId: string; title: string; artist: string; durationSec: number | null; cover: string; reason?: string; score?: number; genre?: string | null };
type Shelf = { id: string; title: string; description?: string; items: RecommendedTrack[] };
type FeedArtist = { id: string; name: string; channelId?: string; image?: string; reason?: string };
type FeedData = { shelves: Shelf[]; recent: RecommendedTrack[]; liked: RecommendedTrack[]; artists: FeedArtist[] };

function readHiddenSet() {
  try {
    return new Set<string>([
      ...JSON.parse(localStorage.getItem("pulse:hidden-recommendations") ?? "[]"),
      ...JSON.parse(localStorage.getItem("pulse:less-like-recommendations") ?? "[]"),
    ]);
  } catch {
    return new Set<string>();
  }
}

function asTrack(item: RecommendedTrack, index: number): Track {
  const seconds = item.durationSec ?? 0;
  return { id: item.id, ytId: item.ytId, title: item.title, artist: item.artist, album: item.genre ?? "YouTube Music", duration: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`, color: ["#829275", "#b78569", "#8783a1", "#c18e63"][index % 4], image: highQualityArtwork(item.cover, item.ytId) };
}

function RecommendedPlaylistCard({ shelf }: { shelf: Shelf }) {
  const items = shelf.items.slice(0, 20);
  const queue = items.map(asTrack);
  const [saving, setSaving] = useState(false);
  const [savedHref, setSavedHref] = useState("");
  const [saveError, setSaveError] = useState("");
  async function saveMix() {
    if (saving || !items.length) return;
    setSaving(true); setSaveError("");
    try {
      const response = await fetch("/api/playlists", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: shelf.title, ytIds: items.map((item) => item.ytId) }) });
      const data = await response.json();
      if (!response.ok || !data?.playlist?.id) throw new Error(data?.error?.message ?? "This mix could not be saved.");
      setSavedHref(`/playlist/${encodeURIComponent(data.playlist.id)}`);
      notifyPlaylistsChanged();
    } catch (error) { setSaveError(error instanceof Error ? error.message : "This mix could not be saved."); }
    finally { setSaving(false); }
  }
  return <article className="recommended-playlist-card">
    <div className="recommended-playlist-art" aria-hidden="true" style={items[0] ? { backgroundImage: `linear-gradient(180deg, transparent 45%, #09090b88), url(${highQualityArtwork(items[0].cover, items[0].ytId)})` } : undefined}>
      <button type="button" aria-label={`Play ${shelf.title}`} disabled={!queue.length} onClick={() => playerActions.playTrackAndOpen(queue[0], queue, 0, "playlist")}>▶</button>
    </div>
    <div className="recommended-playlist-copy">
      <span className="eyebrow muted">PULSE MIX · {items.length} SONGS</span>
      <strong title={shelf.title}>{shelf.title}</strong>
      <p>{shelf.description || "A playlist picked for your listening."}</p>
    </div>
    <div className="recommended-playlist-actions">
      {savedHref ? <Link className="outline-button" href={savedHref}>Open playlist ↗</Link> : <button className="outline-button" type="button" disabled={saving || !items.length} onClick={() => void saveMix()}>{saving ? "Saving…" : "Save playlist"}</button>}
      {saveError && <small role="status">{saveError}</small>}
    </div>
  </article>;
}

function RecommendationShelf({ shelf }: { shelf: Shelf }) {
  const queue = shelf.items.map(asTrack);
  return <section className="section-block recommendation-shelf"><div className="section-heading"><div><div className="eyebrow muted">{shelf.id === "recent" ? "PICK UP WHERE YOU LEFT OFF" : shelf.id === "discover" ? "A STARTING POINT" : "YOUR LISTENING, YOUR MIX"}</div><h2>{shelf.title}</h2>{shelf.description && <p className="mix-description">{shelf.description}</p>}</div></div><div className="recommend-grid">{shelf.items.map((item, index) => <article className="recommend-card" key={`${shelf.id}-${item.ytId}`}><button className="recommend-play" aria-label={`Play ${item.title}`} onClick={() => { try { const key = "pulse:hidden-recommendations"; const old = JSON.parse(localStorage.getItem(key) ?? "[]"); localStorage.setItem(key, JSON.stringify([...new Set([...old, item.ytId])].slice(-500))); } catch { /* The current page still filters the played track. */ } playerActions.playTrackAndOpen(queue[index], queue, index); window.dispatchEvent(new CustomEvent("pulse:recommendation-played", { detail: item.ytId })); }}><span className="recommend-cover" style={{ backgroundImage: `url(${highQualityArtwork(item.cover,item.ytId)})` }}><i>▶</i></span><strong>{item.title}</strong></button><Link className="recommend-artist" href={artistHref(item.artist)}>{item.artist}</Link><em>{item.reason ?? "From your listening"}</em><TrackContextMenu track={queue[index]} /></article>)}</div></section>;
}

function ArtistRecommendationShelf({ artists }: { artists: FeedArtist[] }) {
  if (!artists.length) return null;
  return <section className="section-block artist-recommendation-shelf"><div className="section-heading"><div><div className="eyebrow muted">ARTISTS TO EXPLORE</div><h2>More voices for your rotation</h2></div></div><div className="artist-recommendation-row">{artists.map((artist) => <Link href={artistHref(artist.name, artist.channelId)} className="artist-recommendation" key={artist.channelId || artist.id}><span style={artist.image ? { backgroundImage: `url(${artist.image})` } : undefined}>♫</span><strong>{artist.name}</strong><small>{artist.reason ?? "Artist"}</small></Link>)}</div></section>;
}

export function HomeRecommendations({ mode = "home" }: { mode?: "home" | "discovery" }) {
  const { user, loading: authLoading } = useAuthSession();
  const [feed, setFeed] = useState<FeedData>({ shelves: [], recent: [], liked: [], artists: [] });
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const requestId = useRef(0);
  useEffect(() => {
    let active = true;
    let lastRefreshAt = 0;
    queueMicrotask(() => {
      if (!active) return;
      setLoading(true);
      setFeed({ shelves: [], recent: [], liked: [], artists: [] });
      setMessage("");
    });
    if (authLoading) return () => { active = false; };
    const refresh = (force = false) => {
      if (document.visibilityState === "hidden") return;
      if (!force && Date.now() - lastRefreshAt < 30_000) return;
      lastRefreshAt = Date.now();
      const version = ++requestId.current;
      const hour = new Date().getHours();
      const requests = [fetch(`/api/recommend?mode=home&fresh=${Date.now()}&hour=${hour}`, { cache: "no-store" }).then(async (response) => { const body = await response.json(); if (!response.ok) throw new Error(body?.error?.message ?? "Recommendations are warming up."); return body; })];
      if (mode === "home") requests.push(fetch("/api/library", { cache: "no-store" }).then(async (response) => { const body = await response.json(); if (!response.ok) throw new Error(body?.error?.message ?? "Listening history is not available yet."); return body; }));
      void Promise.allSettled(requests).then((results) => {
        if (!active || version !== requestId.current) return;
        const hidden = readHiddenSet();
        const recommendations = results[0];
        if (recommendations.status === "fulfilled") {
          setFeed((current) => ({
            ...current,
            shelves: (recommendations.value.shelves ?? [])
              .map((shelf: Shelf) => ({ ...shelf, items: shelf.items.filter((item) => !hidden.has(item.ytId)) }))
              .filter((shelf: Shelf) => shelf.items.length > 0),
            artists: recommendations.value.artists ?? [],
          }));
          setMessage("");
        } else {
          setMessage(recommendations.reason instanceof Error ? recommendations.reason.message : "Recommendations are warming up.");
        }
        const library = results[1];
        if (library?.status === "fulfilled") {
          setFeed((current) => ({
            ...current,
            recent: (library.value.recent ?? [])
              .filter((item: RecommendedTrack) => !hidden.has(item.ytId))
              .map((item: RecommendedTrack) => ({ ...item, reason: "Recently played" })),
            liked: (library.value.liked ?? [])
              .filter((item: RecommendedTrack) => !hidden.has(item.ytId))
              .map((item: RecommendedTrack) => ({ ...item, reason: "Saved in your library" })),
          }));
        }
      }).finally(() => { if (active && version === requestId.current) setLoading(false); });
    };
    refresh(true);
    const interval = window.setInterval(() => refresh(true), 3 * 60_000);
    const onVisible = () => { if (document.visibilityState === "visible") refresh(); };
    const onListeningUpdated = () => refresh(true);
    const removeTrackFromFeed = (ytId?: string) => {
      if (!ytId) return;
      setFeed((current) => ({
        ...current,
        shelves: current.shelves
          .map((shelf) => ({ ...shelf, items: shelf.items.filter((item) => item.ytId !== ytId) }))
          .filter((shelf) => shelf.items.length > 0),
        recent: current.recent.filter((item) => item.ytId !== ytId),
        liked: current.liked.filter((item) => item.ytId !== ytId),
      }));
    };
    const hidePlayed = (event: Event) => removeTrackFromFeed((event as CustomEvent<string>).detail);
    const onRecommendationFeedback = (event: Event) => removeTrackFromFeed((event as CustomEvent<{ ytId?: string }>).detail?.ytId);
    window.addEventListener("pulse:listening-updated", onListeningUpdated);
    window.addEventListener("pulse:recommendation-played", hidePlayed);
    window.addEventListener("pulse:recommendation-feedback", onRecommendationFeedback);
    document.addEventListener("visibilitychange", onVisible);
    return () => { active = false; window.clearInterval(interval); window.removeEventListener("pulse:listening-updated", onListeningUpdated); window.removeEventListener("pulse:recommendation-played", hidePlayed); window.removeEventListener("pulse:recommendation-feedback", onRecommendationFeedback); document.removeEventListener("visibilitychange", onVisible); };
  }, [mode, user?.id, authLoading]);

  if (loading) return <div className="feed-loading" role="status"><div /><div /><div /></div>;
  const activityShelves = mode === "home" ? [
    ...(feed.recent.length ? [{ id: "recent", title: "Your recent listens", items: feed.recent.slice(0, 8) }] : []),
    ...(feed.liked.length ? [{ id: "liked", title: "Back in your rotation", items: feed.liked.slice(0, 8) }] : []),
  ] : [];
  const shelves = [...activityShelves, ...feed.shelves];
  const playlistShelves = feed.shelves.filter((shelf) => shelf.items.length >= 3).slice(0, 3);
  return <div className={mode === "home" ? "home-feed" : "discovery-feed"}><ArtistRecommendationShelf artists={feed.artists} />{playlistShelves.length > 0 && <section className="section-block recommended-playlists"><div className="section-heading"><div><div className="eyebrow muted">MADE FOR YOUR LISTENING</div><h2>Playlists to try</h2></div><Link className="text-link" href="/library">Your library</Link></div><div className="recommended-playlist-list">{playlistShelves.map((shelf) => <RecommendedPlaylistCard key={shelf.id} shelf={shelf} />)}</div></section>}{shelves.map((shelf) => <RecommendationShelf key={shelf.id} shelf={shelf} />)}{message && shelves.length > 0 && <p className="feed-note">{message}</p>}{!shelves.length && <section className="recommend-empty"><strong>Your music feed is ready to learn your taste.</strong><span>Play a song or save a favorite. Pulse builds mixes from those choices.</span><Link className="feature-cta" href="/search">Find a song <span>⌕</span></Link></section>}</div>;
}

export function HomeBottomNote() {
  const { user, loading } = useAuthSession();
  return <section className="bottom-note"><span className="note-star">✳</span><div><strong>{loading ? "Making space for your music." : user ? `Your sound, ${user.displayName}.` : "Your library starts with a real search."}</strong><p>{loading ? "Your listening and saved tracks appear here." : user ? "Your listening history and recommendations are saved to your profile." : "Sign in to keep your listening and favorites across devices."}</p></div><Link href={user ? "/account" : "/auth/sign-in"}>{user ? "Your profile" : "Sign in"} <span>↗</span></Link></section>;
}
