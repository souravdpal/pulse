import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { getAnonymousUser } from "@/lib/anonymous-user";

type Context = { params: Promise<{ id: string }> };
const idSchema = z.string().uuid();
const trackSchema = z.object({ ytId: z.string().regex(/^[A-Za-z0-9_-]{11}$/) }).strict();
const editSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  coverUrl: z.string().max(2048).url().nullable().optional().refine((value) => {
    if (value == null) return true;
    try { return ["http:", "https:"].includes(new URL(value).protocol); } catch { return false; }
  }),
}).strict().refine((value) => value.name !== undefined || value.coverUrl !== undefined);
const deletePlaylistSchema = z.object({ deletePlaylist: z.literal(true) }).strict();

export async function GET(_request: Request, context: Context) {
  const { id: playlistId } = await context.params;
  if (!idSchema.safeParse(playlistId).success) return NextResponse.json({ error: { code: "PLAYLIST_NOT_FOUND", message: "This playlist could not be found." } }, { status: 404 });
  try {
    const { id: userId } = await getAnonymousUser();
    const sql = db();
    const [playlist] = await sql`
      SELECT p.id::text AS id,p.name,p.kind,p.cover_url AS "coverUrl",
        COALESCE(p.cover_url,(SELECT t.thumbnail_url FROM playlist_tracks pt JOIN tracks t ON t.id=pt.track_id WHERE pt.playlist_id=p.id ORDER BY pt.position LIMIT 1)) AS cover
      FROM playlists p WHERE p.id=${playlistId}::uuid AND p.user_id=${userId}::uuid AND p.is_auto=false LIMIT 1
    `;
    if (!playlist) return NextResponse.json({ error: { code: "PLAYLIST_NOT_FOUND", message: "This playlist could not be found." } }, { status: 404 });
    const tracks = await sql`
      SELECT t.id::text AS id,t.yt_video_id AS "ytId",t.title,COALESCE(a.name,'Various artists') AS artist,t.duration_sec AS "durationSec",
        COALESCE(t.thumbnail_url,'https://i.ytimg.com/vi/' || t.yt_video_id || '/hqdefault.jpg') AS cover
      FROM playlist_tracks pt JOIN tracks t ON t.id=pt.track_id LEFT JOIN artists a ON a.id=t.artist_id
      WHERE pt.playlist_id=${playlistId}::uuid ORDER BY pt.position LIMIT 500
    `;
    return NextResponse.json({ playlist, tracks }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (cause) {
    console.error("Playlist load failed:", cause instanceof Error ? cause.message : "database error");
    return NextResponse.json({ error: { code: "PLAYLIST_UNAVAILABLE", message: "This playlist could not be loaded." } }, { status: 503 });
  }
}

export async function PATCH(request: Request, context: Context) {
  const { id: playlistId } = await context.params;
  if (!idSchema.safeParse(playlistId).success) return NextResponse.json({ error: { code: "PLAYLIST_NOT_FOUND", message: "This playlist could not be found." } }, { status: 404 });
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: { code: "INVALID_JSON", message: "Send playlist changes." } }, { status: 400 }); }
  const parsed = editSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: { code: "INVALID_PLAYLIST_EDIT", message: "Use a playlist name and a valid HTTP or HTTPS cover image URL." } }, { status: 400 });
  try {
    const { id: userId } = await getAnonymousUser();
    const nameWasSent = parsed.data.name !== undefined;
    const coverWasSent = parsed.data.coverUrl !== undefined;
    const [playlist] = await db()`
      UPDATE playlists SET
        name=CASE WHEN ${nameWasSent} THEN ${parsed.data.name ?? ""} ELSE name END,
        cover_url=CASE WHEN ${coverWasSent} THEN ${parsed.data.coverUrl ?? null} ELSE cover_url END,
        updated_at=now()
      WHERE id=${playlistId}::uuid AND user_id=${userId}::uuid AND is_auto=false
      RETURNING id::text AS id,name,kind,cover_url AS "coverUrl"
    `;
    if (!playlist) return NextResponse.json({ error: { code: "PLAYLIST_NOT_FOUND", message: "This playlist could not be found." } }, { status: 404 });
    return NextResponse.json({ playlist });
  } catch (cause) {
    console.error("Playlist edit failed:", cause instanceof Error ? cause.message : "database error");
    return NextResponse.json({ error: { code: "PLAYLIST_UPDATE_FAILED", message: "These playlist changes could not be saved." } }, { status: 503 });
  }
}

