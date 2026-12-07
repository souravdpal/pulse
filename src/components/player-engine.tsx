"use client";

import { useEffect, useRef } from "react";
import { getPlayerState, usePlayer, playerActions } from "@/lib/player/usePlayer";
import { HybridPlaybackProvider } from "@/lib/player/HybridPlaybackProvider";
import type { PlaybackEvent } from "@/lib/player/PlaybackProvider";
import { addListenedSeconds, getListenedSeconds, trackEvent } from "@/lib/tracking/tracker";
import { resolveAudioSource } from "@/lib/audio/source";
import { useRouter } from "next/navigation";

const events: PlaybackEvent[] = ["ready", "playing", "paused", "ended", "buffering", "error", "autoplayblocked", "timeupdate"];

export function PlayerEngine() {
  const router = useRouter();
  const mountRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const { status, current: currentTrack, duration: trackDuration, position: trackPosition } = usePlayer();
  const activeTrack = useRef("");
  const lastTick = useRef(0);
  const lastProgress = useRef(0);
  const completed = useRef(false);
  const recentTracks = useRef<string[]>([]);
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    const session = navigator.mediaSession;
    const track = currentTrack;
    const resolved = track ? resolveAudioSource(track) : null;
    if (!resolved || typeof MediaMetadata === "undefined") {
      const session = navigator.mediaSession;
      session.metadata = null;
      session.playbackState = "none";
      for (const action of ["play", "pause", "previoustrack", "nexttrack", "seekto", "seekbackward", "seekforward"] as MediaSessionAction[]) {
        try { session.setActionHandler(action, null); } catch { /* Unsupported actions may not have handlers. */ }
      }
      try { session.setPositionState(); } catch { /* Supported browsers clear stale position state here. */ }
      return;
    }
    const artwork = resolved.artwork ? [{ src: resolved.artwork, sizes: "512x512", type: "image/jpeg" }] : [];
    session.metadata = new MediaMetadata({ title: resolved.title, artist: resolved.artist, album: resolved.album, artwork });
    session.playbackState = status === "playing" ? "playing" : status === "paused" ? "paused" : "none";
    try {
      if (trackDuration > 0 && Number.isFinite(trackPosition)) {
        session.setPositionState({ duration: trackDuration, playbackRate: 1, position: Math.min(trackPosition, trackDuration) });
      }
    } catch { /* Some WebViews expose Media Session without position state support. */ }
  }, [currentTrack, trackDuration, trackPosition, status]);
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    const track = currentTrack;
    if (!track || !resolveAudioSource(track)) return;
    const session = navigator.mediaSession;
    const actions: MediaSessionAction[] = ["play", "pause", "previoustrack", "nexttrack", "seekto", "seekbackward", "seekforward"];
    const openNowPlaying = () => {
      if (window.location.pathname !== "/now-playing") router.push("/now-playing");
    };
    const handlers: Partial<Record<MediaSessionAction, MediaSessionActionHandler>> = {
      play: () => { openNowPlaying(); playerActions.play(); },
      pause: () => playerActions.pause(),
      previoustrack: () => { openNowPlaying(); playerActions.previous(); },
      nexttrack: () => { openNowPlaying(); playerActions.next(); },
      seekto: (details) => { if (typeof details.seekTime === "number") playerActions.seek(details.seekTime); },
      seekbackward: (details) => playerActions.seek(Math.max(0, getPlayerState().position - (details.seekOffset ?? 10))),
      seekforward: (details) => playerActions.seek(Math.min(getPlayerState().duration, getPlayerState().position + (details.seekOffset ?? 10))),
    };
    for (const action of actions) {
      try { session.setActionHandler(action, handlers[action] ?? null); } catch { /* The browser or WebView may not support every action. */ }
    }
    return () => { for (const action of actions) { try { session.setActionHandler(action, null); } catch { /* Unsupported action. */ } } };
  }, [currentTrack, router]);
  useEffect(() => {
    window.localStorage.removeItem("pulse:video-dock-visible");
    const sleepTimer = window.localStorage.getItem("pulse:sleep-timer");
    if (sleepTimer === "end") playerActions.setSleepTimer("end");
    else if (sleepTimer && Number.isFinite(Number(sleepTimer)) && Number(sleepTimer) > Date.now()) playerActions.setSleepTimer(Number(sleepTimer));
    else if (sleepTimer) window.localStorage.removeItem("pulse:sleep-timer");
  }, []);
  useEffect(() => {
    const openNowPlaying = () => {
      if (window.location.pathname !== "/now-playing") router.push("/now-playing");
    };
    window.addEventListener("pulse:show-now-playing", openNowPlaying);
    return () => window.removeEventListener("pulse:show-now-playing", openNowPlaying);
  }, [router]);
  useEffect(() => {
    const onNativeTransport = (event: Event) => {
      const detail = (event as CustomEvent<{ id?: string; state?: string; position?: number; duration?: number }>).detail;
      const status = detail.state === "playing" ? "playing" : detail.state === "buffering" ? "buffering" : detail.state === "error" ? "error" : "paused";
      playerActions.syncNative(detail.id ?? "", status, (detail.position ?? 0) / 1000, (detail.duration ?? 0) / 1000);
      if (detail.state === "playing" && window.location.pathname !== "/now-playing") router.push("/now-playing");
    };
    window.addEventListener("pulse-native-transport", onNativeTransport);
    return () => window.removeEventListener("pulse-native-transport", onNativeTransport);
  }, [router]);
  useEffect(() => {
    const mount = mountRef.current;
    const audio = audioRef.current;
    if (!mount || !audio) return;
    const provider = new HybridPlaybackProvider(mount, audio);
    playerActions.attach(provider);
    const unsubscribe = events.map((event) => provider.on(event, (value) => {
      if (event === "ready") playerActions.setVolume(getPlayerState().volume);
      else if (event === "playing") {
        if (!getPlayerState().current) return;
        playerActions.updateStatus("playing");
        const trackId = getPlayerState().current?.ytId ?? getPlayerState().current?.id;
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
        const trackId = getPlayerState().current?.ytId ?? getPlayerState().current?.id;
        if (trackId) trackEvent({ type: "playback_error", trackId });
      }
      else if (event === "autoplayblocked") playerActions.updateStatus("blocked");
      else if (event === "ended") {
        const trackId = getPlayerState().current?.ytId ?? getPlayerState().current?.id;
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
        const trackId = current.current?.ytId ?? current.current?.id;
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
  const audioActive = Boolean(currentTrack && resolveAudioSource(currentTrack));
  return <><audio ref={audioRef} className="audio-source-element" preload="metadata" aria-label="Pulse audio playback" /><div className="youtube-player-dock youtube-player-hidden" data-status={status} aria-hidden="true" style={audioActive ? { display: "none" } : undefined}><div ref={mountRef} /></div></>;
}
