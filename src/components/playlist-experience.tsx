"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { playerActions } from "@/lib/player/usePlayer";
import { highQualityArtwork, type Track } from "@/lib/music";
import { notifyPlaylistsChanged } from "@/lib/playlists/events";
import { useAuthSession } from "@/components/auth-session-provider";
import { artistHref } from "@/lib/artist-url";
import { TrackContextMenu } from "@/components/track-context-menu";

type PlaylistTrack = { id: string; ytId: string; title: string; artist: string; durationSec: number | null; cover: string };
type Playlist = { id: string; name: string; kind: string; coverUrl: string | null; cover: string | null };
type Editor = "name" | "cover" | null;

function asTrack(track: PlaylistTrack): Track {
  const seconds = track.durationSec ?? 0;
  return { id: track.id, ytId: track.ytId, title: track.title, artist: track.artist, album: "Pulse playlist", duration: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`, color: "#829275", image: highQualityArtwork(track.cover, track.ytId) };
}

export function PlaylistExperience({ id }: { id: string }) {
  const router = useRouter();
  const { user, loading: authLoading } = useAuthSession();
  const [playlist, setPlaylist] = useState<Playlist | null>(null);
  const [tracks, setTracks] = useState<PlaylistTrack[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [curationNotice, setCurationNotice] = useState("");
  const [editor, setEditor] = useState<Editor>(null);
  const [draftName, setDraftName] = useState("");
  const [draftCover, setDraftCover] = useState("");
  const [saving, setSaving] = useState(false);
  const requestVersion = useRef(0);

  const refresh = useCallback(async () => {
    const version = ++requestVersion.current;
    setError("");
    try {
      const response = await fetch(`/api/playlists/${encodeURIComponent(id)}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error?.message ?? "This playlist could not be loaded.");
      if (version === requestVersion.current) { setPlaylist(data.playlist); setTracks(data.tracks ?? []); }
    } catch (cause) {
      if (version === requestVersion.current) setError(cause instanceof Error ? cause.message : "This playlist could not be loaded.");
    } finally { if (version === requestVersion.current) setLoading(false); }
  }, [id]);

  useEffect(() => {
    requestVersion.current += 1;
    queueMicrotask(() => { setPlaylist(null); setTracks([]); setLoading(true); });
    if (authLoading) return;
    queueMicrotask(() => { void refresh(); });
    try {
      const key = `pulse:playlist-curation:${id}`;
      const notice = window.sessionStorage.getItem(key);
      if (notice) { queueMicrotask(() => setCurationNotice(notice)); window.sessionStorage.removeItem(key); }
    } catch { /* The playlist remains usable when session storage is unavailable. */ }
  }, [id, refresh, user?.id, authLoading]);

  function openEditor(kind: Exclude<Editor, null>) {
    setDraftName(playlist?.name ?? "");
    setDraftCover(playlist?.coverUrl ?? "");
    setError("");
    setEditor(kind);
  }

  async function saveDetails(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !editor) return;
    setSaving(true); setError("");
    try {
      const body = editor === "name" ? { name: draftName } : { coverUrl: draftCover.trim() || null };
      const response = await fetch(`/api/playlists/${encodeURIComponent(id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error?.message ?? "Playlist changes could not be saved.");
      setPlaylist((current) => current ? { ...current, ...data.playlist } : data.playlist);
      setEditor(null);
      notifyPlaylistsChanged();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Playlist changes could not be saved."); }
    finally { setSaving(false); }
  }

  async function deletePlaylist() {
    if (!window.confirm(`Delete “${playlist?.name ?? "this playlist"}”? This cannot be undone.`)) return;
    setError("");
    try {
      const response = await fetch(`/api/playlists/${encodeURIComponent(id)}`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ deletePlaylist: true }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error?.message ?? "This playlist could not be deleted.");
      notifyPlaylistsChanged();
      router.push("/library#playlists");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "This playlist could not be deleted."); }
  }

  async function remove(track: PlaylistTrack) {
    const response = await fetch(`/api/playlists/${encodeURIComponent(id)}`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ytId: track.ytId }) });
    const data = await response.json();
    if (!response.ok) { setError(data?.error?.message ?? "This song could not be removed."); return; }
    setTracks((current) => current.filter((item) => item.ytId !== track.ytId));
    notifyPlaylistsChanged();
  }

  const queue = tracks.map(asTrack);
  return <div className="playlist-experience">
    <section className="playlist-hero">
      <div className="playlist-art" style={playlist?.cover ? { backgroundImage: `linear-gradient(#0002,#0002),url("${playlist.cover.replaceAll('"', "")}")` } : undefined}><span>♫</span></div>
      <div>
        <div className="eyebrow muted">YOUR PLAYLIST · {tracks.length} TRACKS</div>
        <h1>{playlist?.name ?? "Playlist"}</h1>
        <p>A collection made for the songs you want to keep close.</p>
        <div className="playlist-actions">
          <button className="feature-cta" disabled={!queue.length} onClick={() => playerActions.playTrackAndOpen(queue[0], queue, 0, "playlist")}>Play playlist <span>▶</span></button>
          <Link className="outline-button" href="/search">Add songs from search <span>↗</span></Link>
          <button className="outline-button" type="button" onClick={() => openEditor("name")}>Edit playlist</button>
          <button className="outline-button" type="button" onClick={() => openEditor("cover")}>Change cover</button>
          <button className="outline-button playlist-delete-action" type="button" onClick={() => void deletePlaylist()}>Delete playlist</button>
        </div>
      </div>
    </section>
    {curationNotice && <p className="search-message" role="status">{curationNotice}</p>}
    {loading && <p className="search-message" role="status">Loading your songs…</p>}
    {error && !editor && <p className="search-message" role="alert">{error}</p>}
    {tracks.length ? <div className="track-list playlist-track-list">{tracks.map((track, index) => <div className="track-row playlist-row" key={track.ytId}>
      <span className="track-index">{String(index + 1).padStart(2, "0")}</span>
      <span className="track-art" style={{ backgroundImage: `url(${highQualityArtwork(track.cover, track.ytId)})` }} />
      <span className="artist-track-copy"><button className="playlist-track-play" onClick={() => playerActions.playTrackAndOpen(queue[index], queue, index, "playlist")}><strong>{track.title}</strong></button><Link className="recommend-artist" href={artistHref(track.artist)}>{track.artist}</Link></span>
      <span className="track-duration">{track.durationSec ? `${Math.floor(track.durationSec / 60)}:${String(track.durationSec % 60).padStart(2, "0")}` : "—"}</span>
      <TrackContextMenu track={queue[index]} />
      <button className="playlist-remove" aria-label={`Remove ${track.title}`} onClick={() => void remove(track)}>×</button>
    </div>)}</div> : !loading && !error ? <div className="recommend-empty"><strong>This playlist is ready for your songs.</strong><span>Search for music and add it to this playlist.</span><Link className="feature-cta" href="/search">Find music <span>⌕</span></Link></div> : null}
    {editor && <div className="playlist-editor-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setEditor(null); }}>
      <form className="playlist-editor" role="dialog" aria-modal="true" aria-labelledby="playlist-editor-title" onSubmit={(event) => void saveDetails(event)}>
        <div className="playlist-editor-heading"><h2 id="playlist-editor-title">{editor === "name" ? "Edit playlist" : "Change cover"}</h2><button type="button" aria-label="Close" onClick={() => setEditor(null)}>×</button></div>
        {editor === "name" ? <label>Playlist name<input autoFocus maxLength={60} required value={draftName} onChange={(event) => setDraftName(event.target.value)} /></label> : <>
          <label>Paste an image URL<input autoFocus type="url" placeholder="https://…" value={draftCover} onChange={(event) => setDraftCover(event.target.value)} /></label>
          <label>Or choose a cover from a song<select value="" onChange={(event) => { const track = tracks.find((item) => item.ytId === event.target.value); if (track) setDraftCover(track.cover); }}><option value="">Choose a playlist song…</option>{tracks.map((track) => <option key={track.ytId} value={track.ytId}>{track.title} — {track.artist}</option>)}</select></label>
          {draftCover && <button className="playlist-cover-reset" type="button" onClick={() => setDraftCover("")}>Use the first song’s artwork instead</button>}
        </>}
        {error && <p className="playlist-editor-error" role="alert">{error}</p>}
        <div className="playlist-editor-actions"><button className="outline-button" type="button" onClick={() => setEditor(null)}>Cancel</button><button className="feature-cta" type="submit" disabled={saving}>{saving ? "Saving…" : "Save changes"}</button></div>
      </form>
    </div>}
  </div>;
}
