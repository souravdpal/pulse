import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { getAnonymousUser } from "@/lib/anonymous-user";

const idSchema = z.string().regex(/^[A-Za-z0-9_-]{11}$/);

export async function GET(request: Request) {
  const parsed = idSchema.safeParse(new URL(request.url).searchParams.get("ytId"));
  if (!parsed.success) return NextResponse.json({ error: { code: "INVALID_TRACK", message: "Choose a valid YouTube Music track." } }, { status: 400 });
  if (!process.env.DATABASE_URL) return NextResponse.json({ liked: false, persistence: "local" });
  try {
    const { id } = await getAnonymousUser();
    const sql = db();
    const [row] = await sql`SELECT 1 FROM likes l JOIN tracks t ON t.id = l.track_id WHERE l.user_id = ${id}::uuid AND t.yt_video_id = ${parsed.data} LIMIT 1`;
    return NextResponse.json({ liked: Boolean(row) });
  } catch (error) {
    console.error("Like status lookup failed:", error instanceof Error ? error.message : "database error");
    return NextResponse.json({ error: { code: "LIKES_UNAVAILABLE", message: "Your liked songs could not be loaded." } }, { status: 503 });
  }
}

async function updateLike(request: Request, liked: boolean) {
  let raw: unknown;
  try { raw = await request.json(); } catch { return NextResponse.json({ error: { code: "INVALID_JSON", message: "Send a track id." } }, { status: 400 }); }
  const parsed = z.object({ ytId: idSchema }).safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: { code: "INVALID_TRACK", message: "Choose a valid YouTube Music track." } }, { status: 400 });
  if (!process.env.DATABASE_URL) return NextResponse.json({ liked, saved: false }, { status: 202 });
  try {
    const { id } = await getAnonymousUser();
    const sql = db();
    const [track] = await sql`SELECT id FROM tracks WHERE yt_video_id = ${parsed.data.ytId} AND is_playable = true`;
    if (!track?.id) return NextResponse.json({ error: { code: "TRACK_NOT_FOUND", message: "Search for this song before saving it." } }, { status: 404 });
    if (liked) await sql`INSERT INTO likes (user_id, track_id) VALUES (${id}::uuid, ${track.id}::uuid) ON CONFLICT DO NOTHING`;
    else await sql`DELETE FROM likes WHERE user_id = ${id}::uuid AND track_id = ${track.id}::uuid`;
    return NextResponse.json({ liked, saved: true });
  } catch (error) {
    console.error("Like update failed:", error instanceof Error ? error.message : "database error");
    return NextResponse.json({ error: { code: "LIKES_UNAVAILABLE", message: "Your liked songs could not be saved." } }, { status: 503 });
  }
}

export async function POST(request: Request) { return updateLike(request, true); }
export async function DELETE(request: Request) { return updateLike(request, false); }
