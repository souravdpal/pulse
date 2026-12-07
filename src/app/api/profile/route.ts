import { NextResponse } from "next/server";
import { connection } from "next/server";
import { db } from "@/lib/db";
import { getAnonymousUser } from "@/lib/anonymous-user";

export async function GET(request: Request) {
  await connection();
  if (!process.env.DATABASE_URL) return NextResponse.json({ profile: null, persistence: "local" });
  try {
    const { id } = await getAnonymousUser();
    const sql = db();
    const [summaryRows, weeklyRows, topArtists, topGenres, likedRows, recentRows, playlistRows, settingsRows, exportRows] = await Promise.all([
      sql`SELECT
        (SELECT count(*)::int FROM likes WHERE user_id = ${id}::uuid) AS "likedSongs",
        (SELECT count(DISTINCT track_id)::int FROM user_track_stats WHERE user_id = ${id}::uuid) AS "tracksPlayed",
        (SELECT count(*)::int FROM playlists WHERE user_id = ${id}::uuid AND is_auto = false) AS "playlistCount"`,
      sql`
        WITH progress AS (
          SELECT listened_sec, created_at,
            lag(listened_sec, 1, 0) OVER (PARTITION BY session_id, track_id ORDER BY created_at) AS previous_sec
          FROM events WHERE user_id = ${id}::uuid AND type = 'play_progress'
            AND created_at >= now() - interval '7 days' AND listened_sec IS NOT NULL
        ) SELECT COALESCE(sum(GREATEST(0, listened_sec - previous_sec)), 0)::real AS seconds
          FROM progress WHERE created_at >= now() - interval '7 days'
      `,
      sql`SELECT a.name, aff.plays, aff.score FROM user_artist_affinity aff JOIN artists a ON a.id=aff.artist_id WHERE aff.user_id=${id}::uuid ORDER BY aff.score DESC, aff.plays DESC LIMIT 5`,
      sql`SELECT genre, score FROM user_genre_affinity WHERE user_id=${id}::uuid AND score > 0 ORDER BY score DESC LIMIT 5`,
      sql`SELECT t.yt_video_id AS "ytId", t.title, COALESCE(a.name,'Various artists') AS artist, t.duration_sec AS "durationSec", COALESCE(t.thumbnail_url,'https://i.ytimg.com/vi/' || t.yt_video_id || '/hqdefault.jpg') AS cover FROM likes l JOIN tracks t ON t.id=l.track_id LEFT JOIN artists a ON a.id=t.artist_id WHERE l.user_id=${id}::uuid ORDER BY l.created_at DESC LIMIT 100`,
      sql`SELECT DISTINCT ON (t.id) t.yt_video_id AS "ytId", t.title, COALESCE(a.name,'Various artists') AS artist, t.duration_sec AS "durationSec", COALESCE(t.thumbnail_url,'https://i.ytimg.com/vi/' || t.yt_video_id || '/hqdefault.jpg') AS cover FROM events e JOIN tracks t ON t.id=e.track_id LEFT JOIN artists a ON a.id=t.artist_id WHERE e.user_id=${id}::uuid AND e.type IN ('play_start','play_complete','replay') ORDER BY t.id,e.created_at DESC LIMIT 50`,
      sql`SELECT id::text AS id,name,kind,cover_url AS cover,updated_at AS "updatedAt" FROM playlists WHERE user_id=${id}::uuid ORDER BY updated_at DESC LIMIT 50`,
      sql`SELECT autoplay,"allow_long_mixes" AS "allowLongMixes",show_explicit AS "showExplicit",updated_at AS "updatedAt" FROM user_settings WHERE user_id=${id}::uuid`,
      sql`SELECT t.yt_video_id AS "ytId",t.title,COALESCE(a.name,'Various artists') AS artist,t.duration_sec AS "durationSec",COALESCE(t.thumbnail_url,'https://i.ytimg.com/vi/' || t.yt_video_id || '/hqdefault.jpg') AS cover FROM user_track_stats s JOIN tracks t ON t.id=s.track_id LEFT JOIN artists a ON a.id=t.artist_id WHERE s.user_id=${id}::uuid ORDER BY s.last_played DESC NULLS LAST LIMIT 200`,
    ]);
    const [summary] = summaryRows;
    const [weekly] = weeklyRows;
    const [settings] = settingsRows;
    const [lastSyncedRows] = await Promise.all([sql`SELECT GREATEST((SELECT max(created_at) FROM events WHERE user_id=${id}::uuid),(SELECT updated_at FROM playback_state WHERE user_id=${id}::uuid)) AS "lastSyncedAt"`]);
    const [lastSynced] = lastSyncedRows;
    const profile = {
      stats: { ...summary, listeningHoursWeek: Math.round((Number(weekly?.seconds) || 0) / 360) / 10 },
      topArtists, topGenres, liked: likedRows, recent: recentRows, playlists: playlistRows,
      settings: settings ?? { autoplay: false, allowLongMixes: false, showExplicit: false },
      lastSyncedAt: lastSynced?.lastSyncedAt ?? null,
    };
    if (new URL(request.url).searchParams.get("export") === "1") {
      return new NextResponse(JSON.stringify({ profile, listeningHistory: exportRows }, null, 2), {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": 'attachment; filename="pulse-listening-data.json"',
          "Cache-Control": "private, no-store",
        },
      });
    }
    return NextResponse.json({ profile }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Profile load failed:", error instanceof Error ? error.message : "database error");
    return NextResponse.json({ error: { code: "PROFILE_UNAVAILABLE", message: "Your account data could not be loaded." } }, { status: 503 });
  }
}

export async function DELETE() {
  if (!process.env.DATABASE_URL) return NextResponse.json({ deleted: false, persistence: "local" }, { status: 202 });
  try {
    const { id } = await getAnonymousUser();
    const sql = db();
    await sql`
      WITH deleted_likes AS (DELETE FROM likes WHERE user_id=${id}::uuid),
      deleted_events AS (DELETE FROM events WHERE user_id=${id}::uuid),
      deleted_track_stats AS (DELETE FROM user_track_stats WHERE user_id=${id}::uuid),
      deleted_artist_stats AS (DELETE FROM user_artist_affinity WHERE user_id=${id}::uuid),
      deleted_genre_stats AS (DELETE FROM user_genre_affinity WHERE user_id=${id}::uuid),
      deleted_time_stats AS (DELETE FROM user_time_profile WHERE user_id=${id}::uuid),
      deleted_progress AS (DELETE FROM track_progress WHERE user_id=${id}::uuid),
      deleted_playback AS (DELETE FROM playback_state WHERE user_id=${id}::uuid),
      deleted_taste AS (DELETE FROM user_taste_vec WHERE user_id=${id}::uuid),
      deleted_cache AS (DELETE FROM recommendation_cache WHERE user_id=${id}::uuid)
      SELECT 1
    `;
    return NextResponse.json({ deleted: true });
  } catch (error) {
    console.error("Listening history delete failed:", error instanceof Error ? error.message : "database error");
    return NextResponse.json({ error: { code: "HISTORY_DELETE_FAILED", message: "Your listening history could not be deleted." } }, { status: 503 });
  }
}
