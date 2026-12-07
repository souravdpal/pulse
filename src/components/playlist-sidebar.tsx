"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuthSession } from "@/components/auth-session-provider";

type Playlist = { id: string; name: string; cover?: string | null; trackCount?: number };

export function PlaylistSidebar() {
  const { user, loading } = useAuthSession();
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [error, setError] = useState("");
  const requestVersion = useRef(0);

  const refresh = useCallback(async () => {
    const version = ++requestVersion.current;
    try {
      const response = await fetch("/api/playlists", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error?.message ?? "Playlists could not be loaded.");
      if (version === requestVersion.current) {
        setPlaylists(Array.isArray(data.playlists) ? data.playlists : []);
        setError("");
      }
    } catch (cause) {
      if (version === requestVersion.current) setError(cause instanceof Error ? cause.message : "Playlists could not be loaded.");
    }
  }, []);

  useEffect(() => {
    requestVersion.current += 1;
    const handleChange = () => void refresh();
    queueMicrotask(() => setPlaylists([]));
    if (!loading) queueMicrotask(handleChange);
    window.addEventListener("pulse:playlists-changed", handleChange);
    return () => window.removeEventListener("pulse:playlists-changed", handleChange);
  }, [refresh, user?.id, loading]);

  return <section className="sidebar-playlists" aria-label="Your playlists">
    <div className="side-label side-label-row">
      <span>YOUR PLAYLISTS</span>
      <Link href="/library" aria-label="Create a playlist" title="Create a playlist">＋</Link>
    </div>
    {error ? <p className="sidebar-playlist-error" role="status">{error}</p> : playlists.length ? <>
      <nav className="sidebar-playlist-list" aria-label="Playlist shortcuts">
        {playlists.slice(0, 6).map((playlist) => <Link className="sidebar-playlist-link" href={`/playlist/${encodeURIComponent(playlist.id)}`} key={playlist.id} title={playlist.name}>
          <span className="sidebar-playlist-cover" style={playlist.cover ? { backgroundImage: `url(${playlist.cover})` } : undefined} aria-hidden="true"><span>♫</span></span>
          <span className="sidebar-playlist-copy"><strong>{playlist.name}</strong><small>{playlist.trackCount === 1 ? "1 song" : `${playlist.trackCount ?? 0} songs`}</small></span>
          <span className="sidebar-playlist-pin" aria-hidden="true">✦</span>
        </Link>)}
      </nav>
      <Link className="sidebar-playlist-view-all" href="/library#playlists">View all playlists ↗</Link>
    </> : <Link className="sidebar-playlist-empty" href="/library">Save a mix and it’ll appear here.</Link>}
  </section>;
}
