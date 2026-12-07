"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { playerActions } from "@/lib/player/usePlayer";
import { highQualityArtwork, type Track } from "@/lib/music";
import { PlaylistPicker } from "@/components/playlist-picker";
import { HomeRecommendations } from "@/components/home-recommendations";
import { artistHref } from "@/lib/artist-url";
import { AiPlaylistStudio } from "@/components/ai-playlist-studio";
import { useAuthSession } from "@/components/auth-session-provider";
import { TrackContextMenu } from "@/components/track-context-menu";

type LibraryTrack = { id: string; ytId: string; title: string; artist: string; durationSec: number | null; cover: string };
type LibraryData = { liked: LibraryTrack[]; recent: LibraryTrack[]; playlists: { id: string; name: string; kind: string; cover?: string | null }[] };

function toTrack(track: LibraryTrack, index: number): Track {
  const duration = track.durationSec ?? 0;
  return { id: track.id, ytId: track.ytId, title: track.title, artist: track.artist, album: "YouTube Music", duration: `${Math.floor(duration / 60)}:${String(duration % 60).padStart(2, "0")}`, color: ["#829275", "#b78569", "#8783a1", "#c18e63"][index % 4], image: highQualityArtwork(track.cover, track.ytId) };
}

function TrackRows({ title, tracks, id }: { title: string; tracks: LibraryTrack[]; id: string }) {
  if (!tracks.length) return null;
  const queue = tracks.map(toTrack);
  return <section className="library-section" id={id}><div className="section-heading"><div><div className="eyebrow muted">YOUR ACTIVITY</div><h2>{title}</h2></div><div className="library-section-actions"><span>{tracks.length} {tracks.length === 1 ? "track" : "tracks"}</span><button className="outline-button" onClick={() => playerActions.playTrackAndOpen(queue[0], queue, 0)}>Play all</button></div></div><div className="track-list">{tracks.map((track, index) => <div className="track-row library-track-row" key={track.ytId}><span className="track-index">{String(index + 1).padStart(2, "0")}</span><span className="track-art" style={{ backgroundImage: `url(${highQualityArtwork(track.cover,track.ytId)})` }} /><span className="artist-track-copy"><button className="playlist-track-play" onClick={() => playerActions.playTrackAndOpen(queue[index], queue, index)}><strong>{track.title}</strong></button><Link className="recommend-artist" href={artistHref(track.artist)}>{track.artist}</Link></span><span className="track-duration">{track.durationSec ? `${Math.floor(track.durationSec / 60)}:${String(track.durationSec % 60).padStart(2, "0")}` : "—"}</span><TrackContextMenu track={queue[index]} /><span className="library-play-indicator">▶</span></div>)}</div></section>;
}

export default function LibraryPage() {
  const { user, loading: authLoading } = useAuthSession();
  const [data, setData] = useState<LibraryData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      setLoading(true);
      setData(null);
      setError("");
    });
    if (authLoading) return () => { active = false; };
    void fetch("/api/library", { cache: "no-store" }).then(async (response) => {
      const body = await response.json();
      if (!response.ok) throw new Error(body?.error?.message ?? "Your library is unavailable.");
      if (active) setData(body as LibraryData);
    }).catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Your library is unavailable."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [user?.id, authLoading]);
  return <div className="subpage"><div className="library-page-heading"><div><div className="eyebrow muted">YOUR COLLECTION</div><h1>Your library.</h1><p className="subpage-intro">Liked songs, recent plays, and playlists saved to your profile.</p></div><div className="library-heading-actions"><PlaylistPicker createOnly buttonText="Create playlist" /><Link className="filter-pill" href="/account">Account settings</Link></div></div><AiPlaylistStudio /><div className="library-toolbar"><div className="filter-pills"><a className="filter-pill selected" href="#liked">Liked songs <span>{data?.liked.length ?? "—"}</span></a><a className="filter-pill" href="#recent">Recent <span>{data?.recent.length ?? "—"}</span></a><a className="filter-pill" href="#playlists">Playlists <span>{data?.playlists.length ?? "—"}</span></a></div></div>{loading && <p className="search-message" role="status">Loading your library…</p>}{error && <p className="library-error" role="alert">{error}<button className="outline-button" onClick={() => window.location.reload()}>Try again</button><Link className="text-link" href="/account">Check account sync ↗</Link></p>}{data && <><TrackRows id="liked" title="Liked songs" tracks={data.liked} /><TrackRows id="recent" title="Recently played" tracks={data.recent} />{data.playlists.length > 0 && <section className="library-section" id="playlists"><div className="section-heading"><div><div className="eyebrow muted">YOUR COLLECTION</div><h2>Playlists</h2></div><span className="library-count">{data.playlists.length} playlists</span></div><div className="library-grid">{data.playlists.map((playlist) => <Link href={`/playlist/${encodeURIComponent(playlist.id)}`} className="library-card" key={playlist.id}><div className="library-cover" style={playlist.cover ? { backgroundImage: `url(${playlist.cover})` } : undefined}><span className="liked-heart">♫</span></div><strong>{playlist.name}</strong><span>{playlist.kind}</span></Link>)}</div></section>}{!data.liked.length && !data.recent.length && !data.playlists.length && <div className="recommend-empty"><strong>Your collection is ready for its first song.</strong><span>Search for music, like tracks, or make a playlist.</span><Link className="feature-cta" href="/search">Search YouTube Music <span>⌕</span></Link></div>}</>}<HomeRecommendations mode="discovery" /></div>;
}
