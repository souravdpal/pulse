import type { Track } from "@/lib/music";
import type { PlaybackEvent, PlaybackListener, PlaybackProvider } from "./PlaybackProvider";
import { resolveAudioSource, type ResolvedAudio } from "@/lib/audio/source";

type AudioElementLike = Pick<HTMLAudioElement,
  "src" | "currentSrc" | "currentTime" | "duration" | "volume" | "paused" | "preload" |
  "load" | "play" | "pause" | "removeAttribute" | "addEventListener" | "removeEventListener"
>;

const eventNames: Array<[keyof HTMLMediaElementEventMap, PlaybackEvent]> = [
  ["loadedmetadata", "ready"], ["canplay", "ready"], ["playing", "playing"], ["pause", "paused"],
  ["ended", "ended"], ["waiting", "buffering"], ["stalled", "buffering"], ["timeupdate", "timeupdate"],
];

export class HTMLAudioProvider implements PlaybackProvider {
  private readonly audio: AudioElementLike;
  private readonly listeners = new Map<PlaybackEvent, Set<PlaybackListener>>();
  private readonly handlers = new Map<keyof HTMLMediaElementEventMap, EventListener>();
  private resolved: ResolvedAudio | null = null;
  private pendingSeek: number | null = null;
  private destroyed = false;

  constructor(audio: HTMLAudioElement) {
    this.audio = audio;
    audio.preload = "metadata";
    for (const [nativeName, eventName] of eventNames) {
      const handler: EventListener = () => {
        if (this.destroyed) return;
        if (nativeName === "loadedmetadata") {
          if (this.pendingSeek !== null) {
            const offset = this.pendingSeek;
            this.pendingSeek = null;
            this.seek(offset);
          }
          this.emit("ready");
        }
        else if (nativeName === "canplay") this.emit("ready");
        else if (nativeName === "timeupdate") this.emit("timeupdate");
        else this.emit(eventName);
      };
      this.handlers.set(nativeName, handler);
      audio.addEventListener(nativeName, handler);
    }
    const errorHandler: EventListener = () => {
      if (this.destroyed) return;
      const error = (audio as HTMLAudioElement).error;
      const message = error?.code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED
        ? "This audio format or URL is not supported."
        : "This audio URL could not be loaded. Check the link and try again.";
      this.emit("error", message);
    };
    this.handlers.set("error", errorHandler);
    audio.addEventListener("error", errorHandler);
  }

  load(track: Track, options: { startSeconds?: number } = {}) {
    const resolved = resolveAudioSource(track);
    if (!resolved) {
      this.emit("error", "This track has no direct audio source.");
      return;
    }
    const sameSource = this.resolved?.url === resolved.url && this.audio.currentSrc === resolved.url;
    this.resolved = resolved;
    if (!sameSource) {
      this.audio.pause();
      this.audio.src = resolved.url;
      this.audio.load();
    }
    this.pendingSeek = options.startSeconds && options.startSeconds > 0 ? options.startSeconds : null;
    if (this.pendingSeek !== null && sameSource) this.seek(this.pendingSeek);
  }

  play() {
    if (!this.resolved) {
      this.emit("error", "Choose a direct audio URL or a YouTube track to play.");
      return;
    }
    try {
      const result = this.audio.play();
      void result.catch((error: unknown) => {
        if (this.destroyed) return;
        if (error instanceof DOMException && error.name === "NotAllowedError") this.emit("autoplayblocked");
        else if (!(error instanceof DOMException && error.name === "AbortError")) {
          this.emit("error", "Playback failed. Check your connection and tap play again.");
        }
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotAllowedError") this.emit("autoplayblocked");
      else this.emit("error", "Playback failed. Check your connection and tap play again.");
    }
  }

  pause() { this.audio.pause(); }
  seek(seconds: number) {
    const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
    const position = this.resolved?.duration ? Math.min(safe, this.resolved.duration) : safe;
    try { this.audio.currentTime = position; this.pendingSeek = null; } catch { this.pendingSeek = position; }
  }
  setVolume(volume: number) { this.audio.volume = Math.min(1, Math.max(0, volume)); }
  getPosition() { return Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : 0; }
  getDuration() {
    const mediaDuration = this.audio.duration;
    return Number.isFinite(mediaDuration) && mediaDuration > 0 ? mediaDuration : this.resolved?.duration ?? 0;
  }
  on(event: PlaybackEvent, listener: PlaybackListener) {
    const group = this.listeners.get(event) ?? new Set<PlaybackListener>();
    group.add(listener);
    this.listeners.set(event, group);
    return () => group.delete(listener);
  }
  destroy() {
    this.destroyed = true;
    this.audio.pause();
    for (const [name, handler] of this.handlers) this.audio.removeEventListener(name, handler);
    this.audio.removeAttribute("src");
    this.audio.load();
    this.listeners.clear();
  }
  private emit(event: PlaybackEvent, value?: number | string) {
    this.listeners.get(event)?.forEach((listener) => listener(value));
  }
}
