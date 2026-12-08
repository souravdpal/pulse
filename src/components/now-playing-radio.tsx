"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { playerActions, usePlayer } from "@/lib/player/usePlayer";
import type { Track } from "@/lib/music";
import Link from "next/link";
import { artistHref } from "@/lib/artist-url";
import { TrackContextMenu } from "@/components/track-context-menu";

type RadioTrack = { id: string; ytId: string; title: string; artist: string; durationSec: number; cover: string; reason: string; genre?: string | null };
function asTrack(item: RadioTrack, index: number): Track {
  const seconds = item.durationSec || 0;
  return { id: item.id, ytId: item.ytId, title: item.title, artist: item.artist, album: item.genre ?? "Pulse Radio", duration: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`, color: ["#829275", "#b78569", "#8783a1", "#c18e63"][index % 4], image: item.cover };
}

export function NowPlayingRadio() {
  const { current } = usePlayer();
  const [tracks, setTracks] = useState<RadioTrack[]>([]);
  const [cursor, setCursor] = useState(0);
  const [loading, setLoading] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [error, setError] = useState("");
  const sentinel = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);
  const seedId = current?.ytId ?? "";
  const seedTitle = current?.title ?? "";
  const seedArtist = current?.artist ?? "";

  const load = useCallback(async (page: number, reset = false) => {
    if (!reset && (loading || !hasMore)) return;
    if (reset) abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const requestId = ++requestIdRef.current;

    setLoading(true);
    setError("");
    try {
      if (!seedId) {
        const response = await fetch(`/api/recommend?mode=home&fresh=${Date.now()}`, { cache: "no-store", signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data?.error?.message ?? "Recommendations are taking a moment.");
        const found = (data.shelves ?? []).flatMap((shelf: { items?: RadioTrack[] }) => shelf.items ?? []).slice(0, 16);
        if (requestId !== requestIdRef.current) return;
        setTracks((prior) => reset ? found : [...prior, ...found.filter((track: RadioTrack) => !prior.some((old) => old.ytId === track.ytId))]);
        setHasMore(false);
        return;
      }
      const excluded = reset ? [] : tracks.map((track) => track.ytId).slice(-100);
      const params = new URLSearchParams({ seed: seedId, cursor: String(page) });
      if (seedTitle) params.set("title", seedTitle);
      if (seedArtist) params.set("artist", seedArtist);
      if (excluded.length) params.set("exclude", excluded.join(","));
      if (!reset && tracks.length) params.set("excludeArtists", [...new Set(tracks.map((track) => track.artist))].join("|"));
      const response = await fetch(`/api/recommend?${params}`, { cache: "no-store", signal: controller.signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error?.message ?? "Recommendations are taking a moment.");
      const found = (data.tracks ?? []) as RadioTrack[];
      if (requestId !== requestIdRef.current) return;
      setTracks((prior) => reset ? found : [...prior, ...found.filter((track) => !prior.some((old) => old.ytId === track.ytId))]);
      setCursor(page + 1);
      setHasMore(Boolean(data.hasMore && found.length));
    } catch (cause) {
      if (controller.signal.aborted || requestId !== requestIdRef.current) return;
      setError(cause instanceof Error ? cause.message : "Recommendations are taking a moment.");
      setHasMore(false);
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, [hasMore, loading, seedArtist, seedId, seedTitle, tracks]);

  const loadRef = useRef(load);
  useEffect(() => { loadRef.current = load; }, [load]);
  useEffect(() => {
    queueMicrotask(() => {
      setTracks([]);
      setCursor(0);
      setHasMore(true);
      void loadRef.current(0, true);
    });
    return () => { abortRef.current?.abort(); };
  }, [seedId]);
  useEffect(() => {
    const node = sentinel.current;
    if (!node || !hasMore || loading) return;
    const observer = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) void load(cursor); }, { rootMargin: "500px 0px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [cursor, hasMore, loading, load]);

  const artistSuggestions = [...new Map(tracks.map((track) => [track.artist.toLowerCase(), track])).values()].slice(0, 8);

  return (
    <section className="radio-feed">
      <div className="section-heading">
        <div>
          <div className="eyebrow muted">MADE FROM YOUR LISTENING</div>
          <h2>Keep the music going</h2>
          <p className="radio-intro">Fresh songs from the artists and styles you spend time with.</p>
        </div>
      </div>
      {error && <p className="search-message" role="status">{error}</p>}
      {artistSuggestions.length > 0 && (
        <section className="now-playing-artist-shelf">
          <div className="eyebrow muted">ARTISTS TO EXPLORE</div>
          <div className="artist-recommendation-row">
            {artistSuggestions.map((artist) => (
              <Link className="artist-recommendation" href={artistHref(artist.artist)} key={artist.artist}>
                <span style={artist.cover ? { backgroundImage: `url(${artist.cover})` } : undefined}>♫</span>
                <strong>{artist.artist}</strong>
                <small>Radio pick</small>
              </Link>
            ))}
          </div>
        </section>
      )}
      {tracks.length > 0 && (
        <div className="radio-grid">
          {tracks.map((item, index) => (
            <article className="radio-card" key={item.ytId}>
              <button
                className="radio-card-play"
                onClick={() => {
                  try {
                    const key = "pulse:hidden-recommendations";
                    const old = JSON.parse(localStorage.getItem(key) ?? "[]");
                    localStorage.setItem(key, JSON.stringify([...new Set([...old, item.ytId])].slice(-500)));
                  } catch { /* Radio still updates in this session. */ }
                  playerActions.playTrackAndOpen(asTrack(item, index), tracks.map(asTrack), index);
                  setTracks((previous) => previous.filter((track) => track.ytId !== item.ytId));
                }}
              >
                <span className="recommend-cover" style={{ backgroundImage: `url(${item.cover})` }}><i>▶</i></span>
                <strong>{item.title}</strong>
              </button>
              <Link className="recommend-artist" href={artistHref(item.artist)}>{item.artist}</Link>
              <em>{item.reason}</em>
              <TrackContextMenu track={asTrack(item, index)} onDismiss={() => setTracks((previous) => previous.filter((track) => track.ytId !== item.ytId))} />
            </article>
          ))}
        </div>
      )}
      {loading && <div className="radio-loading" role="status">Finding another set of songs…</div>}
      {!loading && !error && tracks.length === 0 && (
        <p className="feed-note">
          No related tracks found right now.{" "}
          <button type="button" className="text-link" onClick={() => void load(0, true)}>Try again</button>
        </p>
      )}
      <div className="radio-sentinel" ref={sentinel} />
      {!hasMore && tracks.length > 0 && <p className="feed-note">You’re up to date. More music will arrive as your listening history grows.</p>}
    </section>
  );
}