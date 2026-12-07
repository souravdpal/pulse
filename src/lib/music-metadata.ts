import { db } from "@/lib/db";
import { normalizeSearch } from "@/lib/youtube";

type AppleResult = {
  trackName?: string;
  artistName?: string;
  artistId?: number;
  primaryGenreName?: string;
  collectionName?: string;
  artworkUrl100?: string;
  trackViewUrl?: string;
};

export type AppleMatch = {
  trackName: string;
  artistName: string;
  artistId?: number;
  genre?: string;
  album?: string;
  artwork?: string;
  url?: string;
};

export type EnrichedArtist = {
  name: string;
  appleArtistId?: string;
  musicbrainzId?: string;
  tags: string[];
};

const memoryCache = new Map<string, { expiresAt: number; value: unknown }>();
const localProviderSlots = new Map<string, number>();

function normalizeArtist(value: string) {
  return normalizeSearch(value)
    .replace(/\bthe\s+weekend\b/g, "the weeknd")
    .replace(/\bweekend\b/g, "weeknd");
}

function similarity(left: string, right: string) {
  const a = normalizeArtist(left);
  const b = normalizeArtist(right);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const aTokens = new Set(a.split(" "));
  const bTokens = new Set(b.split(" "));
  const overlap = [...aTokens].filter((token) => bTokens.has(token)).length / Math.max(aTokens.size, bTokens.size);
  const rows = Array.from({ length: a.length + 1 }, () => Array<number>(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i += 1) rows[i][0] = i;
  for (let j = 0; j <= b.length; j += 1) rows[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  const edit = 1 - rows[a.length][b.length] / Math.max(a.length, b.length);
  return Math.max(edit, overlap * 0.94);
}

async function cached<T>(provider: string, key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const cacheKey = `${provider}:${key}`;
  const memory = memoryCache.get(cacheKey);
  if (memory && memory.expiresAt > Date.now()) return memory.value as T;
  try {
    const sql = db();
    const [row] = await sql`SELECT payload FROM music_metadata_cache WHERE provider=${provider} AND cache_key=${key} AND expires_at>now() LIMIT 1`;
    if (row?.payload) {
      const value = row.payload as T;
      memoryCache.set(cacheKey, { value, expiresAt: Date.now() + Math.min(ttlMs, 60 * 60_000) });
      return value;
    }
  } catch { /* The in-memory cache keeps metadata optional before migration is applied. */ }
  const value = await load();
  memoryCache.set(cacheKey, { value, expiresAt: Date.now() + ttlMs });
  try {
    await db()`INSERT INTO music_metadata_cache (provider,cache_key,payload,expires_at)
      VALUES (${provider},${key},${JSON.stringify(value)}::jsonb,now()+(${ttlMs}::bigint * interval '1 millisecond'))
      ON CONFLICT (provider,cache_key) DO UPDATE SET payload=EXCLUDED.payload,expires_at=EXCLUDED.expires_at`;
  } catch { /* The in-memory cache still limits repeat requests without persistence. */ }
  return value;
}

export async function searchAppleMusic(query: string): Promise<AppleMatch[]> {
  const key = normalizeSearch(query).slice(0, 120);
  if (!key) return [];
  try {
    return await cached("itunes", key, 12 * 60 * 60_000, async () => {
      const url = new URL("https://itunes.apple.com/search");
      url.searchParams.set("term", query);
      url.searchParams.set("entity", "song");
      url.searchParams.set("limit", "25");
      const country = process.env.ITUNES_COUNTRY?.trim().toUpperCase();
      url.searchParams.set("country", country && /^[A-Z]{2}$/.test(country) ? country : "IN");
      if (!await reserveProviderSlot("itunes", 3_100)) return [];
      const response = await fetch(url, { signal: AbortSignal.timeout(3500), headers: { Accept: "application/json" } });
      if (!response.ok) return [];
      const data = await response.json() as { results?: AppleResult[] };
      return (data.results ?? []).filter((item) => item.trackName && item.artistName).map((item) => ({
        trackName: item.trackName!, artistName: item.artistName!, artistId: item.artistId,
        genre: item.primaryGenreName, album: item.collectionName, artwork: item.artworkUrl100?.replace("100x100bb", "600x600bb"), url: item.trackViewUrl,
      }));
    });
  } catch { return []; }
}

export function rankWithApple<T extends { title: string; artist: string; score: number; genre?: string | null }>(query: string, tracks: T[], apple: AppleMatch[]) {
  const bestAppleArtistScore = new Map<string, number>();
  for (const result of apple) {
    const score = similarity(query, result.artistName);
    const key = normalizeArtist(result.artistName);
    if (score > (bestAppleArtistScore.get(key) ?? 0)) {
      bestAppleArtistScore.set(key, score);
    }
  }
  const bestArtist = [...bestAppleArtistScore.entries()].sort((a, b) => b[1] - a[1])[0];
  const artistSearch = Boolean(bestArtist && bestArtist[1] >= 0.58);
  const appleNames = new Set(apple.map((item) => normalizeArtist(item.artistName)));
  return tracks.map((track) => {
    const appleArtistMatch = Math.max(0, ...[...appleNames].map((name) => similarity(track.artist, name)));
    const titleMatch = similarity(query, track.title);
    const artistMatch = similarity(query, track.artist);
    const appleTrackMatch = Math.max(0, ...apple.map((item) => similarity(track.title, item.trackName) * similarity(track.artist, item.artistName)));
    const score = track.score + titleMatch * 15 + appleTrackMatch * 22 + (artistSearch ? appleArtistMatch * 50 - (appleArtistMatch < 0.45 ? 18 : 0) : artistMatch * 18);
    return { ...track, score: Math.round(score), appleArtistMatch };
  }).sort((a, b) => b.score - a.score);
}

async function reserveProviderSlot(provider: string, intervalMs: number, waitMs = 0) {
  const deadline = Date.now() + waitMs;
  do {
    try {
      const [slot] = await db()`INSERT INTO music_metadata_rate_limits (provider,next_allowed_at)
        VALUES (${provider},now()+(${intervalMs}::bigint * interval '1 millisecond'))
        ON CONFLICT (provider) DO UPDATE SET next_allowed_at=now()+(${intervalMs}::bigint * interval '1 millisecond')
        WHERE music_metadata_rate_limits.next_allowed_at<=now()
        RETURNING provider`;
      if (slot) return true;
    } catch {
      const nextAllowed = localProviderSlots.get(provider) ?? 0;
      if (Date.now() >= nextAllowed) {
        localProviderSlots.set(provider, Date.now() + intervalMs);
        return true;
      }
    }
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, Math.min(150, deadline - Date.now())));
  } while (Date.now() < deadline);
  return false;
}

