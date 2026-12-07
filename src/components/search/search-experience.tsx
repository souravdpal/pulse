"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { playerActions } from "@/lib/player/usePlayer";
import type { Track } from "@/lib/music";
import { highQualityArtwork } from "@/lib/music";
import { trackEvent } from "@/lib/tracking/tracker";
import { useSearchParams } from "next/navigation";
import { HomeRecommendations } from "@/components/home-recommendations";
import { artistHref } from "@/lib/artist-url";
import { PersonalizedMoodShelf } from "@/components/personalized-mood-shelf";
import { TrackContextMenu } from "@/components/track-context-menu";

type ResultTrack = { id: string; ytId: string; artistId?: string; audioUrl?: string; title: string; artist: string; durationSec: number; cover: string; genre: string | null; reason?: string; score?: number; rank?: number };
type Shelf = { id: string; title: string; items: ResultTrack[] };
type SearchData = { tracks: ResultTrack[]; artists: { id: string; artistId?: string; name: string; image?: string }[]; related: Shelf[]; topResult?: { type: "artist"; name: string; artistId?: string; image?: string } | { type: "song"; track: ResultTrack }; metadataArtist?: { name: string; appleArtistId?: number; channelId?: string }; notice?: string };
type SearchMode = "all" | "artists" | "songs" | "mixes";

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
  const [mode, setMode] = useState<SearchMode>("all");
  const trackedQuery = useRef("");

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
        if (body?.metadataArtist?.name) {
          void fetch("/api/music-metadata", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body.metadataArtist) }).catch(() => undefined);
        }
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
    playerActions.playTrackAndOpen(toTrack(result, index), queue, index);
  };
  const directAudio = directAudioResult(query.trim());
  const results = directAudio ? { tracks: [directAudio], artists: [], related: [] } : dataQuery === query.trim() ? data : null;
  const topResult = results && "topResult" in results ? results.topResult : undefined;
  const showingDirectAudio = Boolean(directAudio);

  return <>
    <form className="large-search" role="search" onSubmit={(event) => { event.preventDefault(); document.getElementById("search-results")?.scrollIntoView({ behavior: "smooth", block: "start" }); }}><span aria-hidden="true">⌕</span><input aria-label="Search music" placeholder="Try “late night drives”" value={query} onChange={(event) => setQuery(event.target.value)} /><button type="submit" aria-label="Submit search">Search</button></form>
    {query.trim().length < 2 ? <><PersonalizedMoodShelf /><HomeRecommendations mode="discovery" /></> : <section className="search-results" aria-live="polite" id="search-results">
      <div className="search-tabs" role="tablist" aria-label="Search result type">{(["all", "artists", "songs", "mixes"] as SearchMode[]).map((tab) => <button key={tab} role="tab" aria-selected={mode === tab} className={mode === tab ? "selected" : ""} onClick={() => setMode(tab)} type="button">{tab === "all" ? "All" : tab === "mixes" ? "Playlists & mixes" : `${tab[0].toUpperCase()}${tab.slice(1)}`}</button>)}</div>
      <div className="section-heading search-heading"><div><div className="eyebrow muted">YOUR SEARCH</div><h2>{!showingDirectAudio && loading ? "Finding your frequency…" : `Results for “${query.trim()}”`}</h2></div></div>
      {!showingDirectAudio && error && <p className="search-message" role="alert">{error}</p>}
      {!showingDirectAudio && results?.notice && <p className="search-message" role="status">{results.notice}</p>}
      {!showingDirectAudio && !loading && !error && results?.tracks.length === 0 && results?.artists.length === 0 && <p className="search-message">No close matches found. Try the song title and artist together.</p>}
      {showingDirectAudio && <p className="search-message" role="status">Direct audio plays in the background when your browser or APK supports background media.</p>}
      {mode === "all" && topResult && <section className="search-top-result"><div className="eyebrow muted">TOP RESULT</div>{topResult.type === "artist" ? <Link href={artistHref(topResult.name, topResult.artistId)} className="search-top-artist"><span style={topResult.image ? { backgroundImage: `url(${topResult.image})` } : undefined}>♫</span><div><h3>{topResult.name}</h3><small>Artist</small></div></Link> : <div className="search-top-song"><button type="button" className="search-top-song-play" onClick={() => play(topResult.track, 0, results?.tracks ?? [])}><span style={{ backgroundImage: `url(${topResult.track.cover})` }} /><span className="search-top-song-copy"><h3>{topResult.track.title}</h3><small>Song</small></span><b>▶</b></button><Link className="search-top-song-artist" href={artistHref(topResult.track.artist, topResult.track.artistId)}>{topResult.track.artist}</Link></div>}</section>}
      {(mode === "all" || mode === "artists") && results?.artists.length ? <section className="section-block search-artist-profiles"><div className="section-heading"><div><div className="eyebrow muted">ARTISTS</div><h2>{mode === "all" ? "Artists" : `Artists matching “${query.trim()}”`}</h2></div></div><div className="artist-profile-grid">{results.artists.map((artist) => <Link className="artist-profile-card" href={artistHref(artist.name, artist.artistId)} key={artist.artistId || artist.id}><span style={artist.image ? { backgroundImage: `url(${artist.image})` } : undefined}>♫</span><strong>{artist.name}</strong><small>Open artist profile</small></Link>)}</div></section> : null}
      {(mode === "all" || mode === "songs") && <><div className="section-heading search-track-heading"><div><div className="eyebrow muted">SONGS</div><h2>Matches</h2></div></div><div className="track-list">{results?.tracks.map((result, index) => <div className="track-row search-track" key={result.ytId || result.id}><span className="track-index">{String(result.rank ?? index + 1).padStart(2, "0")}</span><span className="track-art" style={{ backgroundImage: `url(${highQualityArtwork(result.cover, result.ytId)})` }} /><span className="track-info"><strong>{result.title}</strong><span><Link className="artist-name-link" href={artistHref(result.artist, result.artistId)}>{result.artist}</Link>{result.reason ? ` · ${result.reason}` : ""}</span></span><span className="track-duration">{result.durationSec ? `${Math.floor(result.durationSec / 60)}:${String(result.durationSec % 60).padStart(2, "0")}` : "—"}</span><TrackContextMenu track={toTrack(result, index)} /><button className="search-play" aria-label={`Play ${result.title}`} onClick={() => play(result, index, results?.tracks ?? [])}>▶</button></div>)}</div></>}
      {mode === "mixes" && results?.tracks.length ? <div className="related-search"><div className="section-heading"><div><div className="eyebrow muted">PLAYLISTS &amp; MIXES</div><h2>Mixes matching “{query.trim()}”</h2></div></div><div className="related-grid">{results.tracks.map((result, index) => <article className="related-card" key={result.ytId}><button type="button" className="related-play" onClick={() => play(result, index, results.tracks)}><span style={{ backgroundImage: `url(${result.cover})` }} /><strong>{result.title}</strong></button><Link className="related-artist" href={artistHref(result.artist, result.artistId)}>{result.artist}</Link><em>{result.reason}</em></article>)}</div></div> : null}
    </section>}
  </>;
}
