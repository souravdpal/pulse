"use client";

import { useEffect, useState } from "react";
import { trackEvent } from "@/lib/tracking/tracker";
import { notifyPlaylistsChanged } from "@/lib/playlists/events";

type Playlist = { id: string; name: string; trackCount?: number };

export function PlaylistPicker({ ytId, compact = false, createOnly = false, buttonText }: { ytId?: string; compact?: boolean; createOnly?: boolean; buttonText?: string }) {
  const [open, setOpen] = useState(false);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");

  async function load() {
    const response = await fetch("/api/playlists", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data?.error?.message ?? "Playlists could not be loaded.");
    setPlaylists(data.playlists ?? []);
  }

  useEffect(() => {
    if (!open) return;
    let active = true;
    void fetch("/api/playlists", { cache: "no-store" }).then(async (response) => {
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error?.message ?? "Playlists could not be loaded.");
      if (active) setPlaylists(data.playlists ?? []);
    }).catch((error) => { if (active) setMessage(error instanceof Error ? error.message : "Playlists could not be loaded."); });
    return () => { active = false; };
  }, [open]);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    const clean = name.trim();
    if (!clean || loading) return;
    setLoading(true); setMessage("");
    try {
      const response = await fetch("/api/playlists", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: clean }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error?.message ?? "Playlist could not be created.");
      notifyPlaylistsChanged();
      if (ytId) {
        const add = await fetch(`/api/playlists/${data.playlist.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ytId }) });
        if (!add.ok) throw new Error("Playlist created, but this song could not be added.");
        trackEvent({ type: "add_playlist", trackId: ytId, context: data.playlist.id });
        notifyPlaylistsChanged();
      }
      await load(); setName(""); setMessage(ytId ? "Playlist created and song added." : "Playlist created.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Playlist could not be created."); }
    finally { setLoading(false); }
  }

  async function addTo(playlist: Playlist) {
    if (!ytId || loading) return;
    setLoading(true); setMessage("");
    try {
      const response = await fetch(`/api/playlists/${playlist.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ytId }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error?.message ?? "Song could not be added.");
      if (!data.alreadyAdded) trackEvent({ type: "add_playlist", trackId: ytId, context: playlist.id });
      if (!data.alreadyAdded) notifyPlaylistsChanged();
      setMessage(data.alreadyAdded ? "This song is already in that playlist." : `Added to ${playlist.name}.`);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Song could not be added."); }
    finally { setLoading(false); }
  }

  return <div className={`playlist-picker ${compact ? "compact" : ""}`}>
    <button className={compact ? "playlist-add-icon" : "outline-button"} type="button" disabled={!ytId && !createOnly} aria-expanded={open} onClick={() => setOpen((value) => !value)}>{compact ? "＋" : buttonText ?? "Add to playlist"}</button>
    {open && <div className="playlist-picker-popover"><div className="playlist-picker-heading"><strong>{ytId ? "Save this song" : "Your playlists"}</strong><button type="button" aria-label="Close playlists" onClick={() => setOpen(false)}>×</button></div>
      {playlists.map((playlist) => <button type="button" className="playlist-picker-item" key={playlist.id} disabled={!ytId || loading} onClick={() => void addTo(playlist)}><span>♫</span><strong>{playlist.name}</strong>{typeof playlist.trackCount === "number" && <small>{playlist.trackCount}</small>}</button>)}
      {!playlists.length && <p className="playlist-picker-empty">Create a playlist to save songs for later.</p>}
      <form className="playlist-create-form" onSubmit={(event) => void create(event)}><input aria-label="New playlist name" placeholder="New playlist name" maxLength={60} value={name} onChange={(event) => setName(event.target.value)} /><button type="submit" disabled={!name.trim() || loading}>{loading ? "Saving…" : "Create"}</button></form>
      {message && <p className="playlist-picker-message" role="status">{message}</p>}
    </div>}
  </div>;
}