export async function enrichArtist(name: string, appleArtistId?: number): Promise<EnrichedArtist> {
  const key = normalizeArtist(name).slice(0, 100);
  const appleId = appleArtistId ? String(appleArtistId) : undefined;
  if (!key) return { name, appleArtistId: appleId, tags: [] };
  const base: EnrichedArtist = { name, appleArtistId: appleId, tags: [] };
  try {
    const result = await cached<EnrichedArtist>("musicbrainz", key, 30 * 24 * 60 * 60_000, async () => {
      if (!await reserveProviderSlot("musicbrainz", 1_100, 1_300)) throw new Error("MusicBrainz enrichment is already queued by another request.");
      const url = new URL("https://musicbrainz.org/ws/2/artist/");
      url.searchParams.set("query", `artist:"${name.replace(/["\\]/g, "")}"`);
      url.searchParams.set("fmt", "json");
      url.searchParams.set("limit", "3");
      const response = await fetch(url, {
        signal: AbortSignal.timeout(2200),
        headers: { Accept: "application/json", "User-Agent": "PulseMusic/1.0 (https://pulse-eta-one.vercel.app)" },
      });
      if (!response.ok) throw new Error(`MusicBrainz returned ${response.status}.`);
      const data = await response.json() as { artists?: Array<{ id: string; name: string; score?: number; tags?: Array<{ name: string; count?: number }> }> };
      const artists = (data.artists ?? []).sort((a, b) => similarity(name, b.name) - similarity(name, a.name));
      const best = artists[0];
      if (!best) throw new Error("MusicBrainz found no matching artist.");
      let metadata: { tags?: Array<{ name: string; count?: number }>; genres?: Array<{ name: string; count?: number }> } = {};
      if (await reserveProviderSlot("musicbrainz", 1_100, 1_300)) {
        const lookup = new URL(`https://musicbrainz.org/ws/2/artist/${encodeURIComponent(best.id)}`);
        lookup.searchParams.set("fmt", "json");
        lookup.searchParams.set("inc", "tags+genres");
        const lookupResponse = await fetch(lookup, {
          signal: AbortSignal.timeout(2200),
          headers: { Accept: "application/json", "User-Agent": "PulseMusic/1.0 (https://pulse-eta-one.vercel.app)" },
        });
        if (lookupResponse.ok) metadata = await lookupResponse.json() as typeof metadata;
      }
      const tags = [...(metadata.tags ?? []), ...(metadata.genres ?? [])]
        .filter((tag) => (tag.count ?? 1) > 0)
        .sort((a, b) => (b.count ?? 0) - (a.count ?? 0))
        .slice(0, 12)
        .map((tag) => tag.name.toLowerCase());
      return { name: best.name, appleArtistId: appleId, musicbrainzId: best.id, tags: [...new Set(tags)] };
    });
    if (result.appleArtistId || result.musicbrainzId || result.tags.length) {
      const fallbackTags = result.tags.length ? [] : await lastFmArtistTags(name);
      return { ...result, appleArtistId: appleId ?? result.appleArtistId, tags: result.tags.length ? result.tags : fallbackTags };
    }
  } catch { /* Metadata providers are supplementary to playable search results. */ }
  return { ...base, tags: await lastFmArtistTags(name) };
}

