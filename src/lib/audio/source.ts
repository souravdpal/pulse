import type { Track } from "@/lib/music";

export type ResolvedAudio = {
  url: string;
  title: string;
  artist: string;
  album: string;
  artwork: string;
  duration: number;
  mimeType?: string;
};

/** A source resolves one Pulse track to a playable, authorized media URL. */
export interface AudioSource {
  readonly id: string;
  resolve(track: Track): ResolvedAudio | null;
}

function resolveUrl(value: string) {
  try {
    const base = typeof window === "undefined" ? "https://pulse.invalid" : window.location.origin;
    const url = new URL(value, base);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.href;
  } catch {
    return null;
  }
}

/** Default source: direct HTTPS/HTTP audio URLs attached to a Track. */
export const directUrlAudioSource: AudioSource = {
  id: "direct-url",
  resolve(track) {
    if (!track.audioUrl) return null;
    const url = resolveUrl(track.audioUrl.trim());
    if (!url) return null;
    const duration = Number.isFinite(track.durationSec) && track.durationSec! > 0
      ? track.durationSec!
      : track.duration.split(":").reduce((total, part) => total * 60 + (Number.parseInt(part, 10) || 0), 0);
    return {
      url,
      title: track.title,
      artist: track.artist,
      album: track.album || "Pulse",
      artwork: track.image,
      duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
      mimeType: track.audioMimeType,
    };
  },
};

const additionalSources: AudioSource[] = [];

/** Register another source adapter. Add its implementation in one file, then register it here. */
export function registerAudioSource(source: AudioSource) {
  if (additionalSources.some((candidate) => candidate.id === source.id) || source.id === directUrlAudioSource.id) {
    throw new Error(`Audio source "${source.id}" is already registered.`);
  }
  additionalSources.unshift(source);
  return () => {
    const index = additionalSources.indexOf(source);
    if (index >= 0) additionalSources.splice(index, 1);
  };
}

export function resolveAudioSource(track: Track): ResolvedAudio | null {
  for (const source of [...additionalSources, directUrlAudioSource]) {
    try {
      const resolved = source.resolve(track);
      if (resolved?.url) return resolved;
    } catch {
      // A failing source adapter should not block the remaining providers.
    }
  }
  return null;
}
