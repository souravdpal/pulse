import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { getAnonymousUser } from "@/lib/anonymous-user";

const bodySchema = z.object({ ytId: z.string().regex(/^[A-Za-z0-9_-]{11}$/), rating: z.number().int().min(1).max(5) }).strict();

export async function GET(request: Request) {
  const ytId = new URL(request.url).searchParams.get("ytId") ?? "";
  if (!/^[A-Za-z0-9_-]{11}$/.test(ytId)) return NextResponse.json({ rating: 0 });
  if (!process.env.DATABASE_URL) return NextResponse.json({ rating: 0, persistence: "local" });
  try {
    const { id: userId } = await getAnonymousUser();
    const [row] = await db()`SELECT pref.rating FROM user_track_preferences pref JOIN tracks t ON t.id=pref.track_id
      WHERE pref.user_id=${userId}::uuid AND t.yt_video_id=${ytId} LIMIT 1`;
    return NextResponse.json({ rating: Number(row?.rating) || 0 });
  } catch (error) {
    console.warn("Track rating could not be loaded:", error instanceof Error ? error.message : "database error");
    return NextResponse.json({ rating: 0, persistence: "local" });
  }
}

export async function POST(request: Request) {
  let raw: unknown;
  try { raw = await request.json(); } catch { return NextResponse.json({ error: { message: "Send a song and a 1 to 5 star rating." } }, { status: 400 }); }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: { message: "Song ratings must be between 1 and 5 stars." } }, { status: 400 });
  if (!process.env.DATABASE_URL) return NextResponse.json({ rating: parsed.data.rating, persistence: "local" });
  try {
    const { id: userId } = await getAnonymousUser();
    const { ytId, rating } = parsed.data;
    const [saved] = await db()`
      WITH target AS (
        SELECT t.id AS track_id,t.artist_id,t.genre,t.tags
        FROM tracks t WHERE t.yt_video_id=${ytId} LIMIT 1
      ), previous AS (
        SELECT pref.rating FROM user_track_preferences pref JOIN target ON target.track_id=pref.track_id
        WHERE pref.user_id=${userId}::uuid
      ), preference AS (
        INSERT INTO user_track_preferences (user_id,track_id,rating,updated_at)
        SELECT ${userId}::uuid,target.track_id,${rating},now() FROM target
        ON CONFLICT (user_id,track_id) DO UPDATE SET
          rating=EXCLUDED.rating,
          dismissed=CASE WHEN EXCLUDED.rating>=4 THEN false ELSE user_track_preferences.dismissed END,
          less_like=CASE WHEN EXCLUDED.rating>=4 THEN false ELSE user_track_preferences.less_like END,
          updated_at=now()
        RETURNING track_id,rating
      ), changed AS (
        SELECT target.*,preference.rating,
          (preference.rating-COALESCE((SELECT rating FROM previous),3))::real*2.0 AS score_delta
        FROM target JOIN preference ON preference.track_id=target.track_id
      ), track_affinity AS (
        INSERT INTO user_track_stats (user_id,track_id,score)
        SELECT ${userId}::uuid,track_id,score_delta FROM changed
        ON CONFLICT (user_id,track_id) DO UPDATE SET score=user_track_stats.score+EXCLUDED.score
        RETURNING track_id
      ), artist_affinity AS (
        INSERT INTO user_artist_affinity (user_id,artist_id,score)
        SELECT ${userId}::uuid,artist_id,score_delta FROM changed WHERE artist_id IS NOT NULL
        ON CONFLICT (user_id,artist_id) DO UPDATE SET score=user_artist_affinity.score+EXCLUDED.score
        RETURNING artist_id
      ), genre_affinity AS (
        INSERT INTO user_genre_affinity (user_id,genre,score)
        SELECT ${userId}::uuid,genre,score_delta FROM changed WHERE genre IS NOT NULL
        ON CONFLICT (user_id,genre) DO UPDATE SET score=user_genre_affinity.score+EXCLUDED.score
        RETURNING genre
      ), tags AS (
        SELECT DISTINCT lower(tag_values.tag) AS tag,changed.score_delta
        FROM changed CROSS JOIN LATERAL unnest(changed.tags) AS tag_values(tag)
        WHERE length(tag_values.tag)>1
      ), tag_affinity AS (
        INSERT INTO user_tag_affinity (user_id,tag,score)
        SELECT ${userId}::uuid,tag,score_delta FROM tags
        ON CONFLICT (user_id,tag) DO UPDATE SET score=user_tag_affinity.score+EXCLUDED.score
        RETURNING tag
      ), invalidated AS (
        DELETE FROM recommendation_cache WHERE user_id=${userId}::uuid RETURNING user_id
      )
      SELECT rating FROM preference LIMIT 1
    `;
    if (!saved) return NextResponse.json({ error: { message: "That song is not in the catalog yet. Play it once, then rate it." } }, { status: 404 });
    return NextResponse.json({ rating: Number(saved.rating) });
  } catch (error) {
    console.error("Track rating save failed:", error instanceof Error ? error.message : "database error");
    return NextResponse.json({ error: { message: "Your rating could not be saved." } }, { status: 503 });
  }
}