async function lastFmArtistTags(name: string): Promise<string[]> {
  const apiKey = process.env.LASTFM_API_KEY;
  if (!apiKey) return [];
  try {
    return await cached("lastfm", normalizeArtist(name), 30 * 24 * 60 * 60_000, async () => {
      const url = new URL("https://ws.audioscrobbler.com/2.0/");
      url.searchParams.set("method", "artist.gettoptags");
      url.searchParams.set("artist", name);
      url.searchParams.set("api_key", apiKey);
      url.searchParams.set("format", "json");
      const response = await fetch(url, { signal: AbortSignal.timeout(3500), headers: { Accept: "application/json" } });
      if (!response.ok) return [];
      const data = await response.json() as { toptags?: { tag?: Array<{ name?: string; count?: number }> } };
      return (data.toptags?.tag ?? []).filter((tag) => tag.name && (tag.count ?? 0) > 0).slice(0, 12).map((tag) => tag.name!.toLowerCase());
    });
  } catch { return []; }
}

export function getArtistMatch(query: string, apple: AppleMatch[]) {
  const ranked = apple.map((item) => ({ item, score: similarity(query, item.artistName) })).sort((a, b) => b.score - a.score);
  return ranked[0] && ranked[0].score >= 0.58 ? ranked[0] : null;
}

export function appleTagsForTrack(title: string, artist: string, apple: AppleMatch[]) {
  const best = apple.map((item) => ({ item, score: similarity(title, item.trackName) * similarity(artist, item.artistName) })).sort((a, b) => b.score - a.score)[0];
  if (!best || best.score < 0.55) return { genre: null as string | null, tags: [] as string[], artistName: undefined as string | undefined, appleArtistId: undefined as number | undefined, artwork: undefined as string | undefined };
  return { genre: best.item.genre ?? null, tags: [best.item.genre].filter((value): value is string => Boolean(value)).map((value) => value.toLowerCase()), artistName: best.item.artistName, appleArtistId: best.item.artistId, artwork: best.item.artwork };
}
