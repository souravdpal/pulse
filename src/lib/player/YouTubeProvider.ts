import type { PlaybackEvent, PlaybackListener, PlaybackProvider } from "./PlaybackProvider";
import type { Track } from "@/lib/music";

type YTState = { PLAYING: number; PAUSED: number; ENDED: number; BUFFERING: number; CUED: number };
type YTPlayer = {
  loadVideoById(input: { videoId: string; startSeconds?: number }): void;
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  setVolume(volume: number): void;
  getCurrentTime(): number;
  getDuration(): number;
  destroy(): void;
};
type YTNamespace = { Player: new (element: HTMLElement, options: Record<string, unknown>) => YTPlayer; PlayerState: YTState };
declare global { interface Window { YT?: YTNamespace; onYouTubeIframeAPIReady?: () => void } }

const API_URL = "https://www.youtube.com/iframe_api";
let apiPromise: Promise<YTNamespace> | undefined;

function loadApi(): Promise<YTNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (apiPromise) return apiPromise;
  apiPromise = new Promise((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      if (window.YT?.Player) resolve(window.YT);
      else reject(new Error("YouTube player API did not initialize."));
    };
    let script = document.querySelector<HTMLScriptElement>(`script[src="${API_URL}"]`);
    if (!script) {
      script = document.createElement("script");
      script.src = API_URL;
      script.async = true;
      script.onerror = () => reject(new Error("Could not load YouTube player API."));
      document.head.appendChild(script);
    }
  });
  return apiPromise;
}

export class YouTubeProvider implements PlaybackProvider {
  private readonly mount: HTMLElement;
  private player?: YTPlayer;
  private ready = false;
  private queuedVideo?: { videoId: string; startSeconds: number };
  private playWhenReady = false;
  private initializing = false;
  private destroyed = false;
  private readonly listeners = new Map<PlaybackEvent, Set<PlaybackListener>>();

  constructor(mount: HTMLElement) { this.mount = mount; }

  private async initialize(initialVideoId: string) {
    if (this.initializing || this.destroyed) return;
    this.initializing = true;
    try {
      const YT = await loadApi();
      if (this.destroyed) return;
      this.player = new YT.Player(this.mount, {
        width: "200",
        height: "200",
        videoId: initialVideoId,
        playerVars: {
          autoplay: 0,
          controls: 0,
          disablekb: 1,
          enablejsapi: 1,
          fs: 1,
          modestbranding: 1,
          playsinline: 1,
          rel: 0,
          origin: window.location.origin,
        },
        events: {
          onReady: () => {
            if (this.destroyed) return;
            this.ready = true;
            this.emit("ready");
            if (this.queuedVideo?.videoId !== initialVideoId && this.queuedVideo && typeof this.player?.loadVideoById === "function") this.player.loadVideoById(this.queuedVideo);
            if (this.playWhenReady && typeof this.player?.playVideo === "function") { this.player.playVideo(); this.playWhenReady = false; }
          },
          onStateChange: (event: { data: number }) => this.onState(event.data),
          onError: (event: { data: number }) => this.emit("error", event.data),
          onAutoplayBlocked: () => this.emit("autoplayblocked"),
        },
      });
    } catch (error) {
      this.initializing = false;
      if (!this.destroyed) this.emit("error", error instanceof Error ? error.message : "Player unavailable");
    }
  }

  private onState(state: number) {
    const states = window.YT?.PlayerState;
    if (!states) return;
    if (state === states.PLAYING) this.emit("playing");
    else if (state === states.PAUSED) this.emit("paused");
    else if (state === states.ENDED) this.emit("ended");
    else if (state === states.BUFFERING || state === states.CUED) this.emit("buffering");
  }

  private emit(event: PlaybackEvent, value?: number | string) { this.listeners.get(event)?.forEach((listener) => listener(value)); }
  load(track: Track, options: { startSeconds?: number } = {}) {
    const videoId = track.ytId;
    if (!videoId) { this.emit("error", "This track has no YouTube video ID."); return; }
    const startSeconds = Math.max(0, options.startSeconds ?? 0);
    this.queuedVideo = { videoId, startSeconds };
    if (this.ready && typeof this.player?.loadVideoById === "function") this.player.loadVideoById({ videoId, startSeconds });
    else if (!this.initializing) void this.initialize(videoId);
  }
  play() { if (this.ready && typeof this.player?.playVideo === "function") this.player.playVideo(); else this.playWhenReady = true; }
  pause() { if (this.ready && typeof this.player?.pauseVideo === "function") this.player.pauseVideo(); else this.playWhenReady = false; }
  seek(seconds: number) { if (this.ready && typeof this.player?.seekTo === "function") this.player.seekTo(Math.max(0, seconds), true); }
  setVolume(volume: number) { if (this.ready && typeof this.player?.setVolume === "function") this.player.setVolume(Math.round(Math.min(1, Math.max(0, volume)) * 100)); }
  getPosition() { return this.ready && typeof this.player?.getCurrentTime === "function" ? this.player.getCurrentTime() : 0; }
  getDuration() { return this.ready && typeof this.player?.getDuration === "function" ? this.player.getDuration() : 0; }
  on(event: PlaybackEvent, listener: PlaybackListener) {
    const group = this.listeners.get(event) ?? new Set<PlaybackListener>();
    group.add(listener);
    this.listeners.set(event, group);
    return () => group.delete(listener);
  }
  destroy() { this.destroyed = true; if (typeof this.player?.destroy === "function") this.player.destroy(); this.ready = false; this.player = undefined; }
}
