import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { normalizeSearch, searchYouTubeMusic } from "@/lib/youtube";
import { getAnonymousUser } from "@/lib/anonymous-user";
import { highQualityArtwork } from "@/lib/music";

const querySchema = z.string().trim().min(1).max(120);
type TrackRecord = { id: string; ytId: string; title: string; artist: string; durationSec: number; cover: string; genre: string | null; reason?: string; score?: number; rank?: number; explicit?: boolean };
type TrackDbRow = { id: string; yt_video_id: string; title: string; artist: string; duration_sec: number | null; thumbnail_url: string | null; genre: string | null; is_explicit?: boolean; score?: number };
type SearchPayload = { tracks: TrackRecord[]; artists: { id: string; name: string; image?: string }[]; related: { id: string; title: string; items: TrackRecord[] }[] };

function formatTrack(row: TrackDbRow): TrackRecord {
  return { id: row.id, ytId: row.yt_video_id, title: row.title, artist: row.artist, durationSec: row.duration_sec ?? 0, cover: highQualityArtwork(row.thumbnail_url, row.yt_video_id), genre: row.genre, explicit: row.is_explicit === true };
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const rawQuery = params.get("q") ?? "";
  const mode = params.get("type") === "mixes" ? "mixes" : "songs";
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
    const [cached] = mode === "songs" ? await sql`SELECT payload FROM search_cache WHERE query_norm = ${query} AND fetched_at > now() - interval '24 hours'` : [];
    if (cached?.payload) {
      const cachedPayload = cached.payload as SearchPayload;
      cachedPayload.tracks = cachedPayload.tracks.filter((track) => (showExplicit || !track.explicit) && track.durationSec >= 45 && track.durationSec < 600 && !/\b(mix|playlist|live|compilation|full album|radio|podcast|audiobook|interview|episode)\b/i.test(track.title));
      cachedPayload.tracks = cachedPayload.tracks.map((track) => ({ ...track, cover: highQualityArtwork(track.cover, track.ytId) }));
      cachedPayload.related = (cachedPayload.related ?? []).map((shelf) => ({ ...shelf, items: shelf.items.map((track) => ({ ...track, cover: highQualityArtwork(track.cover, track.ytId) })) }));
      return NextResponse.json(cachedPayload, { headers: { "Cache-Control": "private, max-age=30" } });
    }

    const aliasRows = await sql`SELECT alt FROM search_aliases WHERE term = ${query} OR alt = ${query} LIMIT 8`;
    const variants = [...new Set([query, ...aliasRows.map((row) => String(row.alt))])];
    const local = await sql`
      SELECT t.id::text AS id, t.yt_video_id, t.title, COALESCE(a.name, 'Unknown artist') AS artist,
        t.duration_sec, t.thumbnail_url, t.genre, t.is_explicit,
        (CASE WHEN t.title_norm=${query} THEN 2.0 WHEN t.title_norm LIKE ${`${query}%`} THEN 0.8 ELSE 0 END
          + GREATEST(similarity(t.title_norm, ${query}), similarity(COALESCE(a.name_norm, ''), ${query}),
            word_similarity(${query}, t.title_norm), ts_rank(t.search_doc, websearch_to_tsquery('simple', ${query})))) AS score
      FROM tracks t LEFT JOIN artists a ON a.id = t.artist_id
      WHERE t.is_playable = true AND a.name IS NOT NULL AND (${showExplicit} OR t.is_explicit = false) AND (
        (${mode === "mixes"} AND (t.duration_sec >= 600 OR t.title ~* '(mix|playlist|live|compilation|full album|radio)')) OR
        (${mode === "songs"} AND t.duration_sec BETWEEN 45 AND 599 AND t.title !~* '(mix|playlist|live|compilation|full album|radio|podcast|audiobook|interview|episode)')
      ) AND (
        t.title_norm % ${query} OR COALESCE(a.name_norm, '') % ${query} OR
        t.search_doc @@ websearch_to_tsquery('simple', ${query}) OR
        t.title_norm = ANY(${variants}::text[])
      )
      ORDER BY score DESC, COALESCE(t.view_count, 0) DESC LIMIT 30
    `;
    payload.tracks = local.map((row) => ({ ...formatTrack(row as TrackDbRow), score: Math.max(0, Math.min(100, Number(row.score) * 70)) }));
  } catch (error) {
    if (process.env.DATABASE_URL) console.warn("Local Pulse search is unavailable:", error instanceof Error ? error.message : "database error");
  }

  if (payload.tracks.length < 15) {
    try {
      const external = await searchYouTubeMusic(parsed.data, 20, { type: mode, showExplicit });
      const known = new Set(payload.tracks.map((track) => track.ytId));
      const fresh = external.filter((track) => !known.has(track.ytId));
      payload.tracks = [
        ...payload.tracks,
        ...fresh.map((track) => ({ id: track.id, ytId: track.ytId, title: track.title, artist: track.artist, durationSec: track.durationSec, cover: track.image, genre: track.genre, reason: track.reason, score: track.score, rank: track.rank, explicit: track.explicit })),
      ].sort((left, right) => (right.score ?? 0) - (left.score ?? 0)).slice(0, 30);
      if (sql && fresh.length) {
        try {
            const input = JSON.stringify(fresh.map((track) => ({ yt_video_id: track.ytId, title: track.title, artist_name: track.artist, channel_id: track.channelId, duration_sec: track.durationSec || null, thumbnail_url: track.image, genre: track.genre, view_count: track.viewCount, is_explicit: track.explicit, tags: ["youtube", "music"] })));
          await sql`
            WITH input AS (
              SELECT * FROM jsonb_to_recordset(${input}::jsonb) AS x(
                yt_video_id text, title text, artist_name text, channel_id text,
                duration_sec integer, thumbnail_url text, genre text, view_count bigint, is_explicit boolean, tags text[]
              )
            ), artists_upserted AS (
              INSERT INTO artists (name, yt_channel_id)
              SELECT DISTINCT ON (channel_id) artist_name, NULLIF(channel_id, '') FROM input WHERE channel_id <> ''
              ON CONFLICT (yt_channel_id) DO UPDATE SET name = EXCLUDED.name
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
    } catch (error) {
      console.warn("YouTube Music search is unavailable:", error instanceof Error ? error.message : "Python function error");
    }
  }

  if (sql && payload.tracks.length) {
    try {
      const genre = payload.tracks.find((track) => track.genre)?.genre;
      if (genre) {
        const neighbours = await sql`SELECT dst FROM genre_graph WHERE src = ${genre} ORDER BY weight DESC LIMIT 4`;
        const relatedGenres = neighbours.map((row) => String(row.dst));
        if (relatedGenres.length) {
          const rows = await sql`
            SELECT t.id::text AS id, t.yt_video_id, t.title, COALESCE(a.name, 'Unknown artist') AS artist,
              t.duration_sec, t.thumbnail_url, t.genre, t.is_explicit
            FROM tracks t LEFT JOIN artists a ON a.id = t.artist_id
            WHERE t.genre = ANY(${relatedGenres}::text[]) AND t.is_playable = true AND a.name IS NOT NULL
              AND (${showExplicit} OR t.is_explicit=false) AND t.duration_sec BETWEEN 45 AND 599
              AND t.title !~* '(mix|playlist|live|compilation|full album|radio|podcast|audiobook|interview|episode)'
            ORDER BY COALESCE(t.view_count, 0) DESC LIMIT 12
          `;
          const items = rows.map((row) => ({ ...formatTrack(row as TrackDbRow), reason: `Because you searched ${genre}` }));
          payload.related = [
            { id: "same-genre", title: `More like ${genre}`, items: payload.tracks.filter((track) => track.genre === genre).slice(0, 8).map((track) => ({ ...track, reason: `Because you searched ${genre}` })) },
            { id: "nearby-genres", title: "You might also like", items },
          ].filter((shelf) => shelf.items.length > 0);
        }
      }
      const byName = new Map(payload.tracks.map((track) => [track.artist, track]));
      payload.artists = [...byName.values()].slice(0, 8).map((track) => ({ id: normalizeSearch(track.artist).replace(/\s+/g, "-"), name: track.artist }));
      const cacheValue = JSON.stringify(payload);
      await sql`INSERT INTO search_cache (query_norm, payload, fetched_at) VALUES (${query}, ${cacheValue}::jsonb, now()) ON CONFLICT (query_norm) DO UPDATE SET payload = EXCLUDED.payload, fetched_at = now()`;
    } catch (error) {
      console.warn("Search exploration cache is unavailable:", error instanceof Error ? error.message : "database error");
    }
  }

  return NextResponse.json(payload, { headers: { "Cache-Control": "private, max-age=30" } });
}
