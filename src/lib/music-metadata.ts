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
  trackTimeMillis?: number;
};

export type AppleMatch = {
  trackName: string;
  artistName: string;
  artistId?: number;
  genre?: string;
  album?: string;
  artwork?: string;
  url?: string;
  durationSec?: number;
};

export type EnrichedArtist = {
  name: string;
  appleArtistId?: string;
  musicbrainzId?: string;
  tags: string[];
};

export type RelatedMusicSuggestion = {
  title: string;
  artist: string;
  album?: string;
  genre?: string | null;
  artwork?: string;
  durationSec: number;
  reason: string;
  score: number;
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
      if (!await reserveProviderSlot("itunes", 1_500, 1_800)) return [];
      const response = await fetch(url, { signal: AbortSignal.timeout(4000), headers: { Accept: "application/json" } });
      if (!response.ok) return [];
      const data = await response.json() as { results?: AppleResult[] };
      return (data.results ?? []).filter((item) => item.trackName && item.artistName).map((item) => ({
        trackName: item.trackName!,
        artistName: item.artistName!,
        artistId: item.artistId,
        genre: item.primaryGenreName,
        album: item.collectionName,
        artwork: item.artworkUrl100?.replace("100x100bb", "600x600bb"),
        url: item.trackViewUrl,
        durationSec: item.trackTimeMillis ? Math.round(item.trackTimeMillis / 1000) : undefined,
      }));
    });
  } catch { return []; }
}

async function getMusicBrainzRelatedArtists(artistName: string): Promise<{ tags: string[]; relatedArtists: string[] }> {
  const key = `rel:${normalizeArtist(artistName).slice(0, 90)}`;
  if (!artistName.trim()) return { tags: [], relatedArtists: [] };
  try {
    return await cached("musicbrainz", key, 7 * 24 * 60 * 60_000, async () => {
      if (!await reserveProviderSlot("musicbrainz", 1_100, 1_500)) return { tags: [], relatedArtists: [] };
      const searchUrl = new URL("https://musicbrainz.org/ws/2/artist/");
      searchUrl.searchParams.set("query", `artist:"${artistName.replace(/["\\]/g, "")}"`);
      searchUrl.searchParams.set("fmt", "json");
      searchUrl.searchParams.set("limit", "3");
      const searchRes = await fetch(searchUrl, {
        signal: AbortSignal.timeout(2500),
        headers: { Accept: "application/json", "User-Agent": "PulseMusic/1.0 (https://pulse-eta-one.vercel.app)" },
      });
      if (!searchRes.ok) return { tags: [], relatedArtists: [] };
      const searchData = await searchRes.json() as { artists?: Array<{ id: string; name: string }> };
      const best = (searchData.artists ?? []).sort((a, b) => similarity(artistName, b.name) - similarity(artistName, a.name))[0];
      if (!best) return { tags: [], relatedArtists: [] };

      let tags: string[] = [];
      const relatedSet = new Set<string>();
      if (await reserveProviderSlot("musicbrainz", 1_100, 1_500)) {
        const lookupUrl = new URL(`https://musicbrainz.org/ws/2/artist/${encodeURIComponent(best.id)}`);
        lookupUrl.searchParams.set("fmt", "json");
        lookupUrl.searchParams.set("inc", "tags+genres+artist-rels");
        const lookupRes = await fetch(lookupUrl, {
          signal: AbortSignal.timeout(2500),
          headers: { Accept: "application/json", "User-Agent": "PulseMusic/1.0 (https://pulse-eta-one.vercel.app)" },
        });
        if (lookupRes.ok) {
          const detail = await lookupRes.json() as {
            tags?: Array<{ name: string; count?: number }>;
            genres?: Array<{ name: string; count?: number }>;
            relations?: Array<{ artist?: { name?: string } }>;
          };
          tags = [...(detail.tags ?? []), ...(detail.genres ?? [])]
            .filter((tag) => (tag.count ?? 1) > 0)
            .sort((a, b) => (b.count ?? 0) - (a.count ?? 0))
            .slice(0, 6)
            .map((tag) => tag.name.toLowerCase());
          for (const rel of detail.relations ?? []) {
            const relName = rel.artist?.name?.trim();
            if (relName && normalizeArtist(relName) !== normalizeArtist(artistName)) relatedSet.add(relName);
          }
        }
      }

      if (tags.length > 0 && relatedSet.size < 6 && (await reserveProviderSlot("musicbrainz", 1_100, 1_500))) {
        const tagQueryUrl = new URL("https://musicbrainz.org/ws/2/artist/");
        tagQueryUrl.searchParams.set("query", `tag:"${tags[0].replace(/["\\]/g, "")}"`);
        tagQueryUrl.searchParams.set("fmt", "json");
        tagQueryUrl.searchParams.set("limit", "10");
        const tagRes = await fetch(tagQueryUrl, {
          signal: AbortSignal.timeout(2500),
          headers: { Accept: "application/json", "User-Agent": "PulseMusic/1.0 (https://pulse-eta-one.vercel.app)" },
        });
        if (tagRes.ok) {
          const tagData = await tagRes.json() as { artists?: Array<{ name?: string }> };
          for (const candidate of tagData.artists ?? []) {
            const candidateName = candidate.name?.trim();
            if (candidateName && normalizeArtist(candidateName) !== normalizeArtist(artistName)) relatedSet.add(candidateName);
          }
        }
      }

      return { tags: [...new Set(tags)], relatedArtists: [...relatedSet].slice(0, 8) };
    });
  } catch {
    return { tags: [], relatedArtists: [] };
  }
}

