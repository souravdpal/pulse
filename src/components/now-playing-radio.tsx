"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { PlaylistPicker } from "@/components/playlist-picker";
import { playerActions, usePlayer } from "@/lib/player/usePlayer";
import type { Track } from "@/lib/music";
import Link from "next/link";
import { artistHref } from "@/lib/artist-url";
import { RecommendationFeedback } from "@/components/recommendation-feedback";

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
  const seedId = current?.ytId ?? "";

  const load = useCallback(async (page: number, reset = false) => {
    if (loading || (!reset && !hasMore)) return;
    setLoading(true); setError("");
    try {
      if (!seedId) {
        const response = await fetch(`/api/recommend?mode=home&fresh=${Date.now()}`, { cache: "no-store" });
        const data = await response.json();
        if (!response.ok) throw new Error(data?.error?.message ?? "Recommendations are taking a moment.");
        const found = (data.shelves ?? []).flatMap((shelf: { items?: RadioTrack[] }) => shelf.items ?? []).slice(0, 16);
        setTracks((prior) => reset ? found : [...prior, ...found.filter((track: RadioTrack) => !prior.some((old) => old.ytId === track.ytId))]);
        setHasMore(false); return;
      }
      const excluded = reset ? [] : tracks.map((track) => track.ytId).slice(-100);
      const params = new URLSearchParams({ seed: seedId, cursor: String(page) });
      if (excluded.length) params.set("exclude", excluded.join(","));
      const response = await fetch(`/api/recommend?${params}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error?.message ?? "Recommendations are taking a moment.");
      const found = (data.tracks ?? []) as RadioTrack[];
      setTracks((prior) => reset ? found : [...prior, ...found.filter((track) => !prior.some((old) => old.ytId === track.ytId))]);
      setCursor(page + 1); setHasMore(Boolean(data.hasMore && found.length));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Recommendations are taking a moment."); setHasMore(false); }
    finally { setLoading(false); }
  }, [hasMore, loading, seedId, tracks]);

  const loadRef = useRef(load);
  useEffect(() => { loadRef.current = load; }, [load]);
  useEffect(() => { queueMicrotask(() => { setTracks([]); setCursor(0); setHasMore(true); void loadRef.current(0, true); }); }, [seedId]);
  useEffect(() => {
    const node = sentinel.current;
    if (!node || !hasMore || loading) return;
    const observer = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) void load(cursor); }, { rootMargin: "500px 0px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [cursor, hasMore, loading, load]);

  return <section className="radio-feed"><div className="section-heading"><div><div className="eyebrow muted">MADE FROM YOUR LISTENING</div><h2>Keep the music going</h2><p className="radio-intro">Fresh songs from the artists and styles you spend time with.</p></div></div>{error && <p className="search-message" role="status">{error}</p>}{tracks.length > 0 && <div className="radio-grid">{tracks.map((item, index) => <article className="radio-card" key={item.ytId}><button className="radio-card-play" onClick={() => { try { const key = "pulse:hidden-recommendations"; const old = JSON.parse(localStorage.getItem(key) ?? "[]"); localStorage.setItem(key, JSON.stringify([...new Set([...old, item.ytId])].slice(-500))); } catch { /* Radio still updates in this session. */ } playerActions.playTrack(asTrack(item, index), tracks.map(asTrack), index); setTracks((previous) => previous.filter((track) => track.ytId !== item.ytId)); }}><span className="recommend-cover" style={{ backgroundImage: `url(${item.cover})` }}><i>▶</i></span><strong>{item.title}</strong></button><Link className="recommend-artist" href={artistHref(item.artist)}>{item.artist}</Link><em>{item.reason}</em><PlaylistPicker compact ytId={item.ytId} /><RecommendationFeedback ytId={item.ytId} title={item.title} onHide={() => setTracks((previous) => previous.filter((track) => track.ytId !== item.ytId))} /></article>)}</div>}{loading && <div className="radio-loading" role="status">Finding another set of songs…</div>}<div className="radio-sentinel" ref={sentinel} />{!hasMore && tracks.length > 0 && <p className="feed-note">You’re up to date. More music will arrive as your listening history grows.</p>}</section>;
}
