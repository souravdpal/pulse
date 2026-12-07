import { NextResponse } from "next/server";
import { z } from "zod";
import { connection } from "next/server";
import { db } from "@/lib/db";
import { getAnonymousUser } from "@/lib/anonymous-user";
import { generatePlaylistMix } from "@/lib/gemini";
import { diversifyPlaylistSelection, playlistSearchQueries, requestedArtistFromPrompt } from "@/lib/playlists/prompt";
import { searchYouTubeMusic } from "@/lib/youtube";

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
  if (!process.env.DATABASE_URL) return NextResponse.json({ error: { code: "DATABASE_UNAVAILABLE", message: "Saving an AI playlist requires the music library database." } }, { status: 503 });

  try {
    const { id: userId } = await getAnonymousUser();
    const requestedArtist = requestedArtistFromPrompt(parsed.data.prompt);
    const sql = db();
    const [settings] = await sql`SELECT show_explicit FROM user_settings WHERE user_id=${userId}::uuid`;
    const queries = playlistSearchQueries(parsed.data.prompt, requestedArtist);
    const seenVideos = new Set<string>();
    const discovered: Awaited<ReturnType<typeof searchYouTubeMusic>> = [];
    const collect = async (batch: string[]) => {
      const searches = await Promise.allSettled(batch.map((query) => searchYouTubeMusic(query, 40, { showExplicit: settings?.show_explicit === true })));
      for (const result of searches) {
        if (result.status !== "fulfilled") continue;
        for (const track of result.value) {
          if (seenVideos.has(track.ytId)
            || !/^[A-Za-z0-9_-]{11}$/.test(track.ytId)
            || track.durationSec < 45 || track.durationSec >= 600
            || /\b(mix|playlist|live|compilation|full album|radio|podcast|audiobook|interview|episode)\b/i.test(track.title)
            || (settings?.show_explicit !== true && track.explicit)) continue;
          seenVideos.add(track.ytId);
          discovered.push(track);
        }
      }
    };
    await collect(queries.slice(0, 3));
    const artistCount = () => new Set(discovered.map((track) => track.artist.trim().toLowerCase()).filter(Boolean)).size;
    if ((discovered.length < parsed.data.count || artistCount() < 4) && queries.length > 3) {
      await collect(queries.slice(3));
    }
    const containsRequestedArtist = !requestedArtist || discovered.some((track) => track.artist.toLowerCase().includes(requestedArtist.search));
    if (discovered.length < 4 || !containsRequestedArtist) {
      const message = !containsRequestedArtist && requestedArtist
        ? `Music search did not return playable ${requestedArtist.name} tracks. Try searching for the artist first, then make the playlist again.`
        : "Music search didn’t find enough playable songs for that prompt. Try a broader style, language, or artist.";
      return NextResponse.json({ error: { code: "NOT_ENOUGH_SEARCH_RESULTS", message } }, { status: 409 });
    }

    const searchOrder = discovered.map((track) => track.ytId);
    const input = JSON.stringify(discovered.map((track) => ({
      yt_video_id: track.ytId, title: track.title, artist_name: track.artist, channel_id: track.channelId,
      duration_sec: track.durationSec, thumbnail_url: track.image, genre: track.genre, view_count: track.viewCount,
      is_explicit: track.explicit, tags: ["youtube", "music", "playlist-search"],
    })));
    await sql`
      WITH incoming AS (
        SELECT * FROM jsonb_to_recordset(${input}::jsonb) AS x(
          yt_video_id text, title text, artist_name text, channel_id text, duration_sec integer,
          thumbnail_url text, genre text, view_count bigint, is_explicit boolean, tags text[]
        )
      ), artist_rows AS (
        INSERT INTO artists (name, yt_channel_id)
        SELECT DISTINCT ON (channel_id) artist_name, NULLIF(channel_id, '') FROM incoming WHERE channel_id <> ''
        ON CONFLICT (yt_channel_id) DO UPDATE SET name=EXCLUDED.name
        RETURNING id, name, yt_channel_id
      )
      INSERT INTO tracks (yt_video_id, title, artist_id, duration_sec, thumbnail_url, genre, view_count, is_explicit, tags)
      SELECT i.yt_video_id, i.title, COALESCE(a.id, name_match.id), i.duration_sec, i.thumbnail_url, i.genre, i.view_count, i.is_explicit, i.tags
      FROM incoming i
      LEFT JOIN artist_rows a ON a.yt_channel_id=i.channel_id AND i.channel_id <> ''
      LEFT JOIN LATERAL (SELECT id FROM artists WHERE name=i.artist_name ORDER BY created_at LIMIT 1) name_match ON a.id IS NULL
      ON CONFLICT (yt_video_id) DO UPDATE SET title=EXCLUDED.title, artist_id=EXCLUDED.artist_id,
        duration_sec=EXCLUDED.duration_sec, thumbnail_url=EXCLUDED.thumbnail_url, genre=EXCLUDED.genre,
        view_count=EXCLUDED.view_count, is_explicit=EXCLUDED.is_explicit, tags=EXCLUDED.tags
    `;
    const candidateRows = await sql`
      SELECT t.id::text AS id,t.yt_video_id AS "ytId",t.title,COALESCE(a.name,'Unknown artist') AS artist,t.genre
      FROM tracks t LEFT JOIN artists a ON a.id=t.artist_id
      WHERE t.yt_video_id=ANY(${searchOrder}::text[]) AND t.is_playable=true
      ORDER BY array_position(${searchOrder}::text[],t.yt_video_id)
    `;
    const searchScore = new Map(discovered.map((track) => [track.ytId, track.score]));
    const candidates = candidateRows.map((row) => ({
      id: String(row.id), title: String(row.title), artist: String(row.artist),
      genre: typeof row.genre === "string" ? row.genre : null,
      score: searchScore.get(String(row.ytId)) ?? 0,
    }));
    if (candidates.length < 4) {
      return NextResponse.json({ error: { code: "SEARCH_RESULTS_UNAVAILABLE", message: "Fresh search results could not be saved. Try again in a moment." } }, { status: 503 });
    }

    const mix = await generatePlaylistMix({ prompt: parsed.data.prompt, count: parsed.data.count, candidates, requestedArtist: requestedArtist?.name });
    if (!mix) return NextResponse.json({ error: { code: "AI_UNAVAILABLE", message: "AI could not create this mix. Check gateway credentials, model access, and prepaid AI credits." } }, { status: 503 });
    const trackIds = diversifyPlaylistSelection(mix.trackIds, candidates, parsed.data.count, requestedArtist?.name);
    if (trackIds.length < 4) return NextResponse.json({ error: { code: "PLAYLIST_NOT_DIVERSE", message: "Search returned too few distinct artists for a balanced playlist. Try again with another prompt." } }, { status: 409 });

    const [playlist] = await sql`
      WITH created AS (
        INSERT INTO playlists (user_id, name, kind, is_auto)
        VALUES (${userId}::uuid, ${mix.name}, 'mood_mix', false)
        RETURNING id, name, kind
      ), selected AS (
        SELECT t.id AS track_id, requested.ordinality
        FROM unnest(${trackIds}::uuid[]) WITH ORDINALITY AS requested(track_id, ordinality)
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
    const curationMessage = discovered.length < parsed.data.count
      ? `Music search found ${discovered.length} playable tracks, so this mix is shorter than the ${parsed.data.count} you requested.`
      : mix.curation === "search-fallback"
        ? "AI was unavailable, so Pulse used fresh music searches and balanced the tracks across artists."
        : null;
    return NextResponse.json({ playlist, description: mix.description, curation: mix.curation, curationMessage }, { status: 201 });
  } catch (error) {
    console.error("AI playlist creation failed:", error instanceof Error ? error.message : "database error");
    return NextResponse.json({ error: { code: "PLAYLIST_CREATE_FAILED", message: "This AI playlist could not be created." } }, { status: 503 });
  }
}
