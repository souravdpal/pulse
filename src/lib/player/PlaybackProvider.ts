import type { Track } from "@/lib/music";

export type PlaybackEvent = "ready" | "playing" | "paused" | "ended" | "buffering" | "error" | "autoplayblocked" | "timeupdate";

export type PlaybackListener = (value?: number | string) => void;

export interface PlaybackProvider {
  load(track: Track, options?: { startSeconds?: number }): void;
  play(): void;
  pause(): void;
  seek(seconds: number): void;
  setVolume(volume: number): void;
  getPosition(): number;
  getDuration(): number;
  on(event: PlaybackEvent, listener: PlaybackListener): () => void;
  destroy(): void;
}
