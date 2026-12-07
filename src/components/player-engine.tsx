"use client";

import { useEffect, useRef } from "react";
import { getPlayerState, usePlayer, playerActions } from "@/lib/player/usePlayer";
import { YouTubeProvider } from "@/lib/player/YouTubeProvider";
import type { PlaybackEvent } from "@/lib/player/PlaybackProvider";
import { addListenedSeconds, getListenedSeconds, trackEvent } from "@/lib/tracking/tracker";

const events: PlaybackEvent[] = ["ready", "playing", "paused", "ended", "buffering", "error", "autoplayblocked"];

export function PlayerEngine() {
  const mountRef = useRef<HTMLDivElement>(null);
  const { status, dockVisible } = usePlayer();
  const activeTrack = useRef("");
  const lastTick = useRef(0);
  const lastProgress = useRef(0);
  const completed = useRef(false);
  const recentTracks = useRef<string[]>([]);
  useEffect(() => {
    const saved = window.localStorage.getItem("pulse:video-dock-visible");
    if (saved !== null) playerActions.setDockVisible(saved === "true");
    const sleepTimer = window.localStorage.getItem("pulse:sleep-timer");
    if (sleepTimer === "end") playerActions.setSleepTimer("end");
    else if (sleepTimer && Number.isFinite(Number(sleepTimer)) && Number(sleepTimer) > Date.now()) playerActions.setSleepTimer(Number(sleepTimer));
    else if (sleepTimer) window.localStorage.removeItem("pulse:sleep-timer");
  }, []);
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const provider = new YouTubeProvider(mount);
    playerActions.attach(provider);
    const unsubscribe = events.map((event) => provider.on(event, (value) => {
      if (event === "ready") playerActions.setVolume(getPlayerState().volume);
      else if (event === "playing") {
        if (!getPlayerState().current) return;
        playerActions.updateStatus("playing");
        const trackId = getPlayerState().current?.ytId;
        if (trackId) {
          if (activeTrack.current !== trackId) {
            activeTrack.current = trackId;
            lastProgress.current = 0;
            completed.current = false;
            const isReplay = recentTracks.current.slice(-2).includes(trackId);
            trackEvent({ type: isReplay ? "replay" : "play_start", trackId, durationSec: provider.getDuration(), positionSec: provider.getPosition() });
            recentTracks.current = [...recentTracks.current, trackId].slice(-3);
          }
          lastTick.current = Date.now();
        }
      }
      else if (event === "paused") { if (getPlayerState().current) playerActions.updateStatus("paused"); }
      else if (event === "buffering") playerActions.updateStatus("buffering");
      else if (event === "error") {
        playerActions.updateStatus("error");
        const trackId = getPlayerState().current?.ytId;
        if (trackId) trackEvent({ type: "playback_error", trackId });
      }
      else if (event === "autoplayblocked") playerActions.updateStatus("blocked");
      else if (event === "ended") {
        const trackId = getPlayerState().current?.ytId;
        if (trackId && !completed.current) {
          completed.current = true;
          trackEvent({ type: "play_complete", trackId, listenedSec: getListenedSeconds(trackId), durationSec: provider.getDuration(), positionSec: provider.getDuration() });
        }
        if (!playerActions.stopAtTrackEnd()) playerActions.next(true);
      }
      if (typeof value === "string" && event === "error") console.error("Pulse player error:", value);
    }));
    const timer = window.setInterval(() => {
      playerActions.tickSleepTimer();
      if (getPlayerState().status === "playing") {
        const current = getPlayerState();
        const position = provider.getPosition();
        const duration = provider.getDuration();
        playerActions.updateTime(position, duration);
        const trackId = current.current?.ytId;
        const now = Date.now();
        const elapsed = lastTick.current ? Math.min((now - lastTick.current) / 1000, 2) : 0;
        lastTick.current = now;
        if (trackId) {
          const before = getListenedSeconds(trackId);
          addListenedSeconds(trackId, elapsed);
          const listened = before + elapsed;
          if (!completed.current && duration > 0 && listened / duration >= 0.85) {
            completed.current = true;
            trackEvent({ type: "play_complete", trackId, listenedSec: listened, durationSec: duration, positionSec: position });
          }
          if (listened - lastProgress.current >= 15) {
            lastProgress.current = listened;
            trackEvent({ type: "play_progress", trackId, listenedSec: listened, durationSec: duration, positionSec: position });
          }
        }
      } else lastTick.current = 0;
    }, 1000);
    return () => {
      window.clearInterval(timer);
      unsubscribe.forEach((remove) => remove());
      playerActions.detach(provider);
      provider.destroy();
    };
  // Player is mounted once at the root shell; status updates are handled by the store.
  }, []);
  const dockHidden = !dockVisible || status === "idle";
  return <div className={`youtube-player-dock ${dockVisible ? "" : "youtube-player-hidden"}`} aria-label={dockHidden ? undefined : "YouTube video player"} data-status={status} aria-hidden={dockHidden}><div ref={mountRef} /></div>;
}
