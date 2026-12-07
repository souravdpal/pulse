import { NextResponse } from "next/server";
import { connection } from "next/server";
import { db } from "@/lib/db";
import { getAnonymousUser } from "@/lib/anonymous-user";
import { highQualityArtwork } from "@/lib/music";

export async function GET() {
  await connection();
  if (!process.env.DATABASE_URL) return NextResponse.json({ liked: [], recent: [], playlists: [], persistence: "local" });
  try {
    const { id: userId } = await getAnonymousUser();
    const sql = db();
    const [liked, recent, playlists] = await Promise.all([
      sql`
        SELECT t.id::text AS id, t.yt_video_id AS "ytId", t.title, COALESCE(a.name,'Unknown artist') AS artist,
          t.duration_sec AS "durationSec", COALESCE(t.thumbnail_url, 'https://i.ytimg.com/vi/' || t.yt_video_id || '/hqdefault.jpg') AS cover
        FROM likes l JOIN tracks t ON t.id=l.track_id LEFT JOIN artists a ON a.id=t.artist_id
        WHERE l.user_id=${userId}::uuid ORDER BY l.created_at DESC LIMIT 100
      `,
      sql`
        SELECT DISTINCT ON (t.id) t.id::text AS id, t.yt_video_id AS "ytId", t.title, COALESCE(a.name,'Unknown artist') AS artist,
          t.duration_sec AS "durationSec", COALESCE(t.thumbnail_url, 'https://i.ytimg.com/vi/' || t.yt_video_id || '/hqdefault.jpg') AS cover
        FROM events e JOIN tracks t ON t.id=e.track_id LEFT JOIN artists a ON a.id=t.artist_id
        WHERE e.user_id=${userId}::uuid AND e.type IN ('play_start','play_complete','replay')
        ORDER BY t.id, e.created_at DESC
      `,
      sql`
        SELECT p.id::text AS id, p.name, p.kind,
          COALESCE(p.cover_url, (
            SELECT COALESCE(t.thumbnail_url, 'https://i.ytimg.com/vi/' || t.yt_video_id || '/hqdefault.jpg')
            FROM playlist_tracks pt
            JOIN tracks t ON t.id=pt.track_id
            WHERE pt.playlist_id=p.id
            ORDER BY pt.position
            LIMIT 1
          )) AS cover
        FROM playlists p
        WHERE p.user_id=${userId}::uuid
        ORDER BY p.updated_at DESC
        LIMIT 50
      `,
    ]);
    const withQualityArt = (items: typeof liked) => items.map((item) => ({ ...item, cover: highQualityArtwork(item.cover, item.ytId) }));
    return NextResponse.json({ liked: withQualityArt(liked), recent: withQualityArt(recent.slice(0, 50)), playlists });
  } catch (error) {
    console.error("Library load failed:", error instanceof Error ? error.message : "database error");
    return NextResponse.json({ error: { code: "LIBRARY_UNAVAILABLE", message: "Your library could not be loaded." } }, { status: 503 });
  }
}
