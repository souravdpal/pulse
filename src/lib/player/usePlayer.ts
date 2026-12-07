"use client";

import { useSyncExternalStore } from "react";
import type { PlaybackProvider } from "./PlaybackProvider";
import type { Track } from "@/lib/music";
import { getListenedSeconds, trackEvent } from "@/lib/tracking/tracker";
import { nextQueueIndex, previousQueueIndex } from "./queue";

export type PlayerStatus = "idle" | "loading" | "playing" | "paused" | "buffering" | "blocked" | "error";
type SleepTimer = number | "end" | null;
export type QueueSource = "standard" | "playlist";
type PlayerState = { current: Track | null; queue: Track[]; index: number; queueSource: QueueSource; status: PlayerStatus; position: number; duration: number; volume: number; repeat: "off" | "all" | "one"; shuffle: boolean; sleepTimer: SleepTimer };
const initial: PlayerState = { current: null, queue: [], index: -1, queueSource: "standard", status: "idle", position: 0, duration: 0, volume: 0.8, repeat: "off", shuffle: false, sleepTimer: null };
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
    if (!track.audioUrl && !track.ytId) return;
    setState({ current: track, queue, index, queueSource, status: "loading", position: 0, duration: 0 });
    provider?.load(track, { queue, index });
    provider?.play();
  },
  playTrackAndOpen(track: Track, queue: Track[] = [track], index = 0, queueSource: QueueSource = "standard") {
    this.playTrack(track, queue, index, queueSource);
    if (typeof window !== "undefined") window.dispatchEvent(new Event("pulse:show-now-playing"));
  },
  playNext(track: Track) {
    if (!state.current || state.index < 0) {
      this.playTrackAndOpen(track, [track], 0);
      return;
    }
    const currentId = state.current.ytId;
    if (track.ytId === currentId) return;
    const queue = state.queue.filter((item) => item.ytId !== track.ytId);
    const currentIndex = queue.findIndex((item) => item.ytId === currentId);
    if (currentIndex < 0) {
      setState({ queue: [state.current, track], index: 0 });
      return;
    }
    queue.splice(currentIndex + 1, 0, track);
    setState({ queue, index: currentIndex });
  },
  addToQueue(track: Track) {
    if (state.queue.some((item) => item.ytId === track.ytId)) return;
    setState({ queue: [...state.queue, track] });
  },
  play() {
    if (state.current) provider?.load(state.current, { startSeconds: state.position });
    provider?.play();
    setState({ status: "loading" });
  },
  pause() { provider?.pause(); setState({ status: "paused" }); },
  seek(position: number) {
    const trackId = state.current?.ytId ?? state.current?.id;
    if (trackId) trackEvent({ type: "seek", trackId, positionSec: position, durationSec: state.duration, listenedSec: getListenedSeconds(trackId) });
    provider?.seek(position); setState({ position });
  },
  setVolume(volume: number) { provider?.setVolume(volume); setState({ volume }); },
  updateTime(position: number, duration: number) { setState({ position, duration }); },
  updateStatus(status: PlayerStatus) { setState({ status }); },
  syncNative(trackId: string, status: PlayerStatus, position: number, duration: number) {
    const index = state.queue.findIndex((track) => track.id === trackId);
    if (index >= 0) setState({ current: state.queue[index], index, status, position, duration });
    else setState({ status, position, duration });
  },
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
  next(ended = false) {
    if (!state.queue.length) return;
    const trackId = state.current?.ytId ?? state.current?.id;
    if (!ended && trackId) {
      const listenedSec = getListenedSeconds(trackId);
      if (listenedSec < 30 || (state.duration > 0 && listenedSec / state.duration < 0.4)) {
        trackEvent({ type: "skip", trackId, listenedSec, durationSec: state.duration, positionSec: state.position });
      }
    }
    const nextIndex = nextQueueIndex(state.index, state.queue.length, state.shuffle, state.repeat);
    if (nextIndex === null) {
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
          const queue = items.map((item,index) => ({ id:item.id, ytId:item.ytId, title:item.title, artist:item.artist, album:item.genre ?? "Pulse Radio", duration:`${Math.floor(item.durationSec/60)}:${String(item.durationSec%60).padStart(2,"0")}`, durationSec:item.durationSec, color:["#829275","#b78569","#8783a1","#c18e63"][index%4], image:item.cover }));
          if (queue.length) this.playTrack(queue[0], queue, 0);
        }).catch(() => undefined).finally(() => { radioLoading = false; });
      }
      return;
    }
    if (nextIndex === state.index) { this.seek(0); this.play(); return; }
    this.playTrack(state.queue[nextIndex], state.queue, nextIndex);
  },
  previous() {
    if (!state.queue.length) return;
    const previous = previousQueueIndex(state.index, state.position, state.queue.length);
    if (previous.restartCurrent) { this.seek(0); return; }
    this.playTrack(state.queue[previous.index], state.queue, previous.index);
  },
};

export function getPlayerState() { return state; }
export function usePlayer() { return useSyncExternalStore((callback) => { subscribers.add(callback); return () => subscribers.delete(callback); }, () => state, () => initial); }
