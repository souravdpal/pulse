import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { getAnonymousUser } from "@/lib/anonymous-user";

const eventType = z.enum(["play_start", "play_progress", "play_complete", "skip", "seek", "like", "unlike", "add_playlist", "search", "search_click", "impression", "replay", "playback_error"]);
const eventSchema = z.object({
  type: eventType,
  trackId: z.string().max(128).optional(),
  listenedSec: z.number().finite().min(0).max(86_400).optional(),
  durationSec: z.number().finite().min(0).max(86_400).optional(),
  positionSec: z.number().finite().min(0).max(86_400).optional(),
  context: z.string().max(160).optional(),
  query: z.string().max(120).optional(),
  resultRank: z.number().int().min(0).max(500).optional(),
  sessionId: z.string().uuid(),
  device: z.enum(["mobile", "desktop", "tablet", "unknown"]),
  hour: z.number().int().min(0).max(23),
  dow: z.number().int().min(0).max(6),
  ts: z.number().int().positive(),
}).strict();
const batchSchema = z.object({ events: z.array(eventSchema).min(1).max(100) }).strict();

function errorResponse(code: string, message: string, status: number) {
  return NextResponse.json({ error: { code, message } }, { status });
}

async function ingest(request: Request) {
  let raw: unknown;
  try { raw = await request.json(); } catch { return errorResponse("INVALID_JSON", "Send an events JSON object.", 400); }
  const parsed = batchSchema.safeParse(raw);
  if (!parsed.success) return errorResponse("INVALID_EVENTS", "One or more events did not match the event format.", 400);
  if (!process.env.DATABASE_URL) return NextResponse.json({ received: parsed.data.events.length, stored: 0, persistence: "local" }, { status: 202 });
  const now = Date.now();
  if (parsed.data.events.some((event) => event.ts < now - 7 * 86_400_000 || event.ts > now + 120_000)) {
    return errorResponse("INVALID_TIMESTAMP", "Event timestamps must be from the last seven days.", 400);
  }

  try {
    const { id: userId } = await getAnonymousUser();
    const events = parsed.data.events.map((event) => {
      const bucket = Math.floor(event.ts / 5000);
      const eventIdentity = event.trackId ?? event.query ?? "";
      const dedupeKey = createHash("sha256").update(`${userId}|${event.sessionId}|${event.type}|${eventIdentity}|${bucket}`).digest("hex");
      return {
        ...event,
        user_id: userId,
        track_id: event.trackId ?? null,
        session_id: event.sessionId,
        result_rank: event.resultRank ?? null,
        dedupe_key: dedupeKey,
        created_at_ms: event.ts,
      };
    });
    const serialized = JSON.stringify(events);
    const sql = db();
    const [summary] = await sql`
      WITH incoming AS (
        SELECT * FROM jsonb_to_recordset(${serialized}::jsonb) AS event(
          user_id uuid, session_id text, track_id text, type text,
          listened_sec real, duration_sec real, position_sec real,
          context text, query text, hour smallint, dow smallint, device text,
          result_rank integer, dedupe_key text, created_at_ms bigint
        )
      ), resolved AS (
        SELECT incoming.*, track.id AS resolved_track_id, track.artist_id AS resolved_artist_id
        FROM incoming
        LEFT JOIN tracks track ON track.yt_video_id = incoming.track_id OR track.id::text = incoming.track_id
      ), inserted AS (
        INSERT INTO events (user_id, session_id, track_id, artist_id, type, listened_sec, duration_sec, position_sec, context, query, hour, dow, device, result_rank, dedupe_key, created_at)
        SELECT user_id, session_id, resolved_track_id, resolved_artist_id, type, listened_sec, duration_sec, position_sec, context, query, hour, dow, device, result_rank, dedupe_key, to_timestamp(created_at_ms / 1000.0)
        FROM resolved
        WHERE track_id IS NULL OR resolved_track_id IS NOT NULL
        ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
        RETURNING user_id, track_id, artist_id, type, listened_sec, duration_sec, context, created_at, hour, dow
      ), track_rollup AS (
        SELECT user_id, track_id,
          sum(CASE
            WHEN type = 'play_start' THEN 0.35
            WHEN type = 'play_complete' THEN 3.0
            WHEN type = 'replay' THEN 4.0
            WHEN type = 'like' THEN 5.0
            WHEN type = 'add_playlist' THEN 4.0
            WHEN type = 'search_click' THEN 1.0
            WHEN type = 'unlike' THEN -4.0
            WHEN type = 'play_progress' AND duration_sec > 0 AND listened_sec / duration_sec > 0.5 THEN 1.5
            WHEN type = 'skip' AND listened_sec < 10 THEN -3.0
            WHEN type = 'skip' AND listened_sec < 30 THEN -1.5
            WHEN type = 'skip' AND duration_sec > 0 AND listened_sec < duration_sec * 0.4 THEN -0.8
            ELSE 0 END) AS score_delta,
          count(*) FILTER (WHERE type = 'play_start')::integer AS plays,
          count(*) FILTER (WHERE type = 'play_complete')::integer AS completes,
          count(*) FILTER (WHERE type = 'skip')::integer AS skips,
          max(created_at) FILTER (WHERE type IN ('play_start','replay')) AS last_played
        FROM inserted WHERE track_id IS NOT NULL GROUP BY user_id, track_id
      ), track_updates AS (
        INSERT INTO user_track_stats (user_id, track_id, plays, completes, skips, last_played, score)
        SELECT user_id, track_id, plays, completes, skips, last_played, score_delta FROM track_rollup
        ON CONFLICT (user_id, track_id) DO UPDATE SET
          plays = user_track_stats.plays + EXCLUDED.plays,
          completes = user_track_stats.completes + EXCLUDED.completes,
          skips = user_track_stats.skips + EXCLUDED.skips,
          last_played = GREATEST(user_track_stats.last_played, EXCLUDED.last_played),
          score = user_track_stats.score + EXCLUDED.score
        RETURNING user_id, track_id
      ), artist_rollup AS (
        SELECT user_id, artist_id,
          sum(CASE
            WHEN type = 'play_start' THEN 0.35
            WHEN type = 'play_complete' THEN 3.0 WHEN type = 'replay' THEN 4.0
            WHEN type = 'like' THEN 5.0 WHEN type = 'add_playlist' THEN 4.0
            WHEN type = 'search_click' THEN 1.0 WHEN type = 'unlike' THEN -4.0
            WHEN type = 'play_progress' AND duration_sec > 0 AND listened_sec / duration_sec > 0.5 THEN 1.5
            WHEN type = 'skip' AND listened_sec < 10 THEN -3.0
            WHEN type = 'skip' AND listened_sec < 30 THEN -1.5
            WHEN type = 'skip' AND duration_sec > 0 AND listened_sec < duration_sec * 0.4 THEN -0.8
            ELSE 0 END) AS score_delta,
          count(*) FILTER (WHERE type = 'play_start')::integer AS plays,
          count(*) FILTER (WHERE type = 'play_complete')::integer AS completes,
          count(*) FILTER (WHERE type = 'skip')::integer AS skips,
          max(created_at) FILTER (WHERE type IN ('play_start','replay')) AS last_played
        FROM inserted WHERE artist_id IS NOT NULL GROUP BY user_id, artist_id
      ), artist_updates AS (
        INSERT INTO user_artist_affinity (user_id, artist_id, score, plays, completes, skips, last_played)
        SELECT user_id, artist_id, score_delta, plays, completes, skips, last_played FROM artist_rollup
        ON CONFLICT (user_id, artist_id) DO UPDATE SET
          score = user_artist_affinity.score + EXCLUDED.score,
          plays = user_artist_affinity.plays + EXCLUDED.plays,
          completes = user_artist_affinity.completes + EXCLUDED.completes,
          skips = user_artist_affinity.skips + EXCLUDED.skips,
          last_played = GREATEST(user_artist_affinity.last_played, EXCLUDED.last_played)
        RETURNING user_id, artist_id
      ), genre_rollup AS (
        SELECT inserted.user_id, track.genre, sum(1.0)::real AS score_delta
        FROM inserted JOIN tracks track ON track.id = inserted.track_id
        WHERE track.genre IS NOT NULL AND inserted.type IN ('play_start','play_complete','like','add_playlist')
        GROUP BY inserted.user_id, track.genre
      ), genre_updates AS (
        INSERT INTO user_genre_affinity (user_id, genre, score)
        SELECT user_id, genre, score_delta FROM genre_rollup
        ON CONFLICT (user_id, genre) DO UPDATE SET score = user_genre_affinity.score + EXCLUDED.score
        RETURNING user_id, genre
      ), time_rollup AS (
        SELECT inserted.user_id, inserted.dow, inserted.hour, track.genre, count(*)::real AS score_delta
        FROM inserted JOIN tracks track ON track.id = inserted.track_id
        WHERE track.genre IS NOT NULL AND inserted.type IN ('play_start','play_complete')
        GROUP BY inserted.user_id, inserted.dow, inserted.hour, track.genre
      ), time_updates AS (
        INSERT INTO user_time_profile (user_id, dow, hour, genre, score)
        SELECT user_id, dow, hour, genre, score_delta FROM time_rollup
        ON CONFLICT (user_id, dow, hour, genre) DO UPDATE SET score = user_time_profile.score + EXCLUDED.score
        RETURNING user_id
      ), decayed_artists AS (
        UPDATE user_artist_affinity
        SET score = score * 0.92
        WHERE user_id = ${userId}::uuid
          AND last_played < now() - interval '14 days'
          AND score > 0
      ), pruned_artists AS (
        DELETE FROM user_artist_affinity
        WHERE user_id = ${userId}::uuid
          AND score <= 0.05
          AND (last_played IS NULL OR last_played < now() - interval '30 days')
      ), pruned_genres AS (
        DELETE FROM user_genre_affinity
        WHERE user_id = ${userId}::uuid
          AND score <= 0.05
      ), decayed_track_stats AS (
        UPDATE user_track_stats
        SET score = score * 0.90
        WHERE user_id = ${userId}::uuid
          AND last_played < now() - interval '21 days'
          AND score > 0
      ), pruned_track_stats AS (
        DELETE FROM user_track_stats
        WHERE user_id = ${userId}::uuid
          AND score < -2
          AND last_played < now() - interval '14 days'
      ), recommendation_cache_invalidated AS (
        DELETE FROM recommendation_cache cached
        USING (SELECT DISTINCT user_id FROM inserted) changed
        WHERE cached.user_id=changed.user_id
        RETURNING cached.user_id
      )
      SELECT (SELECT count(*) FROM inserted)::integer AS stored
    `;

    try {
      await sql`
        WITH incoming AS (
          SELECT * FROM jsonb_to_recordset(${serialized}::jsonb) AS event(
            user_id uuid, track_id text, type text, listened_sec real, duration_sec real
          )
        ), resolved AS (
          SELECT incoming.user_id, incoming.type, incoming.listened_sec, incoming.duration_sec, track.tags
          FROM incoming
          JOIN tracks track ON track.yt_video_id = incoming.track_id OR track.id::text = incoming.track_id
          WHERE incoming.type IN ('play_start','play_complete','replay','like','unlike','add_playlist','play_progress','skip')
        ), tag_rollup AS (
          SELECT resolved.user_id, lower(tag_values.tag) AS tag,
            sum(CASE
              WHEN resolved.type='play_start' THEN 0.2
              WHEN resolved.type='play_complete' THEN 1.0
              WHEN resolved.type='replay' THEN 1.2
              WHEN resolved.type='like' THEN 1.5
              WHEN resolved.type='unlike' THEN -1.2
              WHEN resolved.type='add_playlist' THEN 1.2
              WHEN resolved.type='play_progress' AND resolved.duration_sec>0 AND resolved.listened_sec/resolved.duration_sec>0.5 THEN 0.5
              WHEN resolved.type='skip' AND resolved.listened_sec<30 THEN -0.7
              ELSE 0 END)::real AS score_delta
          FROM resolved
          CROSS JOIN LATERAL unnest(resolved.tags) AS tag_values(tag)
          WHERE lower(tag_values.tag) NOT IN ('youtube','music')
          GROUP BY resolved.user_id, lower(tag_values.tag)
        ), tag_updates AS (
          INSERT INTO user_tag_affinity (user_id, tag, score)
          SELECT user_id, tag, score_delta FROM tag_rollup WHERE score_delta <> 0
          ON CONFLICT (user_id, tag) DO UPDATE SET score = user_tag_affinity.score + EXCLUDED.score
        )
        DELETE FROM user_tag_affinity WHERE user_id = ${userId}::uuid AND score <= 0.05
      `;
    } catch { /* Migration 005 tag table is optional. */ }

    return NextResponse.json({ received: events.length, stored: Number(summary?.stored ?? 0) });
  } catch (error) {
    console.error("Event ingest failed:", error);
    return errorResponse("EVENTS_UNAVAILABLE", "Listening activity could not be saved.", 503);
  }
}

export async function POST(request: Request) { return ingest(request); }
