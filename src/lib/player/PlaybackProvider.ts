import type { Track } from "@/lib/music";

export type PlaybackEvent = "ready" | "playing" | "paused" | "ended" | "buffering" | "error" | "autoplayblocked" | "timeupdate";

export type PlaybackListener = (value?: number | string) => void;

declare global {
  interface Window {
    NativePlayer?: { load(queueJson: string, index: number, play: boolean): void; play(): void; pause(): void; seek(seconds: number): void };
    __nativeTransport?: (json: string) => void;
  }
}

export interface PlaybackProvider {
  load(track: Track, options?: { startSeconds?: number; queue?: Track[]; index?: number }): void;
  play(): void;
  pause(): void;
  seek(seconds: number): void;
  setVolume(volume: number): void;
  getPosition(): number;
  getDuration(): number;
  on(event: PlaybackEvent, listener: PlaybackListener): () => void;
  destroy(): void;
}
