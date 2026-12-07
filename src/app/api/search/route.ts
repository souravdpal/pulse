import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { normalizeSearch, searchYouTubeMusic } from "@/lib/youtube";
import { getAnonymousUser } from "@/lib/anonymous-user";
import { appleTagsForTrack, getArtistMatch, rankWithApple, searchAppleMusic } from "@/lib/music-metadata";

const querySchema = z.string().trim().min(1).max(120);
type TrackRecord = { id: string; ytId: string; title: string; artist: string; artistId?: string; durationSec: number; cover: string; genre: string | null; reason?: string; score?: number; rank?: number; explicit?: boolean };
type SearchPayload = { tracks: TrackRecord[]; artists: { id: string; artistId?: string; name: string; image?: string }[]; related: { id: string; title: string; items: TrackRecord[] }[]; topResult?: { type: "artist"; name: string; artistId?: string; image?: string } | { type: "song"; track: TrackRecord }; metadataArtist?: { name: string; appleArtistId?: number; channelId?: string }; notice?: string };

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const rawQuery = params.get("q") ?? "";
  const requestedType = params.get("type");
  const mode = requestedType === "mixes" ? "mixes" : "songs";
  const parsed = querySchema.safeParse(rawQuery);
  if (!parsed.success) return NextResponse.json({ error: { code: "INVALID_QUERY", message: "Enter a search of 1 to 120 characters." } }, { status: 400 });
  const query = normalizeSearch(parsed.data);
  if (!query) return NextResponse.json({ error: { code: "INVALID_QUERY", message: "Enter a search term." } }, { status: 400 });

  const payload: SearchPayload = { tracks: [], artists: [], related: [] };
  let sql: ReturnType<typeof db> | null = null;
  let showExplicit = false;
  let userId = "";
  try {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not configured.");
    sql = db();
    const user = await getAnonymousUser();
    userId = user.id;
    const [settings] = await sql`SELECT show_explicit FROM user_settings WHERE user_id = ${userId}::uuid`;
    showExplicit = settings?.show_explicit === true;
  } catch (error) {
    if (process.env.DATABASE_URL) console.warn("Local Pulse search is unavailable:", error instanceof Error ? error.message : "database error");
  }

  try {
    const [externalResult, appleResult] = await Promise.allSettled([
      searchYouTubeMusic(query, 30, { type: mode, showExplicit }),
      mode === "mixes" ? Promise.resolve([]) : searchAppleMusic(parsed.data),
    ]);
    const external = externalResult.status === "fulfilled" ? externalResult.value : [];
    const apple = appleResult.status === "fulfilled" ? appleResult.value : [];
    if (externalResult.status === "rejected") payload.notice = "Live playable music search is taking a moment. Try again shortly.";
    let ranked = rankWithApple(parsed.data, external, apple);
    if (sql && userId) {
      try {
        const [artistTaste, genreTaste, tagTaste] = await Promise.all([
          sql`SELECT lower(a.name) AS term,aff.score FROM user_artist_affinity aff JOIN artists a ON a.id=aff.artist_id WHERE aff.user_id=${userId}::uuid`,
          sql`SELECT lower(genre) AS term,score FROM user_genre_affinity WHERE user_id=${userId}::uuid`,
          sql`SELECT lower(tag) AS term,score FROM user_tag_affinity WHERE user_id=${userId}::uuid`,
        ]);
        const artists = new Map(artistTaste.map((row) => [normalizeSearch(String(row.term)), Number(row.score) || 0]));
        const genres = new Map(genreTaste.map((row) => [normalizeSearch(String(row.term)), Number(row.score) || 0]));
        const tags = new Map(tagTaste.map((row) => [normalizeSearch(String(row.term)), Number(row.score) || 0]));
        const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
        ranked = ranked.map((track) => {
          const artist = artists.get(normalizeSearch(track.artist)) ?? 0;
          const genre = genres.get(normalizeSearch(track.genre ?? "")) ?? 0;
          const metadata = appleTagsForTrack(track.title, track.artist, apple);
          const tagScore = metadata.tags.reduce((sum, tag) => sum + (tags.get(normalizeSearch(tag)) ?? 0), 0);
          const tasteBoost = clamp(artist * 0.16, -10, 14) + clamp(genre * 0.24, -5, 7) + clamp(tagScore * 0.22, -6, 9);
          return { ...track, score: Math.round(track.score + tasteBoost) };
        }).sort((left, right) => right.score - left.score);
      } catch { /* New metadata preference tables are optional until migration 005 is applied. */ }
    }
    const fresh = ranked.filter((track) => /^[A-Za-z0-9_-]{11}$/.test(track.ytId)
      && (mode === "mixes" || (track.durationSec >= 45 && track.durationSec < 600))
      && (showExplicit || !track.explicit));
    const appleArtistMatch = getArtistMatch(parsed.data, apple);
    const metadataArtist = appleArtistMatch?.item.artistName ?? fresh[0]?.artist;
    if (mode === "songs" && metadataArtist) {
      payload.metadataArtist = {
        name: metadataArtist,
        appleArtistId: appleArtistMatch?.item.artistId,
        channelId: fresh.find((track) => normalizeSearch(track.artist) === normalizeSearch(metadataArtist))?.channelId || undefined,
      };
    }
    payload.tracks = fresh.map((track, index) => {
      const appleTags = appleTagsForTrack(track.title, track.artist, apple);
      return { id: track.id, ytId: track.ytId, title: track.title, artist: track.artist, artistId: track.channelId || undefined, durationSec: track.durationSec, cover: track.image, genre: appleTags.genre ?? track.genre, reason: track.reason, score: track.score, rank: index + 1, explicit: track.explicit };
    });
    if (!fresh.length && !payload.notice) payload.notice = "No close music matches were found. Try the song title and artist together.";
    if (sql && fresh.length) {
        try {
            const input = JSON.stringify(fresh.map((track) => {
              const appleTags = appleTagsForTrack(track.title, track.artist, apple);
              return {
                yt_video_id: track.ytId, title: track.title, artist_name: appleTags.artistName ?? track.artist, channel_id: track.channelId,
                duration_sec: track.durationSec || null, thumbnail_url: track.image, genre: appleTags.genre ?? track.genre,
                view_count: track.viewCount, is_explicit: track.explicit,
                tags: [...new Set(["youtube", "music", ...appleTags.tags])],
                apple_artist_id: appleTags.appleArtistId ? String(appleTags.appleArtistId) : "",
                musicbrainz_id: "", artist_tags: [],
              };
            }));
          await sql`
            WITH input AS (
              SELECT * FROM jsonb_to_recordset(${input}::jsonb) AS x(
                yt_video_id text, title text, artist_name text, channel_id text,
                duration_sec integer, thumbnail_url text, genre text, view_count bigint, is_explicit boolean, tags text[],
                apple_artist_id text, musicbrainz_id text, artist_tags text[]
              )
            ), artists_upserted AS (
              INSERT INTO artists (name, yt_channel_id, apple_artist_id, musicbrainz_id, tags)
              SELECT DISTINCT ON (COALESCE(NULLIF(channel_id,''),lower(artist_name))) artist_name, NULLIF(channel_id, ''), NULLIF(apple_artist_id,''), NULLIF(musicbrainz_id,''), artist_tags
              FROM input i
              WHERE channel_id <> '' OR NOT EXISTS (SELECT 1 FROM artists existing WHERE lower(existing.name)=lower(i.artist_name))
              ON CONFLICT (yt_channel_id) DO UPDATE SET name=EXCLUDED.name,
                apple_artist_id=COALESCE(EXCLUDED.apple_artist_id,artists.apple_artist_id),
                musicbrainz_id=COALESCE(EXCLUDED.musicbrainz_id,artists.musicbrainz_id),
                tags=ARRAY(SELECT DISTINCT unnest(artists.tags || EXCLUDED.tags))
              RETURNING id, name, yt_channel_id
            )
            INSERT INTO tracks (yt_video_id, title, artist_id, duration_sec, thumbnail_url, genre, view_count, is_explicit, tags)
            SELECT i.yt_video_id, i.title, COALESCE(a.id, name_match.id), i.duration_sec, i.thumbnail_url, i.genre, i.view_count, i.is_explicit, i.tags
            FROM input i
            LEFT JOIN artists_upserted a ON a.yt_channel_id = i.channel_id
            LEFT JOIN LATERAL (SELECT id FROM artists WHERE name = i.artist_name ORDER BY created_at LIMIT 1) name_match ON a.id IS NULL
            ON CONFLICT (yt_video_id) DO UPDATE SET title = EXCLUDED.title, artist_id = EXCLUDED.artist_id,
              duration_sec = EXCLUDED.duration_sec, thumbnail_url = EXCLUDED.thumbnail_url,
              genre = EXCLUDED.genre, view_count = EXCLUDED.view_count, is_explicit = EXCLUDED.is_explicit, tags = EXCLUDED.tags
          `;
        } catch (error) {
          console.warn("YouTube Music results could not be cached:", error instanceof Error ? error.message : "database error");
        }
    }
    const youtubeArtists = fresh.map((track) => ({ name: track.artist, artistId: track.channelId || undefined, image: track.image }));
    const appleArtists: { name: string; artistId?: string; image?: string }[] = apple.map((item) => ({ name: item.artistName }));
    const artistMap = new Map<string, { id: string; artistId?: string; name: string; image?: string }>();
    for (const artist of [...appleArtists, ...youtubeArtists]) {
      const key = normalizeSearch(artist.name);
      if (!key) continue;
      const prior = artistMap.get(key);
      artistMap.set(key, { id: prior?.id ?? key.replace(/\s+/g, "-"), artistId: prior?.artistId ?? artist.artistId, name: prior?.name ?? artist.name, image: prior?.image ?? artist.image });
    }
    const artistList = [...artistMap.values()];
    if (appleArtistMatch) artistList.sort((a, b) => Number(normalizeSearch(b.name) === normalizeSearch(appleArtistMatch.item.artistName)) - Number(normalizeSearch(a.name) === normalizeSearch(appleArtistMatch.item.artistName)));
    payload.artists = artistList.slice(0, 12);
    const exactArtistMatch = payload.artists.find((artist) => normalizeSearch(artist.name) === normalizeSearch(parsed.data));
    if (appleArtistMatch || exactArtistMatch) {
      const artistName = appleArtistMatch?.item.artistName ?? exactArtistMatch!.name;
      const trackArtist = fresh.find((track) => normalizeSearch(track.artist) === normalizeSearch(artistName));
      payload.topResult = { type: "artist", name: artistName, artistId: trackArtist?.channelId || exactArtistMatch?.artistId, image: exactArtistMatch?.image ?? trackArtist?.image };
    } else if (payload.tracks[0]) payload.topResult = { type: "song", track: payload.tracks[0] };
  } catch (error) {
    console.warn("YouTube Music search is unavailable:", error instanceof Error ? error.message : "Python function error");
    payload.notice = "Live music search is unavailable right now. Please try again shortly.";
  }

  return NextResponse.json(payload, { headers: { "Cache-Control": "private, no-store" } });
}