export async function getRelatedMusicSuggestions(options: {
  title?: string;
  artist?: string;
  genre?: string | null;
  affinityArtists?: string[];
  affinityGenres?: string[];
  excludeTitle?: string;
  limit?: number;
}): Promise<RelatedMusicSuggestion[]> {
  const seedArtist = (options.artist ?? "").trim();
  const seedTitle = (options.title ?? "").trim();
  const limit = Math.max(4, Math.min(24, options.limit ?? 16));

  const mb = seedArtist ? await getMusicBrainzRelatedArtists(seedArtist) : { tags: [], relatedArtists: [] };
  const queries: Array<{ query: string; reason: string }> = [];

  for (const relArtist of mb.relatedArtists.slice(0, 3)) {
    queries.push({ query: relArtist, reason: seedArtist ? `Similar to ${seedArtist} · MusicBrainz` : "Related artist" });
  }
  for (const tag of mb.tags.slice(0, 2)) {
    queries.push({ query: tag, reason: `${tag} · MusicBrainz & Apple Music` });
  }
  if (options.genre) {
    queries.push({ query: options.genre, reason: `In ${options.genre}` });
  }
  for (const affArtist of (options.affinityArtists ?? []).slice(0, 2)) {
    if (normalizeArtist(affArtist) !== normalizeArtist(seedArtist)) {
      queries.push({ query: affArtist, reason: `Because you listen to ${affArtist}` });
    }
  }
  for (const affGenre of (options.affinityGenres ?? []).slice(0, 1)) {
    queries.push({ query: affGenre, reason: `Matches your ${affGenre} taste` });
  }
  if (seedArtist) {
    queries.push({ query: seedArtist, reason: `More from ${seedArtist}` });
  }
  if (queries.length === 0 && seedTitle) {
    queries.push({ query: seedTitle, reason: `Inspired by ${seedTitle}` });
  }

  const seen = new Set<string>();
  const artistCounts = new Map<string, number>();
  const suggestions: RelatedMusicSuggestion[] = [];
  const excludedTrackKey = options.excludeTitle && seedArtist ? `${normalizeSearch(options.excludeTitle)}::${normalizeArtist(seedArtist)}` : "";

  for (const entry of queries.slice(0, 6)) {
    const matches = await searchAppleMusic(entry.query);
    for (const match of matches) {
      const key = `${normalizeSearch(match.trackName)}::${normalizeArtist(match.artistName)}`;
      if (!match.trackName || !match.artistName || seen.has(key) || key === excludedTrackKey) continue;
      if (match.durationSec && (match.durationSec < 45 || match.durationSec >= 600)) continue;
      const aKey = normalizeArtist(match.artistName);
      const count = artistCounts.get(aKey) ?? 0;
      if (count >= 2) continue;
      seen.add(key);
      artistCounts.set(aKey, count + 1);
      suggestions.push({
        title: match.trackName,
        artist: match.artistName,
        album: match.album,
        genre: match.genre ?? null,
        artwork: match.artwork,
        durationSec: match.durationSec ?? 0,
        reason: entry.reason,
        score: aKey === normalizeArtist(seedArtist) ? 72 : 85,
      });
      if (suggestions.length >= limit) return suggestions;
    }
  }
  return suggestions;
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