export async function POST(request: Request, context: Context) {
  const { id: playlistId } = await context.params;
  if (!idSchema.safeParse(playlistId).success) return NextResponse.json({ error: { code: "PLAYLIST_NOT_FOUND", message: "This playlist could not be found." } }, { status: 404 });
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: { code: "INVALID_JSON", message: "Choose a song to add." } }, { status: 400 }); }
  const parsed = trackSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: { code: "INVALID_TRACK", message: "Choose a valid track." } }, { status: 400 });
  try {
    const { id: userId } = await getAnonymousUser();
    const sql = db();
    const [added] = await sql`
      WITH owned AS (SELECT id FROM playlists WHERE id=${playlistId}::uuid AND user_id=${userId}::uuid AND is_auto=false FOR UPDATE),
      chosen AS (SELECT id FROM tracks WHERE yt_video_id=${parsed.data.ytId} AND is_playable=true LIMIT 1),
      next_position AS (SELECT COALESCE(max(position)+1,0) AS position FROM playlist_tracks WHERE playlist_id=${playlistId}::uuid),
      inserted AS (
        INSERT INTO playlist_tracks (playlist_id,track_id,position)
        SELECT owned.id,chosen.id,next_position.position FROM owned CROSS JOIN chosen CROSS JOIN next_position
        ON CONFLICT (playlist_id,track_id) DO NOTHING RETURNING track_id
      ) SELECT inserted.track_id::text AS "trackId" FROM inserted
    `;
    if (added) {
      await sql`UPDATE playlists SET updated_at=now() WHERE id=${playlistId}::uuid AND user_id=${userId}::uuid`;
      return NextResponse.json({ added: true });
    }
    const [owned] = await sql`SELECT id FROM playlists WHERE id=${playlistId}::uuid AND user_id=${userId}::uuid AND is_auto=false LIMIT 1`;
    if (!owned) return NextResponse.json({ error: { code: "PLAYLIST_NOT_FOUND", message: "This playlist could not be found." } }, { status: 404 });
    return NextResponse.json({ added: false, alreadyAdded: true });
  } catch (cause) {
    console.error("Track add to playlist failed:", cause instanceof Error ? cause.message : "database error");
    return NextResponse.json({ error: { code: "PLAYLIST_UPDATE_FAILED", message: "This track could not be added." } }, { status: 503 });
  }
}

export async function DELETE(request: Request, context: Context) {
  const { id: playlistId } = await context.params;
  if (!idSchema.safeParse(playlistId).success) return NextResponse.json({ error: { code: "PLAYLIST_NOT_FOUND", message: "This playlist could not be found." } }, { status: 404 });
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: { code: "INVALID_JSON", message: "Choose a track to remove." } }, { status: 400 }); }
  const deletePlaylist = deletePlaylistSchema.safeParse(body);
  if (deletePlaylist.success) {
    try {
      const { id: userId } = await getAnonymousUser();
      const deleted = await db()`
        DELETE FROM playlists WHERE id=${playlistId}::uuid AND user_id=${userId}::uuid AND is_auto=false RETURNING id
      `;
      if (!deleted.length) return NextResponse.json({ error: { code: "PLAYLIST_NOT_FOUND", message: "This playlist could not be found." } }, { status: 404 });
      return NextResponse.json({ deleted: true });
    } catch (cause) {
      console.error("Playlist delete failed:", cause instanceof Error ? cause.message : "database error");
      return NextResponse.json({ error: { code: "PLAYLIST_DELETE_FAILED", message: "This playlist could not be deleted." } }, { status: 503 });
    }
  }
  const parsed = trackSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: { code: "INVALID_TRACK", message: "Choose a valid track." } }, { status: 400 });
  try {
    const { id: userId } = await getAnonymousUser();
    const result = await db()`
      DELETE FROM playlist_tracks pt USING playlists p,tracks t
      WHERE pt.playlist_id=p.id AND pt.track_id=t.id AND p.id=${playlistId}::uuid AND p.user_id=${userId}::uuid AND p.is_auto=false AND t.yt_video_id=${parsed.data.ytId}
      RETURNING pt.track_id
    `;
    return NextResponse.json({ removed: result.length > 0 });
  } catch (cause) {
    console.error("Track remove from playlist failed:", cause instanceof Error ? cause.message : "database error");
    return NextResponse.json({ error: { code: "PLAYLIST_UPDATE_FAILED", message: "This track could not be removed." } }, { status: 503 });
  }
}
