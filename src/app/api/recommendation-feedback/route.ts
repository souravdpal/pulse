import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { getAnonymousUser } from "@/lib/anonymous-user";

const schema = z.object({ ytId: z.string().regex(/^[A-Za-z0-9_-]{11}$/), action: z.enum(["remove", "less"]) }).strict();

export async function POST(request: Request) {
  let raw: unknown;
  try { raw = await request.json(); } catch { return NextResponse.json({ error: { message: "Send a song and a feedback action." } }, { status: 400 }); }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: { message: "Choose a valid recommendation action." } }, { status: 400 });
  if (!process.env.DATABASE_URL) return NextResponse.json({ saved: false, persistence: "local" });

  try {
    const { id: userId } = await getAnonymousUser();
    const { ytId, action } = parsed.data;
    const remove = action === "remove";
    const sql = db();
    const [result] = await sql`
      WITH target AS (
        SELECT t.id AS track_id,t.artist_id,t.genre,t.tags
        FROM tracks t WHERE t.yt_video_id=${ytId} LIMIT 1
      ), preference AS (
        INSERT INTO user_track_preferences (user_id,track_id,dismissed,less_like,updated_at)
        SELECT ${userId}::uuid,track_id,${remove},${!remove},now() FROM target
        ON CONFLICT (user_id,track_id) DO UPDATE SET
          dismissed=user_track_preferences.dismissed OR EXCLUDED.dismissed,
          less_like=user_track_preferences.less_like OR EXCLUDED.less_like,
          updated_at=now()
        RETURNING track_id
      ), artist_affinity AS (
        INSERT INTO user_artist_affinity (user_id,artist_id,score)
        SELECT ${userId}::uuid,artist_id,-2.5 FROM target WHERE artist_id IS NOT NULL AND ${!remove}
        ON CONFLICT (user_id,artist_id) DO UPDATE SET score=user_artist_affinity.score+EXCLUDED.score
        RETURNING artist_id
      ), genre_affinity AS (
        INSERT INTO user_genre_affinity (user_id,genre,score)
        SELECT ${userId}::uuid,genre,-1.5 FROM target WHERE genre IS NOT NULL AND ${!remove}
        ON CONFLICT (user_id,genre) DO UPDATE SET score=user_genre_affinity.score+EXCLUDED.score
        RETURNING genre
      ), invalidated AS (
        DELETE FROM recommendation_cache WHERE user_id=${userId}::uuid RETURNING user_id
      )
      SELECT track_id::text AS track_id FROM preference LIMIT 1
    `;
    if (!remove) {
      try {
        await sql`
          WITH target AS (SELECT tags FROM tracks WHERE yt_video_id=${ytId} LIMIT 1),
          tags AS (
            SELECT DISTINCT lower(tag_values.tag) AS tag
            FROM target CROSS JOIN LATERAL unnest(target.tags) AS tag_values(tag)
            WHERE length(tag_values.tag)>1
          )
          INSERT INTO user_tag_affinity (user_id,tag,score)
          SELECT ${userId}::uuid,tag,-2.0 FROM tags
          ON CONFLICT (user_id,tag) DO UPDATE SET score=user_tag_affinity.score+EXCLUDED.score
        `;
      } catch { /* Migration 005 tag table is optional. */ }
    }
    if (!result) return NextResponse.json({ error: { message: "That song is not in your recommendations." } }, { status: 404 });
    return NextResponse.json({ saved: true, action });
  } catch (error) {
    console.error("Recommendation feedback could not be saved:", error instanceof Error ? error.message : "database error");
    return NextResponse.json({ error: { message: "Recommendation feedback could not be saved." } }, { status: 503 });
  }
}
