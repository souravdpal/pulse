import { NextResponse } from "next/server";
import { z } from "zod";
import { connection } from "next/server";
import { db } from "@/lib/db";
import { getAnonymousUser } from "@/lib/anonymous-user";
import { generatePlaylistMix, isAiConfigured } from "@/lib/gemini";

const requestSchema = z.object({
  prompt: z.string().trim().min(8).max(240),
  count: z.number().int().min(8).max(24).default(12),
}).strict();

export async function POST(request: Request) {
  await connection();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: { code: "INVALID_JSON", message: "Describe the kind of playlist you want." } }, { status: 400 });
  }
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: { code: "INVALID_PLAYLIST_PROMPT", message: "Describe a mood or moment in 8 to 240 characters." } }, { status: 400 });
  if (!isAiConfigured()) return NextResponse.json({ error: { code: "AI_NOT_CONFIGURED", message: "AI is not configured yet. Run `neon deploy --env .env.local` to pull the branch gateway credentials (prepaid AI credits are required), or configure a server-side Gemini key." } }, { status: 503 });
  if (!process.env.DATABASE_URL) return NextResponse.json({ error: { code: "DATABASE_UNAVAILABLE", message: "Saving an AI playlist requires the music library database." } }, { status: 503 });

  try {
    const { id: userId } = await getAnonymousUser();
    const sql = db();
    const [settings] = await sql`SELECT show_explicit FROM user_settings WHERE user_id=${userId}::uuid`;
    const candidateRows = await sql`
      SELECT t.id::text AS id, t.title, COALESCE(a.name, 'Unknown artist') AS artist, t.genre, (
          COALESCE(stats.score, 0) * 4 +
          COALESCE(artist_aff.score, 0) * 12 +
          COALESCE(genre_aff.score, 0) * 10 +
          LN(COALESCE(t.view_count, 0)::double precision + 1)
        )::real AS score
      FROM tracks t
      LEFT JOIN artists a ON a.id=t.artist_id
      LEFT JOIN user_track_stats stats ON stats.track_id=t.id AND stats.user_id=${userId}::uuid
      LEFT JOIN user_artist_affinity artist_aff ON artist_aff.artist_id=t.artist_id AND artist_aff.user_id=${userId}::uuid
      LEFT JOIN user_genre_affinity genre_aff ON lower(genre_aff.genre)=lower(t.genre) AND genre_aff.user_id=${userId}::uuid
      WHERE t.is_playable=true AND t.duration_sec BETWEEN 45 AND 599
        AND t.title !~* '(mix|playlist|live|compilation|full album|radio|podcast|audiobook|interview|episode)'
        AND (${settings?.show_explicit === true} OR t.is_explicit=false)
      ORDER BY score DESC, COALESCE(stats.last_played, t.created_at) DESC, t.view_count DESC NULLS LAST
      LIMIT 100
    `;
    const candidates = candidateRows.map((row) => ({
      id: String(row.id),
      title: String(row.title),
      artist: String(row.artist),
      genre: typeof row.genre === "string" ? row.genre : null,
      score: Number(row.score),
    }));
    if (candidates.length < 4) return NextResponse.json({ error: { code: "NOT_ENOUGH_TRACKS", message: "Play or search for a few songs first so Pulse has music to build with." } }, { status: 409 });

    const mix = await generatePlaylistMix({ prompt: parsed.data.prompt, count: parsed.data.count, candidates });
    if (!mix) return NextResponse.json({ error: { code: "AI_UNAVAILABLE", message: "AI could not create this mix. Check gateway credentials, model access, and prepaid AI credits." } }, { status: 503 });

    const [playlist] = await sql`
      WITH created AS (
        INSERT INTO playlists (user_id, name, kind, is_auto)
        VALUES (${userId}::uuid, ${mix.name}, 'mood_mix', false)
        RETURNING id, name, kind
      ), selected AS (
        SELECT t.id AS track_id, requested.ordinality
        FROM unnest(${mix.trackIds}::uuid[]) WITH ORDINALITY AS requested(track_id, ordinality)
        JOIN tracks t ON t.id=requested.track_id AND t.is_playable=true
      ), inserted AS (
        INSERT INTO playlist_tracks (playlist_id, track_id, position)
        SELECT created.id, selected.track_id, (selected.ordinality - 1)::integer
        FROM created CROSS JOIN selected
        ON CONFLICT (playlist_id, track_id) DO NOTHING
        RETURNING track_id
      )
      SELECT created.id::text AS id, created.name, created.kind,
        (SELECT count(*)::integer FROM inserted) AS "trackCount"
      FROM created
    `;
    if (!playlist || playlist.trackCount < 4) {
      return NextResponse.json({ error: { code: "PLAYLIST_SAVE_FAILED", message: "The AI mix could not be saved with enough playable songs." } }, { status: 503 });
    }
    return NextResponse.json({ playlist, description: mix.description }, { status: 201 });
  } catch (error) {
    console.error("AI playlist creation failed:", error instanceof Error ? error.message : "database error");
    return NextResponse.json({ error: { code: "PLAYLIST_CREATE_FAILED", message: "This AI playlist could not be created." } }, { status: 503 });
  }
}
