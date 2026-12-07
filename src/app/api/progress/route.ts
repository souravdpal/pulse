import { NextResponse } from "next/server";
import { connection } from "next/server";
import { db } from "@/lib/db";
import { getAnonymousUser } from "@/lib/anonymous-user";

type SavedTrack = { id: string; ytId?: string; title: string; artist: string; album: string; duration: string; color: string; image: string };
type ProgressPayload = { current: SavedTrack | null; queue: SavedTrack[]; index: number; positionSec: number; durationSec: number; volume: number; repeat: "off" | "all" | "one"; shuffle: boolean; queueSource: "standard" | "playlist" };

function errorResponse(code: string, message: string, status: number) { return NextResponse.json({ error: { code, message } }, { status }); }
function parsePayload(value: unknown): ProgressPayload | null {
  if (!value || typeof value !== "object") return null;
  const input = value as Record<string, unknown>;
  const current = input.current;
  const validTrack = (item: unknown): item is SavedTrack => {
    if (!item || typeof item !== "object") return false;
    const track = item as Record<string, unknown>;
    return ["id", "title", "artist", "album", "duration", "color", "image"].every((key) => typeof track[key] === "string" && (track[key] as string).length <= 500) && (track.ytId === undefined || typeof track.ytId === "string");
  };
  if (current !== null && !validTrack(current)) return null;
  if (!Array.isArray(input.queue) || input.queue.length > 500 || !input.queue.every(validTrack)) return null;
  if (!Number.isInteger(input.index) || Number(input.index) < -1 || Number(input.index) > 500) return null;
  if (typeof input.positionSec !== "number" || !Number.isFinite(input.positionSec) || input.positionSec < 0 || input.positionSec > 60 * 60 * 24) return null;
  if (typeof input.durationSec !== "number" || !Number.isFinite(input.durationSec) || input.durationSec < 0 || input.durationSec > 60 * 60 * 24) return null;
  if (typeof input.volume !== "number" || input.volume < 0 || input.volume > 1) return null;
  if (!(input.repeat === "off" || input.repeat === "all" || input.repeat === "one") || typeof input.shuffle !== "boolean") return null;
  if (input.queueSource !== undefined && input.queueSource !== "standard" && input.queueSource !== "playlist") return null;
  return { current: current as SavedTrack | null, queue: input.queue, index: Number(input.index), positionSec: input.positionSec, durationSec: input.durationSec, volume: input.volume, repeat: input.repeat, shuffle: input.shuffle, queueSource: input.queueSource === "playlist" ? "playlist" : "standard" };
}

export async function GET() {
  await connection();
  if (!process.env.DATABASE_URL) return NextResponse.json({ progress: null, persistence: "local" });
  try {
    const { id } = await getAnonymousUser();
    const sql = db();
    const [record] = await sql`SELECT queue, queue_index AS "index", position_sec AS "positionSec", volume, repeat, shuffle, updated_at AS "updatedAt" FROM playback_state WHERE user_id = ${id}::uuid`;
    return NextResponse.json({ progress: record ?? null });
  } catch (error) {
    console.error("Progress load failed:", error);
    return errorResponse("PROGRESS_UNAVAILABLE", "Saved playback is unavailable right now.", 503);
  }
}

export async function PUT(request: Request) {
  try {
    const payload = parsePayload(await request.json());
    if (!payload) return errorResponse("INVALID_PROGRESS", "The playback progress payload is invalid.", 400);
    if (!process.env.DATABASE_URL) return NextResponse.json({ saved: false, persistence: "local" }, { status: 202 });
    const { id } = await getAnonymousUser();
    const sql = db();
    const queue = JSON.stringify({ current: payload.current, items: payload.queue, index: payload.index, durationSec: payload.durationSec, queueSource: payload.queueSource });
    const [record] = await sql`
      INSERT INTO playback_state (user_id, track_id, position_sec, queue, queue_index, volume, repeat, shuffle, updated_at)
      VALUES (${id}::uuid, NULL, ${payload.positionSec}, ${queue}::jsonb, ${payload.index}, ${payload.volume}, ${payload.repeat}, ${payload.shuffle}, now())
      ON CONFLICT (user_id) DO UPDATE SET
        track_id = NULL,
        position_sec = EXCLUDED.position_sec,
        queue = EXCLUDED.queue,
        queue_index = EXCLUDED.queue_index,
        volume = EXCLUDED.volume,
        repeat = EXCLUDED.repeat,
        shuffle = EXCLUDED.shuffle,
        updated_at = now()
      RETURNING updated_at AS "updatedAt"
    `;
    return NextResponse.json({ updatedAt: record?.updatedAt ?? new Date().toISOString() });
  } catch (error) {
    if (error instanceof SyntaxError) return errorResponse("INVALID_JSON", "Send a JSON progress payload.", 400);
    console.error("Progress save failed:", error);
    return errorResponse("PROGRESS_UNAVAILABLE", "Playback progress could not be saved.", 503);
  }
}

export async function POST(request: Request) {
  // sendBeacon sends POST; decode it and apply the same validation as PUT.
  return PUT(new Request(request.url, { method: "PUT", headers: request.headers, body: await request.text() }));
}
