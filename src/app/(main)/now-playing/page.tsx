"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { playerActions, usePlayer } from "@/lib/player/usePlayer";
import { PlaylistPicker } from "@/components/playlist-picker";
import { NowPlayingRadio } from "@/components/now-playing-radio";
import { highQualityArtwork } from "@/lib/music";
import { SleepTimerControl } from "@/components/sleep-timer-control";
import { artistHref } from "@/lib/artist-url";
import { TrackRating } from "@/components/track-rating";

function time(seconds: number) { const value = Math.max(0, Math.floor(seconds)); return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, "0")}`; }

export default function NowPlayingPage() {
  const player = usePlayer();
  const [toast, setToast] = useState("");
  const [lyrics, setLyrics] = useState("");
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const lyricsLinesRef = useRef<HTMLDivElement>(null);
  const playing = player.status === "playing";
  const currentTrack = player.current;
  useEffect(() => {
    if (!currentTrack) { queueMicrotask(() => setLyrics("")); return; }
    const controller = new AbortController();
    queueMicrotask(() => { if (!controller.signal.aborted) setLyricsLoading(true); });
    const params = new URLSearchParams({ title: currentTrack.title, artist: currentTrack.artist });
    void fetch(`/api/lyrics?${params}`, { signal: controller.signal }).then((response) => response.ok ? response.json() : null)
      .then((data) => setLyrics(typeof data?.lyrics === "string" ? data.lyrics : ""))
      .catch(() => { if (!controller.signal.aborted) setLyrics(""); })
      .finally(() => { if (!controller.signal.aborted) setLyricsLoading(false); });
    return () => controller.abort();
  }, [currentTrack]);
  const lyricLines = useMemo(() => lyrics.split("\n").map((line) => {
    const match = line.match(/^\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)$/);
    const seconds = match ? Number(match[1]) * 60 + Number(match[2]) + Number(`0.${match[3] ?? "0"}`) : null;
    return { text: (match?.[4] ?? line).trim(), seconds };
  }).filter((line) => line.text), [lyrics]);
  const activeLyric = lyricLines.reduce((active, line, index) => line.seconds !== null && line.seconds <= player.position ? index : active, -1);
  useEffect(() => {
    const container = lyricsLinesRef.current;
    const activeLine = container?.querySelector("p.active");
    if (!container || !activeLine) return;
    const lineTop = activeLine.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
    container.scrollTo({ top: lineTop - (container.clientHeight - activeLine.clientHeight) / 2, behavior: "smooth" });
  }, [activeLyric]);
  const statusMessage = player.status === "blocked"
    ? "Your browser blocked automatic playback. Press play once more to start the song."
    : player.status === "error"
      ? "YouTube could not play this video. Try another result."
      : player.status === "loading" || player.status === "buffering"
        ? "Connecting to YouTube…"
        : null;
  const togglePlayback = () => {
    if (playing) playerActions.pause();
    else {
      if (player.position > 0) { setToast(`Resumed at ${time(player.position)}`); window.setTimeout(() => setToast(""), 2600); }
      playerActions.play();
    }
  };
  const ambientArt = player.current ? highQualityArtwork(player.current.image, player.current.ytId) : "";
  return <><div className="now-playing-layout" style={ambientArt ? { "--player-art": `url("${ambientArt}")` } as React.CSSProperties : undefined}><div className="now-playing-page"><div className="now-playing-cover" style={ambientArt ? { backgroundImage: `url(${ambientArt})` } : undefined} /><div className="eyebrow">{player.current ? "NOW PLAYING · YOUR MIX" : "YOUR LISTENING SPACE"}</div><h1>{player.current?.title ?? "Ready when you are"}</h1><p>{player.current ? <Link href={artistHref(player.current.artist)} className="now-playing-artist">{player.current.artist}</Link> : "Pick a song from search to begin"}</p>{statusMessage && <p role="status">{statusMessage}</p>}<div className="now-playing-progress"><span>{time(player.position)}</span><input className="seek-range" aria-label="Track position" type="range" min="0" max={Math.max(1, player.duration)} value={Math.min(player.position, player.duration || 0)} onChange={(event) => playerActions.seek(Number(event.target.value))} style={{ "--progress": `${player.duration ? player.position / player.duration * 100 : 0}%` } as React.CSSProperties} /><span>{time(player.duration)}</span></div><div className="large-player-controls"><button className={player.shuffle ? "mode-active" : ""} aria-label="Toggle shuffle" onClick={playerActions.toggleShuffle}>⤨</button><button aria-label="Previous" onClick={playerActions.previous}>|‹</button><button className="play-button" aria-label={playing ? "Pause" : "Play"} disabled={!player.current} onClick={togglePlayback}>{playing ? "Ⅱ" : "▶"}</button><button aria-label="Next" onClick={() => playerActions.next()}>›|</button><button className={player.repeat !== "off" ? "mode-active" : ""} aria-label={player.repeat === "off" ? "Repeat off" : player.repeat === "all" ? "Repeat all" : "Repeat current track"} title="Change repeat mode" aria-pressed={player.repeat !== "off"} onClick={playerActions.cycleRepeat}>↻</button><SleepTimerControl /><button aria-label="Open queue" onClick={() => document.dispatchEvent(new Event("pulse:toggle-queue"))}>☷</button></div><TrackRating ytId={player.current?.ytId ?? ""} /><div className="now-playing-actions"><PlaylistPicker ytId={player.current?.ytId} /><Link href="/library" className="text-link">Your library</Link></div>{toast && <div className="resume-toast" role="status">{toast}</div>}</div><section className="lyrics-panel" id="lyrics" aria-label="Lyrics"><div className="eyebrow muted">LYRICS</div><h2>{player.current?.title ?? "Words for the music"}</h2><p className="lyrics-artist">{player.current ? <Link href={artistHref(player.current.artist)} className="now-playing-artist">{player.current.artist}</Link> : "Choose a song to see available lyrics."}</p>{lyricsLoading ? <p className="lyrics-empty" role="status">Looking for lyrics…</p> : lyricLines.length ? <div className="lyrics-lines" ref={lyricsLinesRef}>{lyricLines.map((line, index) => <p className={index === activeLyric ? "active" : ""} key={`${index}-${line.text}`}>{line.text}</p>)}</div> : <p className="lyrics-empty">Lyrics aren’t available for this track yet.</p>}<small>Lyrics are provided when available by LRCLIB.</small></section></div><NowPlayingRadio /></>;
}
