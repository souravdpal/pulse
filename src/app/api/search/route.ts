import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { normalizeSearch, searchYouTubeMusic } from "@/lib/youtube";
import { getAnonymousUser } from "@/lib/anonymous-user";

const querySchema = z.string().trim().min(1).max(120);
type TrackRecord = { id: string; ytId: string; title: string; artist: string; artistId?: string; durationSec: number; cover: string; genre: string | null; reason?: string; score?: number; rank?: number; explicit?: boolean };
type SearchPayload = { tracks: TrackRecord[]; artists: { id: string; artistId?: string; name: string; image?: string }[]; related: { id: string; title: string; items: TrackRecord[] }[]; notice?: string };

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
  } catch (error) {
    if (process.env.DATABASE_URL) console.warn("Local Pulse search is unavailable:", error instanceof Error ? error.message : "database error");
  }

  try {
    const external = await searchYouTubeMusic(parsed.data, 30, { type: mode, showExplicit });
    const fresh = external.filter((track) => /^[A-Za-z0-9_-]{11}$/.test(track.ytId)
      && (mode === "mixes" || (track.durationSec >= 45 && track.durationSec < 600))
      && (showExplicit || !track.explicit));
    payload.tracks = fresh.map((track) => ({ id: track.id, ytId: track.ytId, title: track.title, artist: track.artist, artistId: track.channelId || undefined, durationSec: track.durationSec, cover: track.image, genre: track.genre, reason: track.reason, score: track.score, rank: track.rank, explicit: track.explicit }));
    if (!fresh.length) payload.notice = "No close music matches were found. Try the song title and artist together.";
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
    payload.notice = "Live music search is unavailable right now. Please try again shortly.";
  }

  const byName = new Map(payload.tracks.map((track) => [track.artist, track]));
  payload.artists = [...byName.values()].slice(0, 8).map((track) => ({ id: normalizeSearch(track.artist).replace(/\s+/g, "-"), artistId: track.artistId, name: track.artist, image: track.cover }));

  return NextResponse.json(payload, { headers: { "Cache-Control": "private, no-store" } });
}
