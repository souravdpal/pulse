"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePlayer, playerActions } from "@/lib/player/usePlayer";
import { trackEvent } from "@/lib/tracking/tracker";
import { highQualityArtwork } from "@/lib/music";
import { SleepTimerControl } from "@/components/sleep-timer-control";
import { artistHref } from "@/lib/artist-url";
import { TrackRating } from "@/components/track-rating";
import { TrackContextMenu } from "@/components/track-context-menu";

function formatTime(seconds: number) {
  const safe = Math.max(0, Math.floor(seconds));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
}

export function PlayerBar() {
  const player = usePlayer();
  const playing = player.status === "playing";
  const progress = player.duration > 0 ? Math.min(100, player.position / player.duration * 100) : 0;
  const [likedFor, setLikedFor] = useState("");
  const [likedValue, setLikedValue] = useState(false);
  const [likeBusy, setLikeBusy] = useState(false);
  const currentTrackId = player.current?.ytId ?? "";
  const liked = currentTrackId !== "" && likedFor === currentTrackId && likedValue;

  useEffect(() => {
    const ytId = currentTrackId;
    if (!ytId) return;
    let active = true;
    void fetch(`/api/likes?ytId=${encodeURIComponent(ytId)}`).then((response) => response.ok ? response.json() : null)
      .then((data) => { if (active && typeof data?.liked === "boolean") { setLikedFor(ytId); setLikedValue(data.liked); } })
      .catch(() => undefined);
    return () => { active = false; };
  }, [currentTrackId]);

  async function toggleLike() {
    const ytId = player.current?.ytId;
    if (!ytId || likeBusy) return;
    const next = !liked;
    setLikedFor(ytId);
    setLikedValue(next);
    setLikeBusy(true);
    try {
      const response = await fetch("/api/likes", {
        method: next ? "POST" : "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ytId }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result?.error?.message ?? "Could not update liked songs.");
      setLikedValue(Boolean(result.liked));
      trackEvent({ type: next ? "like" : "unlike", trackId: ytId, durationSec: player.duration, listenedSec: player.position });
    } catch {
      setLikedValue(!next);
    } finally { setLikeBusy(false); }
  }

  const message = player.status === "blocked" ? "Tap play to allow audio playback" : player.status === "error" ? "This track could not be played. Try another source." : null;
  const repeatLabel = player.repeat === "off" ? "Repeat off" : player.repeat === "all" ? "Repeat all" : "Repeat current track";
  return <footer className="player-bar"><div className="playing-track"><Link href="/now-playing" className="mini-cover-link" aria-label="Open now playing"><div className="mini-cover" style={player.current ? { backgroundImage: `url(${highQualityArtwork(player.current.image, player.current.ytId)})` } : undefined} /></Link><div className="playing-copy"><Link href="/now-playing"><strong>{player.current?.title ?? "Choose your first song"}</strong></Link><span>{message ?? (player.current ? <Link className="player-artist-link" href={artistHref(player.current.artist)}>{player.current.artist}</Link> : "Search for a song to begin")}</span></div><button className={`like-button ${liked ? "mode-active" : ""}`} aria-label={liked ? "Unlike this track" : "Like this track"} aria-pressed={liked} disabled={!player.current || likeBusy} onClick={() => void toggleLike()}>{liked ? "♥" : "♡"}</button><TrackRating ytId={player.current?.ytId ?? ""} compact /></div><div className="player-center"><div className="player-controls"><button className={player.shuffle ? "mode-active" : ""} aria-label={`Shuffle ${player.shuffle ? "on" : "off"}`} title={`Shuffle ${player.shuffle ? "on" : "off"}`} onClick={playerActions.toggleShuffle}>⤨</button><button aria-label="Previous track" title="Previous track" onClick={playerActions.previous}>|‹</button><button className="play-button" aria-label={playing ? "Pause" : "Play"} title={playing ? "Pause" : "Play"} disabled={!player.current} onClick={() => playing ? playerActions.pause() : playerActions.play()}>{playing ? "Ⅱ" : "▶"}</button><button aria-label="Next track" title="Next track" onClick={() => playerActions.next()}>›|</button><button className={player.repeat !== "off" ? "mode-active" : ""} aria-label={repeatLabel} title={`${repeatLabel} · click to change`} aria-pressed={player.repeat !== "off"} onClick={playerActions.cycleRepeat}>↻</button><SleepTimerControl /></div><div className="progress-row"><span>{formatTime(player.position)}</span><input className="seek-range" aria-label="Track position" type="range" min="0" max={Math.max(1, player.duration)} value={Math.min(player.position, player.duration || 0)} onChange={(event) => playerActions.seek(Number(event.target.value))} style={{ "--progress": `${progress}%` } as React.CSSProperties} /><span>{formatTime(player.duration)}</span></div></div><div className="player-tools"><button aria-label="Queue" title="Open queue" onClick={() => document.dispatchEvent(new Event("pulse:toggle-queue"))}>☷</button><Link className="player-lyrics-toggle" href="/now-playing#lyrics" aria-label="Open lyrics">▤</Link><input className="volume-range" aria-label="Volume" type="range" min="0" max="1" step=".01" value={player.volume} onChange={(event) => playerActions.setVolume(Number(event.target.value))} /><Link href="/now-playing" aria-label="Open full player">⛶</Link></div></footer>;
}

export function QueuePanel() {
  const player = usePlayer();
  const [open, setOpen] = useState(false);
  useEffect(() => { const toggle = () => setOpen((value) => !value); document.addEventListener("pulse:toggle-queue", toggle); return () => document.removeEventListener("pulse:toggle-queue", toggle); }, []);
  if (!open) return null;
  return <aside className="queue-panel" aria-label="Playback queue"><div className="queue-heading"><div><span className="eyebrow">UP NEXT</span><h2>Queue</h2></div><button aria-label="Close queue" onClick={() => setOpen(false)}>×</button></div>{player.queue.length ? player.queue.map((track, index) => <div className={`queue-item ${index === player.index ? "is-current" : ""}`} key={`${track.ytId}-${index}`}><span>{String(index + 1).padStart(2, "0")}</span><span><button className="queue-track-play" onClick={() => playerActions.playTrackAndOpen(track, player.queue, index)}><strong>{track.title}</strong></button><Link href={artistHref(track.artist)}><small>{track.artist}</small></Link></span>{index === player.index ? <i>Playing</i> : <TrackContextMenu track={track} />}</div>) : <p className="queue-empty">Play a song to start your queue.</p>}</aside>;
}
