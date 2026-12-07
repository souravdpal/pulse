"use client";

import { useEffect, useRef, useState } from "react";
import { playerActions } from "@/lib/player/usePlayer";
import type { Track } from "@/lib/music";
import { highQualityArtwork } from "@/lib/music";
import { trackEvent } from "@/lib/tracking/tracker";
import { useSearchParams } from "next/navigation";
import { PlaylistPicker } from "@/components/playlist-picker";
import { HomeRecommendations } from "@/components/home-recommendations";

type ResultTrack = { id: string; ytId: string; title: string; artist: string; durationSec: number; cover: string; genre: string | null; reason?: string; score?: number; rank?: number };
type Shelf = { id: string; title: string; items: ResultTrack[] };
type SearchData = { tracks: ResultTrack[]; artists: { id: string; name: string }[]; related: Shelf[] };
type SearchMode = "songs" | "mixes";

function toTrack(result: ResultTrack, index: number): Track {
  return { id: result.id, ytId: result.ytId, title: result.title, artist: result.artist, album: result.genre ?? "YouTube", duration: `${Math.floor(result.durationSec / 60)}:${String(result.durationSec % 60).padStart(2, "0")}`, color: ["#829275", "#b78569", "#8783a1", "#c18e63"][index % 4], image: highQualityArtwork(result.cover, result.ytId) };
}

export function SearchExperience() {
  const searchParams = useSearchParams();
  const initialQuery = searchParams.get("q") ?? "";
  return <SearchExperienceResults key={initialQuery} initialQuery={initialQuery} />;
}

function SearchExperienceResults({ initialQuery }: { initialQuery: string }) {
  const [query, setQuery] = useState(initialQuery);
  const [data, setData] = useState<SearchData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<SearchMode>("songs");
  const trackedQuery = useRef("");

  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(async () => {
      setLoading(true);
      setError("");
      try {
        const response = await fetch(`/api/search?q=${encodeURIComponent(term)}&type=${mode}`, { signal: controller.signal });
        const body = await response.json();
        if (!response.ok) throw new Error(body?.error?.message ?? "Search is unavailable right now.");
        setData(body as SearchData);
        if (trackedQuery.current !== term) {
          trackedQuery.current = term;
          trackEvent({ type: "search", query: term });
        }
      } catch (searchError) {
        if (!controller.signal.aborted) setError(searchError instanceof Error ? searchError.message : "Search is unavailable right now.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 180);
    return () => { window.clearTimeout(timeout); controller.abort(); };
  }, [query, mode]);

  const play = (result: ResultTrack, index: number, items: ResultTrack[]) => {
    trackEvent({ type: "search_click", trackId: result.ytId, query, resultRank: result.rank ?? index });
    const queue = items.map(toTrack);
    playerActions.playTrack(toTrack(result, index), queue, index);
  };

  return <>
    <form className="large-search" role="search" onSubmit={(event) => { event.preventDefault(); document.getElementById("search-results")?.scrollIntoView({ behavior: "smooth", block: "start" }); }}><span aria-hidden="true">⌕</span><input aria-label="Search music" placeholder="Try “late night drives”" value={query} onChange={(event) => setQuery(event.target.value)} /><button type="submit" aria-label="Submit search">Search</button></form>
    {query.trim().length < 2 ? <><div className="section-heading search-heading"><div><div className="eyebrow muted">START WITH A FEELING</div><h2>Browse by mood</h2></div></div><div className="mood-grid">{moods.map((mood) => <button onClick={() => setQuery(mood.query)} className={`mood-card ${mood.tone}`} key={mood.name}><span className="mood-icon">{mood.icon}</span><strong>{mood.name}</strong><span>{mood.detail}</span><span className="mood-arrow">↗</span></button>)}</div><div className="search-footnote"><span>✳</span> Your next favorite is closer than you think.</div><HomeRecommendations mode="discovery" /></> : <section className="search-results" aria-live="polite" id="search-results">
      <div className="search-tabs" role="tablist" aria-label="Search result type"><button role="tab" aria-selected={mode === "songs"} className={mode === "songs" ? "selected" : ""} onClick={() => setMode("songs")} type="button">Songs</button><button role="tab" aria-selected={mode === "mixes"} className={mode === "mixes" ? "selected" : ""} onClick={() => setMode("mixes")} type="button">Mixes &amp; videos</button></div>
      <div className="section-heading search-heading"><div><div className="eyebrow muted">YOUR SEARCH</div><h2>{loading ? "Finding your frequency…" : `Results for “${query.trim()}”`}</h2></div></div>
      {error && <p className="search-message" role="alert">{error}</p>}
      {!loading && !error && data?.tracks.length === 0 && <p className="search-message">No songs found. Try another spelling or artist.</p>}
      <div className="track-list">{data?.tracks.map((result, index) => <div className="track-row search-track" key={result.ytId}><span className="track-index">{String(result.rank ?? index + 1).padStart(2, "0")}</span><span className="track-art" style={{ backgroundImage: `url(${highQualityArtwork(result.cover, result.ytId)})` }} /><span className="track-info"><strong>{result.title}</strong><span>{result.artist}{result.reason ? ` · ${result.reason}` : ""}{typeof result.score === "number" ? ` · ${Math.round(result.score)}% match` : ""}</span></span><span className="track-duration">{result.durationSec ? `${Math.floor(result.durationSec / 60)}:${String(result.durationSec % 60).padStart(2, "0")}` : "—"}</span><PlaylistPicker compact ytId={result.ytId} /><button className="search-play" aria-label={`Play ${result.title}`} onClick={() => play(result, index, data?.tracks ?? [])}>▶</button></div>)}</div>
      {data?.related.map((shelf) => <div className="related-search" key={shelf.id}><div className="section-heading"><div><div className="eyebrow muted">A SMALL MUSICAL DETOUR</div><h2>{shelf.title}</h2></div></div><div className="related-grid">{shelf.items.map((result, index) => <button className="related-card" key={result.ytId} onClick={() => play(result, index, shelf.items)}><span style={{ backgroundImage: `url(${result.cover})` }} /><strong>{result.title}</strong><small>{result.artist}</small><em>{result.reason}</em></button>)}</div></div>)}
    </section>}
  </>;
}

const moods = [
  { name: "Slow mornings", query: "lofi", detail: "Soft, warm, unhurried", tone: "mood-sunrise", icon: "☼" },
  { name: "In your feels", query: "soul", detail: "A little bit of everything", tone: "mood-plum", icon: "✳" },
  { name: "Good energy", query: "indie pop", detail: "Find your second wind", tone: "mood-lime", icon: "↗" },
  { name: "Deep focus", query: "ambient", detail: "Get in the zone", tone: "mood-blue", icon: "◌" },
];
