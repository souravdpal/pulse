"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { playerActions } from "@/lib/player/usePlayer";
import type { Track } from "@/lib/music";
import { highQualityArtwork } from "@/lib/music";
import { trackEvent } from "@/lib/tracking/tracker";
import { useSearchParams } from "next/navigation";
import { PlaylistPicker } from "@/components/playlist-picker";
import { HomeRecommendations } from "@/components/home-recommendations";
import { artistHref } from "@/lib/artist-url";

type ResultTrack = { id: string; ytId: string; artistId?: string; audioUrl?: string; title: string; artist: string; durationSec: number; cover: string; genre: string | null; reason?: string; score?: number; rank?: number };
type Shelf = { id: string; title: string; items: ResultTrack[] };
type SearchData = { tracks: ResultTrack[]; artists: { id: string; artistId?: string; name: string; image?: string }[]; related: Shelf[]; notice?: string };
type SearchMode = "songs" | "mixes";
type MoodSuggestion = { name: string; query: string; detail: string; tone: string; icon: string };

function toTrack(result: ResultTrack, index: number): Track {
  return { id: result.id, ytId: result.ytId || undefined, audioUrl: result.audioUrl, title: result.title, artist: result.artist, album: result.genre ?? (result.audioUrl ? "Direct audio" : "YouTube"), duration: `${Math.floor(result.durationSec / 60)}:${String(result.durationSec % 60).padStart(2, "0")}`, durationSec: result.durationSec, color: ["#829275", "#b78569", "#8783a1", "#c18e63"][index % 4], image: highQualityArtwork(result.cover, result.ytId) };
}

function directAudioResult(value: string): ResultTrack | null {
  try {
    const url = new URL(value);
    if (!(url.protocol === "https:" || url.protocol === "http:")) return null;
    if (/(^|\.)youtube\.com$/i.test(url.hostname) || url.hostname === "youtu.be") return null;
    const file = decodeURIComponent(url.pathname.split("/").filter(Boolean).at(-1) ?? "Audio stream");
    const title = file.replace(/\.(mp3|m4a|aac|ogg|oga|opus|wav|flac|webm|mp4)$/i, "") || "Audio stream";
    let hash = 2166136261;
    for (let index = 0; index < url.href.length; index += 1) hash = Math.imul(hash ^ url.href.charCodeAt(index), 16777619);
    return { id: `audio-${(hash >>> 0).toString(36)}`, ytId: "", audioUrl: url.href, title, artist: "Direct audio URL", durationSec: 0, cover: "", genre: "Direct audio", reason: "Authorized URL audio" };
  } catch { return null; }
}

export function SearchExperience() {
  const searchParams = useSearchParams();
  const initialQuery = searchParams.get("q") ?? "";
  return <SearchExperienceResults key={initialQuery} initialQuery={initialQuery} />;
}

