import type { Track } from "@/lib/music";
import { highQualityArtwork } from "@/lib/music";

type PythonMusicResult = {
  id: string;
  videoId: string;
  title: string;
  artist: string;
  artistId?: string;
  album?: string;
  duration?: string;
  durationSeconds?: number | null;
  thumbnail?: string;
  views?: number;
  score?: number;
  rank?: number;
  reason?: string;
  source?: string;
  url?: string;
  explicit?: boolean;
};
export type ExternalTrack = Omit<Track, "ytId"> & { ytId: string } & {
  channelId: string;
  durationSec: number;
  viewCount: number | null;
  genre: string | null;
  score: number;
  rank: number;
  reason: string;
  explicit: boolean;
};
export type ExternalArtistProfile = {
  artist: { id: string; name: string; thumbnail: string; description: string; monthlyListeners: string };
  tracks: Array<{ id: string; ytId: string; title: string; artist: string; durationSec: number; cover: string; score: number; reason: string }>;
  relatedArtists: Array<{ id: string; name: string; thumbnail: string; subscribers?: string }>;
};

function inferGenre(query: string): string | null {
  const terms = ["lofi", "lo-fi", "chill", "ambient", "rock", "pop", "punjabi", "jazz", "soul", "hip-hop", "indie"];
  return terms.find((term) => query.toLowerCase().includes(term))?.replace("lo-fi", "lofi") ?? null;
}

function apiBaseUrl() {
  // VERCEL_URL can point at a protected preview deployment. Server-to-server
  // requests to that hostname may receive Vercel's HTML login page instead of
  // the Python function response. Prefer the project production alias when it
  // is available; local Vercel development still uses VERCEL_URL.
  if (process.env.VERCEL_ENV === "production" && process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  }
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  if (process.env.PYTHON_API_BASE_URL) return process.env.PYTHON_API_BASE_URL;
  return "http://127.0.0.1:3001";
}

export async function searchYouTubeMusic(query: string, limit = 20, options: { type?: "songs" | "mixes"; showExplicit?: boolean } = {}): Promise<ExternalTrack[]> {
  const endpoint = new URL("/api/yt_finder", apiBaseUrl());
  endpoint.searchParams.set("query", query);
  endpoint.searchParams.set("limit", String(Math.max(1, Math.min(40, limit))));
  endpoint.searchParams.set("ranked", "1");
  endpoint.searchParams.set("type", options.type ?? "songs");
  endpoint.searchParams.set("explicit", options.showExplicit ? "1" : "0");
  const response = await fetch(endpoint, { cache: "no-store", signal: AbortSignal.timeout(8_000) });
  if (!response.ok) throw new Error(`YouTube Music search failed with status ${response.status}.`);
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    throw new Error(`YouTube Music search returned ${contentType || "an unexpected response"} instead of JSON.`);
  }
  const result = await response.json() as unknown;
  if (!Array.isArray(result)) throw new Error("YouTube Music returned an invalid result list.");
  const genre = inferGenre(query);
  const colors = ["#829275", "#b78569", "#8783a1", "#c18e63"];
  return result.filter((item): item is PythonMusicResult => !!item && typeof item === "object" && typeof item.videoId === "string" && typeof item.title === "string").map((item, index) => {
    const durationSec = typeof item.durationSeconds === "number" ? item.durationSeconds : 0;
    return {
      id: item.id,
      ytId: item.videoId,
      title: item.title,
      artist: item.artist || "Unknown artist",
      album: item.album || "YouTube Music",
      duration: item.duration || `${Math.floor(durationSec / 60)}:${String(durationSec % 60).padStart(2, "0")}`,
      color: colors[index % colors.length],
      image: highQualityArtwork(item.thumbnail, item.videoId),
      channelId: item.artistId || "",
      durationSec,
      viewCount: typeof item.views === "number" ? item.views : null,
      genre,
      score: Number(item.score) || 0,
      rank: Number(item.rank) || index + 1,
      reason: item.reason || "YouTube Music match",
      explicit: item.explicit === true,
    };
  });
}

export async function getYouTubeArtistProfile(artistId: string): Promise<ExternalArtistProfile> {
  const endpoint = new URL("/api/yt_finder", apiBaseUrl());
  endpoint.searchParams.set("type", "artist-profile");
  endpoint.searchParams.set("artist_id", artistId);
  const response = await fetch(endpoint, { cache: "no-store", signal: AbortSignal.timeout(8_000) });
  if (!response.ok) throw new Error(`YouTube Music artist lookup failed with status ${response.status}.`);
  const profile = await response.json() as {
    artist?: ExternalArtistProfile["artist"];
    tracks?: Array<{ id: string; videoId: string; title: string; artist: string; durationSeconds?: number | null; thumbnail?: string; score?: number; reason?: string }>;
    relatedArtists?: ExternalArtistProfile["relatedArtists"];
  };
  if (!profile.artist || !Array.isArray(profile.tracks)) throw new Error("YouTube Music returned an invalid artist profile.");
  return {
    artist: profile.artist,
    tracks: profile.tracks.filter((track) => /^[A-Za-z0-9_-]{11}$/.test(track.videoId)).map((track) => ({
      id: track.id,
      ytId: track.videoId,
      title: track.title,
      artist: track.artist,
      durationSec: Number(track.durationSeconds) || 0,
      cover: highQualityArtwork(track.thumbnail, track.videoId),
      score: Math.max(0, Math.min(100, Number(track.score) || 0)),
      reason: track.reason || "Artist catalog",
    })),
    relatedArtists: profile.relatedArtists ?? [],
  };
}

export function normalizeSearch(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\bft\.?\b/g, "feat").replace(/[^\p{L}\p{N}\s-]/gu, " ").replace(/\s+/g, " ").trim().replace(/\bthe weekend\b/g, "the weeknd");
}
