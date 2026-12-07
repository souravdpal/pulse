import type { Track } from "@/lib/music";
import type { PlaybackEvent, PlaybackListener, PlaybackProvider } from "./PlaybackProvider";
import { HTMLAudioProvider } from "./HTMLAudioProvider";
import { resolveAudioSource } from "@/lib/audio/source";
import { YouTubeProvider } from "./YouTubeProvider";

const events: PlaybackEvent[] = ["ready", "playing", "paused", "ended", "buffering", "error", "autoplayblocked", "timeupdate"];

/** Routes licensed/direct audio tracks to HTMLAudioElement and YouTube tracks to the foreground iframe. */
export class HybridPlaybackProvider implements PlaybackProvider {
  private readonly audio: HTMLAudioProvider;
  private readonly youtube: YouTubeProvider;
  private readonly listeners = new Map<PlaybackEvent, Set<PlaybackListener>>();
  private readonly unsubscribers: Array<() => void> = [];
  private active: PlaybackProvider;
  private activeKind: "audio" | "youtube" = "youtube";
  private nativeActive = false;
  private nativePosition = 0;
  private nativeDuration = 0;
  private readonly previousNativeHandler = window.__nativeTransport;

  constructor(mount: HTMLElement, audioElement: HTMLAudioElement) {
    this.youtube = new YouTubeProvider(mount);
    this.audio = new HTMLAudioProvider(audioElement);
    this.active = this.youtube;
    this.bind(this.audio, "audio");
    this.bind(this.youtube, "youtube");
    window.__nativeTransport = (json) => {
      this.previousNativeHandler?.(json);
      if (!this.nativeActive) return;
      try {
        const state = JSON.parse(json) as { state: string; position: number; duration: number; index: number };
        this.nativePosition = state.position / 1000;
        this.nativeDuration = state.duration / 1000;
        if (state.state === "playing") this.emit("playing");
        else if (state.state === "paused") this.emit("paused");
        else if (state.state === "buffering") this.emit("buffering");
        else if (state.state === "ended") this.emit("ended");
        else if (state.state === "error") this.emit("error", "Native playback failed.");
        this.emit("timeupdate", this.nativePosition);
        window.dispatchEvent(new CustomEvent("pulse-native-transport", { detail: state }));
      } catch { /* Ignore malformed native state events. */ }
    };
  }

  load(track: Track, options: { startSeconds?: number; queue?: Track[]; index?: number } = {}) {
    if (resolveAudioSource(track)) {
      const native = typeof window !== "undefined" ? window.NativePlayer : undefined;
      if (native) {
        this.audio.pause();
        if (this.active !== this.youtube) this.active.pause();
        this.activeKind = "audio";
        this.nativeActive = true;
        const queue = options.queue ?? [track];
        const directQueue = queue.map((item, index) => ({ item, index, source: resolveAudioSource(item) })).filter((entry) => entry.source);
        const startIndex = Math.max(0, directQueue.findIndex((entry) => entry.item.id === track.id));
        const items = directQueue.map(({ item, source }) => ({ id: item.id, url: source!.url, title: source!.title, artist: source!.artist, album: source!.album, artwork: source!.artwork }));
        native.load(JSON.stringify(items), startIndex, false);
        return;
      }
      this.nativeActive = false;
      if (this.active !== this.audio) this.active.pause();
      this.active = this.audio;
      this.activeKind = "audio";
      this.audio.load(track, options);
      return;
    }
    if (track.ytId) {
      if (this.nativeActive) window.NativePlayer?.pause();
      if (this.nativeActive) window.NativePlayer?.pause();
      this.nativeActive = false;
      if (this.active !== this.youtube) this.active.pause();
      this.active = this.youtube;
      this.activeKind = "youtube";
      this.youtube.load(track, options);
      return;
    }
    this.emit("error", "This track has no playable audio source.");
  }
  play() { if (this.nativeActive) window.NativePlayer?.play(); else this.active.play(); }
  pause() { if (this.nativeActive) window.NativePlayer?.pause(); else this.active.pause(); }
  seek(seconds: number) { if (this.nativeActive) window.NativePlayer?.seek(seconds); else this.active.seek(seconds); }
  setVolume(volume: number) { this.audio.setVolume(volume); this.youtube.setVolume(volume); }
  getPosition() { return this.nativeActive ? this.nativePosition : this.active.getPosition(); }
  getDuration() { return this.nativeActive ? this.nativeDuration : this.active.getDuration(); }
  isDirectAudioActive() { return this.activeKind === "audio"; }
  on(event: PlaybackEvent, listener: PlaybackListener) {
    const group = this.listeners.get(event) ?? new Set<PlaybackListener>();
    group.add(listener);
    this.listeners.set(event, group);
    return () => group.delete(listener);
  }
  destroy() {
    this.unsubscribers.forEach((unsubscribe) => unsubscribe());
    window.__nativeTransport = this.previousNativeHandler;
    this.audio.destroy();
    this.youtube.destroy();
    this.listeners.clear();
  }
  private bind(provider: PlaybackProvider, kind: "audio" | "youtube") {
    for (const event of events) {
      this.unsubscribers.push(provider.on(event, (value) => {
        if (this.activeKind === kind) this.emit(event, value);
      }));
    }
  }
  private emit(event: PlaybackEvent, value?: number | string) {
    this.listeners.get(event)?.forEach((listener) => listener(value));
  }
}