function SearchExperienceResults({ initialQuery }: { initialQuery: string }) {
  const [query, setQuery] = useState(initialQuery);
  const [data, setData] = useState<SearchData | null>(null);
  const [dataQuery, setDataQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<SearchMode>("songs");
  const [moodSuggestions, setMoodSuggestions] = useState<MoodSuggestion[]>(defaultMoods);
  const trackedQuery = useRef("");

  useEffect(() => {
    let active = true;
    void fetch("/api/recommend?mode=home", { cache: "no-store" }).then((response) => response.ok ? response.json() : null).then((body) => {
      if (!active || !Array.isArray(body?.shelves)) return;
      const items: ResultTrack[] = (body.shelves as Array<{ items?: ResultTrack[] }>).flatMap((shelf) => shelf.items ?? []);
      const genres = [...new Set(items.map((item) => item.genre).filter((genre): genre is string => Boolean(genre)))].slice(0, 4);
      const artists = [...new Set(items.map((item) => item.artist).filter((artist: string) => artist && artist !== "Unknown artist"))].slice(0, 4);
      const palette = ["mood-sunrise", "mood-plum", "mood-lime", "mood-blue"];
      const icons = ["☼", "✳", "↗", "◌"];
      const personalized = genres.length
        ? genres.map((genre, index) => ({ name: genre.replace(/\b\w/g, (char) => char.toUpperCase()), query: `${genre} songs`, detail: "A sound you come back to", tone: palette[index % 4], icon: icons[index % 4] }))
        : artists.map((artist, index) => ({ name: `More like ${artist}`, query: `${artist} similar artists`, detail: "Picked from your listening", tone: palette[index % 4], icon: icons[index % 4] }));
      if (personalized.length) setMoodSuggestions(personalized);
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) return;
    const directAudio = directAudioResult(term);
    if (directAudio) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(async () => {
      setLoading(true);
      setError("");
      try {
        const response = await fetch(`/api/search?q=${encodeURIComponent(term)}&type=${mode}`, { signal: controller.signal });
        const body = await response.json();
        if (!response.ok) throw new Error(body?.error?.message ?? "Search is unavailable right now.");
        setData(body as SearchData);
        setDataQuery(term);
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
    if (result.ytId) trackEvent({ type: "search_click", trackId: result.ytId, query, resultRank: result.rank ?? index });
    const queue = items.map(toTrack);
    playerActions.playTrack(toTrack(result, index), queue, index);
  };
  const directAudio = directAudioResult(query.trim());
  const results = directAudio ? { tracks: [directAudio], artists: [], related: [] } : dataQuery === query.trim() ? data : null;
  const showingDirectAudio = Boolean(directAudio);

  return <>
    <form className="large-search" role="search" onSubmit={(event) => { event.preventDefault(); document.getElementById("search-results")?.scrollIntoView({ behavior: "smooth", block: "start" }); }}><span aria-hidden="true">⌕</span><input aria-label="Search music" placeholder="Try “late night drives”" value={query} onChange={(event) => setQuery(event.target.value)} /><button type="submit" aria-label="Submit search">Search</button></form>
    {query.trim().length < 2 ? <><div className="section-heading search-heading"><div><div className="eyebrow muted">BASED ON WHAT YOU PLAY</div><h2>Your sound, right now</h2></div></div><div className="mood-grid">{moodSuggestions.map((mood) => <button onClick={() => setQuery(mood.query)} className={`mood-card ${mood.tone}`} key={mood.name}><span className="mood-icon">{mood.icon}</span><strong>{mood.name}</strong><span>{mood.detail}</span><span className="mood-arrow">↗</span></button>)}</div><div className="search-footnote"><span>✳</span> Suggestions shift as your listening does.</div><HomeRecommendations mode="discovery" /></> : <section className="search-results" aria-live="polite" id="search-results">
      <div className="search-tabs" role="tablist" aria-label="Search result type"><button role="tab" aria-selected={mode === "songs"} className={mode === "songs" ? "selected" : ""} onClick={() => setMode("songs")} type="button">Songs</button><button role="tab" aria-selected={mode === "mixes"} className={mode === "mixes" ? "selected" : ""} onClick={() => setMode("mixes")} type="button">Mixes &amp; videos</button></div>
      <div className="section-heading search-heading"><div><div className="eyebrow muted">YOUR SEARCH</div><h2>{!showingDirectAudio && loading ? "Finding your frequency…" : `Results for “${query.trim()}”`}</h2></div></div>
      {!showingDirectAudio && error && <p className="search-message" role="alert">{error}</p>}
      {!showingDirectAudio && results?.notice && <p className="search-message" role="status">{results.notice}</p>}
      {!showingDirectAudio && !loading && !error && results?.tracks.length === 0 && <p className="search-message">No songs found. Try another spelling or artist.</p>}
      {showingDirectAudio && <p className="search-message" role="status">Direct audio plays in the background when your browser or APK supports background media.</p>}
      <div className="track-list">{results?.tracks.map((result, index) => <div className="track-row search-track" key={result.ytId || result.id}><span className="track-index">{String(result.rank ?? index + 1).padStart(2, "0")}</span><span className="track-art" style={{ backgroundImage: `url(${highQualityArtwork(result.cover, result.ytId)})` }} /><span className="track-info"><strong>{result.title}</strong><span><Link className="artist-name-link" href={artistHref(result.artist, result.artistId)}>{result.artist}</Link>{result.reason ? ` · ${result.reason}` : ""}</span></span><span className="track-duration">{result.durationSec ? `${Math.floor(result.durationSec / 60)}:${String(result.durationSec % 60).padStart(2, "0")}` : "—"}</span>{result.ytId && <PlaylistPicker compact ytId={result.ytId} />}<button className="search-play" aria-label={`Play ${result.title}`} onClick={() => play(result, index, results?.tracks ?? [])}>▶</button></div>)}</div>
      {results?.artists.length ? <section className="section-block search-artist-profiles"><div className="section-heading"><div><div className="eyebrow muted">ARTIST PROFILES</div><h2>Artists in your search</h2></div></div><div className="artist-profile-grid">{results.artists.map((artist) => <Link className="artist-profile-card" href={artistHref(artist.name, artist.artistId)} key={artist.artistId || artist.id}><span style={artist.image ? { backgroundImage: `url(${artist.image})` } : undefined}>♫</span><strong>{artist.name}</strong><small>Open artist profile ↗</small></Link>)}</div></section> : null}
      {results?.related.map((shelf) => <div className="related-search" key={shelf.id}><div className="section-heading"><div><div className="eyebrow muted">A SMALL MUSICAL DETOUR</div><h2>{shelf.title}</h2></div></div><div className="related-grid">{shelf.items.map((result, index) => <button className="related-card" key={result.ytId} onClick={() => play(result, index, shelf.items)}><span style={{ backgroundImage: `url(${result.cover})` }} /><strong>{result.title}</strong><small>{result.artist}</small><em>{result.reason}</em></button>)}</div></div>)}
    </section>}
  </>;
}

const defaultMoods: MoodSuggestion[] = [
  { name: "Slow mornings", query: "lofi", detail: "Soft, warm, unhurried", tone: "mood-sunrise", icon: "☼" },
  { name: "In your feels", query: "soul", detail: "A little bit of everything", tone: "mood-plum", icon: "✳" },
  { name: "Good energy", query: "indie pop", detail: "Find your second wind", tone: "mood-lime", icon: "↗" },
  { name: "Deep focus", query: "ambient", detail: "Get in the zone", tone: "mood-blue", icon: "◌" },
];
