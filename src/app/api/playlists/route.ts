import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { getAnonymousUser } from "@/lib/anonymous-user";

const createSchema = z.object({
  name: z.string().trim().min(1).max(60),
  ytIds: z.array(z.string().regex(/^[A-Za-z0-9_-]{11}$/)).max(100).optional().default([]),
}).strict();

export async function GET() {
  if (!process.env.DATABASE_URL) return NextResponse.json({ playlists: [], persistence: "local" });
  try {
    const { id } = await getAnonymousUser();
    const playlists = await db()`
      SELECT p.id::text AS id, p.name, p.kind,
        COALESCE(p.cover_url, (
          SELECT COALESCE(t.thumbnail_url, 'https://i.ytimg.com/vi/' || t.yt_video_id || '/hqdefault.jpg')
          FROM playlist_tracks first_pt
          JOIN tracks t ON t.id=first_pt.track_id
          WHERE first_pt.playlist_id=p.id
          ORDER BY first_pt.position
          LIMIT 1
        )) AS cover,
        p.updated_at AS "updatedAt", count(pt.track_id)::int AS "trackCount"
      FROM playlists p LEFT JOIN playlist_tracks pt ON pt.playlist_id=p.id
      WHERE p.user_id=${id}::uuid AND p.is_auto=false
      GROUP BY p.id ORDER BY p.updated_at DESC LIMIT 100
    `;
    return NextResponse.json({ playlists }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (cause) {
    console.error("Playlist list failed:", cause instanceof Error ? cause.message : "database error");
    return NextResponse.json({ error: { code: "PLAYLISTS_UNAVAILABLE", message: "Your playlists could not be loaded." } }, { status: 503 });
  }
}

export async function POST(request: Request) {
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: { code: "INVALID_JSON", message: "Send a playlist name." } }, { status: 400 }); }
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: { code: "INVALID_PLAYLIST", message: "Choose a name from 1 to 60 characters." } }, { status: 400 });
  if (!process.env.DATABASE_URL) return NextResponse.json({ error: { code: "DATABASE_UNAVAILABLE", message: "Playlist saving is unavailable." } }, { status: 503 });
  try {
    const { id } = await getAnonymousUser();
    const [playlist] = await db()`
      WITH created AS (
        INSERT INTO playlists (user_id, name, kind, is_auto)
        VALUES (${id}::uuid, ${parsed.data.name}, 'user', false)
        RETURNING id, name, kind, updated_at
      ), selected AS (
        SELECT DISTINCT ON (t.id) t.id AS track_id, requested.ordinality
        FROM unnest(${parsed.data.ytIds}::text[]) WITH ORDINALITY AS requested(yt_id, ordinality)
        JOIN tracks t ON t.yt_video_id=requested.yt_id AND t.is_playable=true
        ORDER BY t.id, requested.ordinality
      ), inserted AS (
        INSERT INTO playlist_tracks (playlist_id, track_id, position)
        SELECT created.id, selected.track_id, row_number() OVER (ORDER BY selected.ordinality)::integer - 1
        FROM created CROSS JOIN selected
        ON CONFLICT (playlist_id, track_id) DO NOTHING
        RETURNING track_id
      )
      SELECT created.id::text AS id, created.name, created.kind, created.updated_at AS "updatedAt",
        (SELECT count(*)::integer FROM inserted) AS "trackCount"
      FROM created
    `;
    return NextResponse.json({ playlist }, { status: 201 });
  } catch (cause) {
    console.error("Playlist create failed:", cause instanceof Error ? cause.message : "database error");
    return NextResponse.json({ error: { code: "PLAYLIST_CREATE_FAILED", message: "This playlist could not be created." } }, { status: 503 });
  }
}
