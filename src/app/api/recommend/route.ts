import { NextResponse } from "next/server";
import { connection } from "next/server";
import { db } from "@/lib/db";
import { getAnonymousUser } from "@/lib/anonymous-user";
import { searchYouTubeMusic } from "@/lib/youtube";
import { highQualityArtwork } from "@/lib/music";
import { nameMix, rerankForTaste } from "@/lib/gemini";

type TrackRow = { id: string; yt_video_id: string; title: string; artist: string; duration_sec: number | null; thumbnail_url: string | null; genre: string | null; score: number };
function format(row: TrackRow, reason: string) {
  return { id: row.id, ytId: row.yt_video_id, title: row.title, artist: row.artist, durationSec: row.duration_sec ?? 0, cover: highQualityArtwork(row.thumbnail_url, row.yt_video_id), genre: row.genre, score: Math.round(Math.max(0, Math.min(100, row.score))), reason };
}

export async function GET(request: Request) {
  await connection();
  if (!process.env.DATABASE_URL) return NextResponse.json({ shelves: [], persistence: "local" });
  try {
    const { id: userId } = await getAnonymousUser();
    const sql = db();
    const params = new URL(request.url).searchParams;
    const radioSeed = params.get("seed");
    if (radioSeed) {
      const [seed] = await sql`SELECT title, genre, COALESCE(a.name, '') AS artist, duration_sec FROM tracks t LEFT JOIN artists a ON a.id=t.artist_id WHERE t.yt_video_id=${radioSeed} LIMIT 1`;
      const [settings] = await sql`SELECT allow_long_mixes, show_explicit FROM user_settings WHERE user_id=${userId}::uuid`;
      if (!seed) return NextResponse.json({ tracks: [] });
      const seedIsLong = Number(seed.duration_sec) >= 600;
      const artists = await sql`SELECT a.name FROM user_artist_affinity aff JOIN artists a ON a.id=aff.artist_id WHERE aff.user_id=${userId}::uuid AND aff.score>0 ORDER BY aff.score DESC,aff.last_played DESC NULLS LAST LIMIT 8`;
      const genres = await sql`SELECT genre FROM user_genre_affinity WHERE user_id=${userId}::uuid AND score>0 ORDER BY score DESC LIMIT 8`;
      const seedQueries = [...new Set([seed.artist, ...artists.map((row) => String(row.name)), seed.genre, ...genres.map((row) => String(row.genre))].filter(Boolean))];
      const cursor = Math.max(0, Math.min(40, Number(params.get("cursor")) || 0));
      const querySeed = seedQueries[cursor % Math.max(seedQueries.length, 1)] || seed.artist || seed.title;
      const query = `${querySeed} songs`;
      const discovery = await searchYouTubeMusic(query, 40, { showExplicit: settings?.show_explicit === true });
      if (seedIsLong || settings?.allow_long_mixes === true) {
        const mixes = await searchYouTubeMusic(query, 20, { type: "mixes", showExplicit: settings?.show_explicit === true });
        discovery.push(...mixes);
      }
      const excluded = new Set([radioSeed, ...(params.get("exclude") ?? "").split(",").filter((value) => /^[A-Za-z0-9_-]{11}$/.test(value)).slice(0, 100)]);
      const tracks = discovery.filter((track) => !excluded.has(track.ytId) && ((track.durationSec >= 45 && track.durationSec < 600) || ((seedIsLong || settings?.allow_long_mixes === true) && track.durationSec >= 600))).slice(0, 16).map((track) => ({ id: track.id, ytId: track.ytId, title: track.title, artist: track.artist, durationSec: track.durationSec, cover: track.image, genre: track.genre, reason: cursor ? `Because you listen to ${querySeed}` : `Radio based on ${seed.artist || seed.title}`, score: track.score }));
      return NextResponse.json({ tracks, cursor, nextCursor: cursor + 1, hasMore: tracks.length > 0 }, { headers: { "Cache-Control": "private, no-store" } });
    }
    const isHome = params.get("mode") === "home";
    if (isHome) {
      const [cached] = await sql`SELECT payload FROM recommendation_cache WHERE user_id=${userId}::uuid AND mode='home' AND expires_at>now() LIMIT 1`;
      if (cached?.payload) {
        const payload = cached.payload as { shelves?: Array<{ items?: Array<{ ytId: string }> }> };
        const seen = new Set<string>();
        const shelves = (payload.shelves ?? []).map((shelf) => ({
          ...shelf,
          items: (shelf.items ?? []).filter((item) => {
            if (seen.has(item.ytId)) return false;
            seen.add(item.ytId);
            return true;
          }),
        })).filter((shelf) => shelf.items.length > 0);
        return NextResponse.json({ ...payload, shelves }, { headers: { "Cache-Control": "private, max-age=60" } });
      }
    }
    const [preferences] = await sql`SELECT allow_long_mixes, show_explicit FROM user_settings WHERE user_id=${userId}::uuid`;
    const showExplicit = preferences?.show_explicit === true;
    const resultSets = await Promise.all([
      sql`
        SELECT t.id::text AS id, t.yt_video_id, t.title, COALESCE(a.name, 'Unknown artist') AS artist,
          t.duration_sec, t.thumbnail_url, t.genre, COALESCE(aff.score, 0)::real AS score
        FROM user_artist_affinity aff
        JOIN tracks t ON t.artist_id = aff.artist_id AND t.is_playable = true
        LEFT JOIN artists a ON a.id = t.artist_id
        LEFT JOIN user_track_stats stats ON stats.user_id = aff.user_id AND stats.track_id = t.id
        WHERE aff.user_id = ${userId}::uuid AND aff.score > 0 AND COALESCE(stats.skips, 0) < 2
          AND t.duration_sec BETWEEN 45 AND 599 AND t.title !~* '(mix|playlist|live|compilation|full album|radio)'
          AND (${showExplicit} OR t.is_explicit = false)
          AND (stats.last_played IS NULL OR stats.last_played < now() - interval '7 days')
        ORDER BY aff.score DESC, COALESCE(t.view_count,0) DESC LIMIT 16
      `,
      sql`
        SELECT t.id::text AS id, t.yt_video_id, t.title, COALESCE(a.name, 'Unknown artist') AS artist,
          t.duration_sec, t.thumbnail_url, t.genre, COALESCE(aff.score, 0)::real AS score
        FROM user_genre_affinity aff
        JOIN tracks t ON lower(t.genre) = lower(aff.genre) AND t.is_playable = true
        LEFT JOIN artists a ON a.id = t.artist_id
        LEFT JOIN user_track_stats stats ON stats.user_id = aff.user_id AND stats.track_id = t.id
        WHERE aff.user_id = ${userId}::uuid AND aff.score > 0 AND COALESCE(stats.skips, 0) < 2
          AND t.duration_sec BETWEEN 45 AND 599 AND t.title !~* '(mix|playlist|live|compilation|full album|radio)'
          AND (${showExplicit} OR t.is_explicit = false)
          AND (stats.last_played IS NULL OR stats.last_played < now() - interval '7 days')
        ORDER BY aff.score DESC, COALESCE(t.view_count,0) DESC LIMIT 16
      `,
      sql`
        SELECT t.id::text AS id, t.yt_video_id, t.title, COALESCE(a.name, 'Unknown artist') AS artist,
          t.duration_sec, t.thumbnail_url, t.genre,
          (20 + LEAST(40, ln(COALESCE(t.view_count,0)::double precision + 1) * 5))::real AS score
        FROM tracks t LEFT JOIN artists a ON a.id = t.artist_id
        WHERE t.is_playable = true AND t.duration_sec BETWEEN 45 AND 599 AND t.title !~* '(mix|playlist|live|compilation|full album|radio)'
          AND (${showExplicit} OR t.is_explicit = false)
        ORDER BY COALESCE(t.view_count, 0) DESC, t.created_at DESC LIMIT 16
      `,
      sql`
        WITH mine AS (
          SELECT track_id, GREATEST(score,0)::real AS taste_weight
          FROM user_track_stats
          WHERE user_id=${userId}::uuid AND score>0 AND (plays>0 OR score>=4)
          ORDER BY score DESC LIMIT 10
        ), similar_listeners AS (
          SELECT other.user_id,
            SUM(LEAST(mine.taste_weight,other.score))::real AS similarity,
            COUNT(DISTINCT mine.track_id)::integer AS shared_tracks
          FROM mine JOIN user_track_stats other ON other.track_id=mine.track_id
          WHERE other.user_id<>${userId}::uuid AND other.score>0
          GROUP BY other.user_id
          HAVING COUNT(DISTINCT mine.track_id)>=2
          ORDER BY similarity DESC LIMIT 120
        ), candidates AS (
          SELECT other.track_id, COUNT(DISTINCT other.user_id)::integer AS listener_count,
            SUM(listeners.similarity * GREATEST(other.score,0))::real AS community_score
          FROM similar_listeners listeners JOIN user_track_stats other ON other.user_id=listeners.user_id
          WHERE other.score>=1 AND other.skips<2
            AND NOT EXISTS (SELECT 1 FROM mine WHERE mine.track_id=other.track_id)
          GROUP BY other.track_id
          HAVING COUNT(DISTINCT other.user_id)>=2
        )
        SELECT t.id::text AS id,t.yt_video_id,t.title,COALESCE(a.name,'Various artists') AS artist,
          t.duration_sec,t.thumbnail_url,t.genre,
          LEAST(100,(candidates.community_score / GREATEST(candidates.listener_count,1) + LEAST(30,candidates.listener_count*3)))::real AS score
        FROM candidates JOIN tracks t ON t.id=candidates.track_id
        LEFT JOIN artists a ON a.id=t.artist_id
        WHERE t.is_playable=true AND t.duration_sec BETWEEN 45 AND 599
          AND (${showExplicit} OR t.is_explicit=false)
          AND t.title !~* '(mix|playlist|live|compilation|full album|radio|podcast|audiobook|interview|episode|meditation)'
        ORDER BY candidates.community_score DESC,candidates.listener_count DESC
        LIMIT 16
      `,
      sql`
        SELECT t.title,COALESCE(a.name,'') AS artist
        FROM user_track_stats stats JOIN tracks t ON t.id=stats.track_id
        LEFT JOIN artists a ON a.id=t.artist_id
        WHERE stats.user_id=${userId}::uuid AND stats.score>0 AND stats.skips<2
        ORDER BY stats.score DESC,stats.last_played DESC NULLS LAST LIMIT 10
      `,
    ]);
    const artistRows = resultSets[0] as unknown as TrackRow[];
    const genreRows = resultSets[1] as unknown as TrackRow[];
    let popularRows = resultSets[2] as unknown as TrackRow[];
    const communityRows = resultSets[3] as unknown as TrackRow[];
    const tasteRows = resultSets[4] as unknown as Array<{ title: string; artist: string }>;

    if (popularRows.length === 0) {
      const discovery = await searchYouTubeMusic("new music hits", 16);
      if (discovery.length) {
        const payload = JSON.stringify(discovery.map((track) => ({ yt_video_id: track.ytId, title: track.title, artist_name: track.artist, channel_id: track.channelId, duration_sec: track.durationSec || null, thumbnail_url: track.image, genre: track.genre, view_count: track.viewCount, tags: ["youtube", "music"] })));
        await sql`
          WITH input AS (
            SELECT * FROM jsonb_to_recordset(${payload}::jsonb) AS x(
              yt_video_id text, title text, artist_name text, channel_id text,
              duration_sec integer, thumbnail_url text, genre text, view_count bigint, tags text[]
            )
          ), artists_upserted AS (
            INSERT INTO artists (name, yt_channel_id)
            SELECT DISTINCT ON (channel_id) artist_name, NULLIF(channel_id, '') FROM input WHERE channel_id <> ''
            ON CONFLICT (yt_channel_id) DO UPDATE SET name = EXCLUDED.name
            RETURNING id, yt_channel_id
          )
          INSERT INTO tracks (yt_video_id, title, artist_id, duration_sec, thumbnail_url, genre, view_count, tags)
          SELECT i.yt_video_id, i.title, COALESCE(a.id, (SELECT id FROM artists WHERE name=i.artist_name ORDER BY created_at LIMIT 1)), i.duration_sec, i.thumbnail_url, i.genre, i.view_count, i.tags
          FROM input i LEFT JOIN artists_upserted a ON a.yt_channel_id = i.channel_id
          ON CONFLICT (yt_video_id) DO UPDATE SET title=EXCLUDED.title, artist_id=EXCLUDED.artist_id,
            duration_sec=EXCLUDED.duration_sec, thumbnail_url=EXCLUDED.thumbnail_url,
            genre=EXCLUDED.genre, view_count=EXCLUDED.view_count, tags=EXCLUDED.tags
        `;
        const refreshed = await sql`
          SELECT t.id::text AS id, t.yt_video_id, t.title, COALESCE(a.name, 'Unknown artist') AS artist,
            t.duration_sec, t.thumbnail_url, t.genre, 40::real AS score
          FROM tracks t LEFT JOIN artists a ON a.id=t.artist_id
          WHERE t.yt_video_id = ANY(${discovery.map((track) => track.ytId)}::text[])
          ORDER BY t.view_count DESC NULLS LAST LIMIT 16
        `;
        popularRows = refreshed as unknown as TrackRow[];
      }
    }

    const dedupe = (rows: TrackRow[]) => [...new Map(rows.map((row) => [row.yt_video_id, row])).values()];
    const mixCandidates = dedupe([...artistRows, ...genreRows, ...communityRows, ...popularRows]);
    const taste = {
      artists: [...new Set(artistRows.map((row) => row.artist).filter((artist) => artist && artist !== "Various artists"))].slice(0, 8),
      genres: [...new Set([...genreRows.map((row) => row.genre), ...popularRows.map((row) => row.genre)].filter((genre): genre is string => Boolean(genre)))].slice(0, 8),
      liked: tasteRows.slice(0, 8).map((row) => `${row.title} — ${row.artist}`),
    };
    const rankedMix = await rerankForTaste(taste, mixCandidates);
    const mixName = await nameMix({ ...taste, tracks: rankedMix.slice(0, 10).map((row) => ({ title: row.title, artist: row.artist })) });
    const fallbackName = taste.artists.length || taste.genres.length ? "Your listening mix" : "A first mix to explore";
    const mixItems = rankedMix.slice(0, 12).map((row) => format(row, communityRows.some((candidate) => candidate.yt_video_id === row.yt_video_id)
      ? "A few listeners with a similar rotation played this too — an exploratory pick"
      : "Picked from your artists, genres, and listening history"));
    const seenRecommendations = new Set(mixItems.map((item) => item.ytId));
    const freshItems = (rows: TrackRow[], reason: string) => dedupe(rows)
      .filter((row) => !seenRecommendations.has(row.yt_video_id))
      .slice(0, 12)
      .map((row) => {
        seenRecommendations.add(row.yt_video_id);
        return format(row, reason);
      });
    const artistItems = freshItems(artistRows, "Based on artists you return to");
    const genreItems = freshItems(genreRows, "Based on styles in your listening");
    const communityItems = freshItems(communityRows, "A light community signal, not a sure thing");
    const discoveryItems = freshItems(popularRows, "Popular discovery, picked for a short song mix");
    const shelves = [
      ...(mixItems.length ? [{ id: "your-mix", title: mixName?.name ?? fallbackName, description: mixName?.description ?? "A small, evolving mix shaped by songs you return to and artists you explore.", items: mixItems }] : []),
      { id: "artists", title: "More from artists you play", items: artistItems },
      { id: "genres", title: "More in your sound", items: genreItems },
      { id: "similar-listeners", title: "Listeners with a similar rotation also played", items: communityItems },
      { id: "discover", title: "New paths from YouTube Music", items: discoveryItems },
    ].filter((shelf) => shelf.items.length > 0);
    const payload = { shelves };
    if (isHome) await sql`INSERT INTO recommendation_cache (user_id,mode,payload,expires_at)
      VALUES (${userId}::uuid,'home',${JSON.stringify(payload)}::jsonb,now()+interval '30 minutes')
      ON CONFLICT (user_id,mode) DO UPDATE SET payload=EXCLUDED.payload,expires_at=EXCLUDED.expires_at`;
    return NextResponse.json(payload, { headers: { "Cache-Control": "private, max-age=60" } });
  } catch (error) {
    console.error("Recommendation load failed:", error instanceof Error ? error.message : "database error");
    try {
      const discovery = await searchYouTubeMusic("new popular songs", 16);
      const items = discovery.map((track) => ({ id: track.id, ytId: track.ytId, title: track.title, artist: track.artist, durationSec: track.durationSec, cover: track.image, genre: track.genre, score: track.score, reason: "Fresh YouTube Music discovery" }));
      return NextResponse.json({ shelves: items.length ? [{ id: "discover", title: "Fresh music to explore", items }] : [], fallback: true }, { headers: { "Cache-Control": "private, no-store" } });
    } catch {
      return NextResponse.json({ shelves: [], fallback: true }, { headers: { "Cache-Control": "private, no-store" } });
    }
  }
}

