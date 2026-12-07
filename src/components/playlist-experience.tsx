"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { playerActions } from "@/lib/player/usePlayer";
import { highQualityArtwork, type Track } from "@/lib/music";
import { notifyPlaylistsChanged } from "@/lib/playlists/events";

type PlaylistTrack = { id: string; ytId: string; title: string; artist: string; durationSec: number | null; cover: string };
type Playlist = { id: string; name: string; kind: string };

function asTrack(track: PlaylistTrack): Track {
  const seconds = track.durationSec ?? 0;
  return { id: track.id, ytId: track.ytId, title: track.title, artist: track.artist, album: "Pulse playlist", duration: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`, color: "#829275", image: highQualityArtwork(track.cover, track.ytId) };
}

export function PlaylistExperience({ id }: { id: string }) {
  const [playlist, setPlaylist] = useState<Playlist | null>(null);
  const [tracks, setTracks] = useState<PlaylistTrack[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const refresh = useCallback(async () => {
    setError("");
    try {
      const response = await fetch(`/api/playlists/${encodeURIComponent(id)}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error?.message ?? "This playlist could not be loaded.");
      setPlaylist(data.playlist); setTracks(data.tracks ?? []);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "This playlist could not be loaded."); }
    finally { setLoading(false); }
  }, [id]);
  useEffect(() => { queueMicrotask(() => { void refresh(); }); }, [refresh]);

  async function remove(track: PlaylistTrack) {
    const response = await fetch(`/api/playlists/${encodeURIComponent(id)}`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ytId: track.ytId }) });
    const data = await response.json();
    if (!response.ok) { setError(data?.error?.message ?? "This song could not be removed."); return; }
    setTracks((current) => current.filter((item) => item.ytId !== track.ytId));
    notifyPlaylistsChanged();
  }

  const queue = tracks.map(asTrack);
  return <div className="playlist-experience"><section className="playlist-hero"><div className="playlist-art"><span>♫</span></div><div><div className="eyebrow muted">YOUR PLAYLIST · {tracks.length} TRACKS</div><h1>{playlist?.name ?? "Playlist"}</h1><p>A collection made for the songs you want to keep close.</p><div className="playlist-actions"><button className="feature-cta" disabled={!queue.length} onClick={() => playerActions.playTrack(queue[0], queue, 0, "playlist")}>Play playlist <span>▶</span></button><Link className="outline-button" href="/search">Add songs from search <span>↗</span></Link></div></div></section>{loading && <p className="search-message" role="status">Loading your songs…</p>}{error && <p className="search-message" role="alert">{error}</p>}{tracks.length ? <div className="track-list playlist-track-list">{tracks.map((track, index) => <div className="track-row playlist-row" key={track.ytId}><span className="track-index">{String(index + 1).padStart(2, "0")}</span><span className="track-art" style={{ backgroundImage: `url(${highQualityArtwork(track.cover, track.ytId)})` }} /><button className="playlist-track-play" onClick={() => playerActions.playTrack(queue[index], queue, index, "playlist")}><strong>{track.title}</strong><span>{track.artist}</span></button><span className="track-duration">{track.durationSec ? `${Math.floor(track.durationSec / 60)}:${String(track.durationSec % 60).padStart(2, "0")}` : "—"}</span><button className="playlist-remove" aria-label={`Remove ${track.title}`} onClick={() => void remove(track)}>×</button></div>)}</div> : !loading && !error ? <div className="recommend-empty"><strong>This playlist is ready for your songs.</strong><span>Search for music and add it to this playlist.</span><Link className="feature-cta" href="/search">Find music <span>⌕</span></Link></div> : null}</div>;
}
