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

  constructor(mount: HTMLElement, audioElement: HTMLAudioElement) {
    this.youtube = new YouTubeProvider(mount);
    this.audio = new HTMLAudioProvider(audioElement);
    this.active = this.youtube;
    this.bind(this.audio, "audio");
    this.bind(this.youtube, "youtube");
  }

  load(track: Track, options: { startSeconds?: number } = {}) {
    if (resolveAudioSource(track)) {
      if (this.active !== this.audio) this.active.pause();
      this.active = this.audio;
      this.activeKind = "audio";
      this.audio.load(track, options);
      return;
    }
    if (track.ytId) {
      if (this.active !== this.youtube) this.active.pause();
      this.active = this.youtube;
      this.activeKind = "youtube";
      this.youtube.load(track, options);
      return;
    }
    this.emit("error", "This track has no playable audio source.");
  }
  play() { this.active.play(); }
  pause() { this.active.pause(); }
  seek(seconds: number) { this.active.seek(seconds); }
  setVolume(volume: number) { this.audio.setVolume(volume); this.youtube.setVolume(volume); }
  getPosition() { return this.active.getPosition(); }
  getDuration() { return this.active.getDuration(); }
  isDirectAudioActive() { return this.activeKind === "audio"; }
  on(event: PlaybackEvent, listener: PlaybackListener) {
    const group = this.listeners.get(event) ?? new Set<PlaybackListener>();
    group.add(listener);
    this.listeners.set(event, group);
    return () => group.delete(listener);
  }
  destroy() {
    this.unsubscribers.forEach((unsubscribe) => unsubscribe());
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
