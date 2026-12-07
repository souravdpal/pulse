"use client";

import { useSyncExternalStore } from "react";
import type { PlaybackProvider } from "./PlaybackProvider";
import type { Track } from "@/lib/music";
import { getListenedSeconds, trackEvent } from "@/lib/tracking/tracker";

export type PlayerStatus = "idle" | "loading" | "playing" | "paused" | "buffering" | "blocked" | "error";
type SleepTimer = number | "end" | null;
export type QueueSource = "standard" | "playlist";
type PlayerState = { current: Track | null; queue: Track[]; index: number; queueSource: QueueSource; status: PlayerStatus; position: number; duration: number; volume: number; repeat: "off" | "all" | "one"; shuffle: boolean; dockVisible: boolean; sleepTimer: SleepTimer };
const initial: PlayerState = { current: null, queue: [], index: -1, queueSource: "standard", status: "idle", position: 0, duration: 0, volume: 0.8, repeat: "off", shuffle: false, dockVisible: true, sleepTimer: null };
let state = initial;
let provider: PlaybackProvider | null = null;
const subscribers = new Set<() => void>();
let radioLoading = false;
const setState = (next: Partial<PlayerState>) => { state = { ...state, ...next }; subscribers.forEach((subscriber) => subscriber()); };

export const playerActions = {
  clear() { provider?.pause(); setState({ ...initial, volume: state.volume }); },
  attach(nextProvider: PlaybackProvider) { provider = nextProvider; },
  detach(oldProvider: PlaybackProvider) { if (provider === oldProvider) provider = null; },
  playTrack(track: Track, queue: Track[] = [track], index = 0, queueSource: QueueSource = "standard") {
    const ytId = track.ytId;
    if (!ytId) return;
    setState({ current: track, queue, index, queueSource, status: "loading", position: 0, duration: 0 });
    provider?.load(ytId);
    provider?.play();
  },
  play() {
    if (state.current?.ytId && state.position > 0) provider?.load(state.current.ytId, { startSeconds: state.position });
    provider?.play();
    setState({ status: "loading" });
  },
  pause() { provider?.pause(); setState({ status: "paused" }); },
  seek(position: number) {
    if (state.current?.ytId) trackEvent({ type: "seek", trackId: state.current.ytId, positionSec: position, durationSec: state.duration, listenedSec: getListenedSeconds(state.current.ytId) });
    provider?.seek(position); setState({ position });
  },
  setVolume(volume: number) { provider?.setVolume(volume); setState({ volume }); },
  updateTime(position: number, duration: number) { setState({ position, duration }); },
  updateStatus(status: PlayerStatus) { setState({ status }); },
  restore(value: Partial<PlayerState>) { setState({ ...value, status: "paused" }); },
  setModes(value: { repeat: "off" | "all" | "one"; shuffle: boolean }) { setState(value); },
  toggleShuffle() { setState({ shuffle: !state.shuffle }); },
  cycleRepeat() { setState({ repeat: state.repeat === "off" ? "all" : state.repeat === "all" ? "one" : "off" }); },
  setSleepTimer(timer: SleepTimer) {
    setState({ sleepTimer: timer });
    if (typeof window !== "undefined") {
      if (timer === null) window.localStorage.removeItem("pulse:sleep-timer");
      else window.localStorage.setItem("pulse:sleep-timer", String(timer));
    }
  },
  tickSleepTimer(now = Date.now()) {
    if (typeof state.sleepTimer === "number" && state.sleepTimer <= now) {
      provider?.pause();
      setState({ status: "paused", sleepTimer: null });
      if (typeof window !== "undefined") window.localStorage.removeItem("pulse:sleep-timer");
    }
  },
  stopAtTrackEnd() {
    if (state.sleepTimer !== "end") return false;
    provider?.pause();
    setState({ status: "paused", sleepTimer: null });
    if (typeof window !== "undefined") window.localStorage.removeItem("pulse:sleep-timer");
    return true;
  },
  setDockVisible(dockVisible: boolean) { setState({ dockVisible }); if (typeof window !== "undefined") window.localStorage.setItem("pulse:video-dock-visible", String(dockVisible)); },
  next(ended = false) {
    if (!state.queue.length) return;
    const trackId = state.current?.ytId;
    if (!ended && trackId) {
      const listenedSec = getListenedSeconds(trackId);
      if (listenedSec < 30 || (state.duration > 0 && listenedSec / state.duration < 0.4)) {
        trackEvent({ type: "skip", trackId, listenedSec, durationSec: state.duration, positionSec: state.position });
      }
    }
    if (state.repeat === "one") { this.seek(0); this.play(); return; }
    let nextIndex = state.index + 1;
    if (state.shuffle && state.queue.length > 1) {
      const choices = state.queue.map((_, index) => index).filter((index) => index !== state.index);
      nextIndex = choices[Math.floor(Math.random() * choices.length)];
    } else if (nextIndex >= state.queue.length) {
      if (state.repeat !== "all") {
        this.pause();
        const seed = state.current?.ytId;
        if (ended && state.queueSource !== "playlist" && seed && !radioLoading) {
          radioLoading = true;
          void fetch("/api/settings", { cache: "no-store" }).then((response) => response.ok ? response.json() : null).then(async (settings) => {
            if (!settings?.settings?.autoplay) return;
            const response = await fetch(`/api/recommend?seed=${encodeURIComponent(seed)}`, { cache: "no-store" });
            if (!response.ok) return;
            const data = await response.json();
            const items = Array.isArray(data?.tracks) ? data.tracks as Array<{ id:string; ytId:string; title:string; artist:string; durationSec:number; cover:string; genre?:string|null }> : [];
            const queue = items.map((item,index) => ({ id:item.id, ytId:item.ytId, title:item.title, artist:item.artist, album:item.genre ?? "Pulse Radio", duration:`${Math.floor(item.durationSec/60)}:${String(item.durationSec%60).padStart(2,"0")}`, color:["#829275","#b78569","#8783a1","#c18e63"][index%4], image:item.cover }));
            if (queue.length) this.playTrack(queue[0], queue, 0);
          }).catch(() => undefined).finally(() => { radioLoading = false; });
        }
        return;
      }
      nextIndex = 0;
    }
    this.playTrack(state.queue[nextIndex], state.queue, nextIndex);
  },
  previous() {
    if (!state.queue.length) return;
    if (state.position > 3) { this.seek(0); return; }
    const index = Math.max(0, state.index - 1);
    this.playTrack(state.queue[index], state.queue, index);
  },
};

export function getPlayerState() { return state; }
export function usePlayer() { return useSyncExternalStore((callback) => { subscribers.add(callback); return () => subscribers.delete(callback); }, () => state, () => initial); }
