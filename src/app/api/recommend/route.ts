import { NextResponse } from "next/server";
import { connection } from "next/server";
import { db } from "@/lib/db";
import { getAnonymousUser } from "@/lib/anonymous-user";
import { searchYouTubeMusic } from "@/lib/youtube";
import { highQualityArtwork } from "@/lib/music";
import { nameMix, rerankForTaste } from "@/lib/gemini";

type TrackRow = { id: string; yt_video_id: string; title: string; artist: string; duration_sec: number | null; thumbnail_url: string | null; genre: string | null; score: number };
type ArtistSuggestion = { id: string; name: string; channelId?: string; image?: string; reason: string };

function artistKey(value: string) { return value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim(); }
function diverse(rows: TrackRow[], limit: number, cap = 2) {
  const counts = new Map<string, number>();
  const selected: TrackRow[] = [];
  for (const row of rows) {
    const key = artistKey(row.artist) || row.yt_video_id;
    const count = counts.get(key) ?? 0;
    if (count >= cap) continue;
    counts.set(key, count + 1);
    selected.push(row);
    if (selected.length >= limit) break;
  }
  return selected;
}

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
      const seedTitle = params.get("title")?.trim() ?? "";
      const seedArtist = params.get("artist")?.trim() ?? "";
      const [seed] = await sql`SELECT title, genre, COALESCE(a.name, '') AS artist, duration_sec FROM tracks t LEFT JOIN artists a ON a.id=t.artist_id WHERE t.yt_video_id=${radioSeed} LIMIT 1`;
      const [settings] = await sql`SELECT allow_long_mixes, show_explicit FROM user_settings WHERE user_id=${userId}::uuid`;
      const showExplicit = settings?.show_explicit === true;
      const allowLongMixes = settings?.allow_long_mixes === true;
      const seedIsLong = Number(seed?.duration_sec) >= 600;
      const artists = await sql`SELECT a.name FROM user_artist_affinity aff JOIN artists a ON a.id=aff.artist_id WHERE aff.user_id=${userId}::uuid AND aff.score>0 ORDER BY aff.score DESC,aff.last_played DESC NULLS LAST LIMIT 8`;
      const genres = await sql`SELECT genre FROM user_genre_affinity WHERE user_id=${userId}::uuid AND score>0 ORDER BY score DESC LIMIT 8`;
      const primaryArtist = String(seed?.artist || seedArtist || "").trim();
      const primaryTitle = String(seed?.title || seedTitle || "").trim();
      const seedQueries = [...new Set([primaryArtist, ...artists.map((row) => String(row.name)), seed?.genre, ...genres.map((row) => String(row.genre)), primaryTitle].filter(Boolean))];
      if (seedQueries.length === 0) seedQueries.push("new music hits");

      const cursor = Math.max(0, Math.min(40, Number(params.get("cursor")) || 0));
      const [playedRows, dismissedRows] = await Promise.all([
        sql`SELECT t.yt_video_id FROM user_track_stats stats JOIN tracks t ON t.id=stats.track_id WHERE stats.user_id=${userId}::uuid AND stats.last_played>now()-interval '7 days'`,
        sql`SELECT t.yt_video_id FROM user_track_preferences pref JOIN tracks t ON t.id=pref.track_id WHERE pref.user_id=${userId}::uuid AND (pref.dismissed OR pref.less_like OR pref.rating<=2)`,
      ]);
      const hardExcluded = new Set([
        radioSeed,
        ...(params.get("exclude") ?? "").split(",").filter((value) => /^[A-Za-z0-9_-]{11}$/.test(value)).slice(0, 100),
        ...dismissedRows.map((row) => String(row.yt_video_id)),
      ]);
      const softExcluded = new Set([...hardExcluded, ...playedRows.map((row) => String(row.yt_video_id))]);
      const excludedArtists = new Set((params.get("excludeArtists") ?? "").split("|").map(artistKey).filter(Boolean));

      const filterCandidates = (
        candidates: Array<{ id: string; ytId: string; title: string; artist: string; durationSec: number; image: string; genre: string | null; score: number }>,
        excludedSet: Set<string>,
        respectExcludedArtists: boolean,
      ) => {
        const counts = new Map<string, number>();
        return candidates.filter((track) => {
          const validDuration = (track.durationSec >= 45 && track.durationSec < 600) || ((seedIsLong || allowLongMixes) && track.durationSec >= 600);
          if (excludedSet.has(track.ytId) || !validDuration) return false;
          const key = artistKey(track.artist);
          if (respectExcludedArtists && excludedArtists.has(key)) return false;
          const count = counts.get(key) ?? 0;
          if (count >= 2) return false;
          counts.set(key, count + 1);
          return true;
        });
      };

      let querySeed = seedQueries[cursor % seedQueries.length];
      let discovery: Awaited<ReturnType<typeof searchYouTubeMusic>> = [];
      const maxAttempts = Math.min(3, seedQueries.length);
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        const candidateSeed = seedQueries[(cursor + attempt) % seedQueries.length];
        const query = `${candidateSeed} songs`;
        try {
          const batch = await searchYouTubeMusic(query, 40, { showExplicit });
          if (seedIsLong || allowLongMixes) {
            const mixes = await searchYouTubeMusic(query, 20, { type: "mixes", showExplicit });
            batch.push(...mixes);
          }
          if (filterCandidates(batch, softExcluded, true).length > 0 || attempt === maxAttempts - 1) {
            querySeed = candidateSeed;
            discovery = batch;
            if (filterCandidates(batch, softExcluded, true).length > 0) break;
          } else if (discovery.length === 0) {
            discovery = batch;
            querySeed = candidateSeed;
          }
        } catch (searchError) {
          console.error("Radio search failed:", searchError instanceof Error ? searchError.message : "search error");
        }
      }

      let filtered = filterCandidates(discovery, softExcluded, true);
      if (filtered.length === 0) filtered = filterCandidates(discovery, hardExcluded, false);

      let tracks = filtered.slice(0, 16).map((track) => ({
        id: track.id,
        ytId: track.ytId,
        title: track.title,
        artist: track.artist,
        durationSec: track.durationSec,
        cover: track.image,
        genre: track.genre,
        reason: cursor ? `Because you listen to ${querySeed}` : `Radio based on ${primaryArtist || primaryTitle || querySeed}`,
        score: track.score,
      }));

      if (tracks.length === 0) {
        const dbFallback = await sql`
          SELECT t.id::text AS id, t.yt_video_id, t.title, COALESCE(a.name, 'Unknown artist') AS artist,
            t.duration_sec, t.thumbnail_url, t.genre,
            (20 + LEAST(40, ln(COALESCE(t.view_count, 0)::double precision + 1) * 5))::real AS score
          FROM tracks t
          LEFT JOIN artists a ON a.id = t.artist_id
          WHERE t.is_playable = true
            AND t.yt_video_id <> ${radioSeed}
            AND t.duration_sec BETWEEN 45 AND 599
            AND (${showExplicit} OR t.is_explicit = false)
          ORDER BY random()
          LIMIT 16
        `;
        const rows = (dbFallback as unknown as TrackRow[]).filter((row) => !hardExcluded.has(row.yt_video_id));
        tracks = diverse(rows, 16, 2).map((row) => format(row, "From your listening catalog"));
      }

      return NextResponse.json({ tracks, cursor, nextCursor: cursor + 1, hasMore: tracks.length > 0 }, { headers: { "Cache-Control": "private, no-store" } });
    }
    const isHome = params.get("mode") === "home";
    const forceFresh = params.has("fresh");
    if (isHome && !forceFresh) {
      const [cached] = await sql`SELECT payload FROM recommendation_cache WHERE user_id=${userId}::uuid AND mode='home-personal-v5' AND expires_at>now() LIMIT 1`;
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
        return NextResponse.json({ ...payload, shelves }, { headers: { "Cache-Control": "private, no-store" } });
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
        LEFT JOIN user_track_preferences pref ON pref.user_id=aff.user_id AND pref.track_id=t.id
        WHERE aff.user_id = ${userId}::uuid AND aff.score > 0 AND COALESCE(stats.skips, 0) < 2
          AND COALESCE(pref.dismissed,false)=false AND COALESCE(pref.less_like,false)=false AND COALESCE(pref.rating,3)>2
          AND t.duration_sec BETWEEN 45 AND 599 AND t.title !~* '(mix|playlist|live|compilation|full album|radio)'
          AND (${showExplicit} OR t.is_explicit = false)
          AND (stats.last_played IS NULL OR stats.last_played < now() - interval '7 days')
        ORDER BY aff.score * exp(-LEAST(10,GREATEST(0,EXTRACT(EPOCH FROM (now()-COALESCE(aff.last_played,now())))/86400.0/120.0))) DESC, random() LIMIT 16
      `,
      sql`
        SELECT t.id::text AS id, t.yt_video_id, t.title, COALESCE(a.name, 'Unknown artist') AS artist,
          t.duration_sec, t.thumbnail_url, t.genre, COALESCE(aff.score, 0)::real AS score
        FROM user_genre_affinity aff
        JOIN tracks t ON lower(t.genre) = lower(aff.genre) AND t.is_playable = true
        LEFT JOIN artists a ON a.id = t.artist_id
        LEFT JOIN (
          SELECT track.genre, max(event.created_at) AS last_activity
          FROM events event JOIN tracks track ON track.id=event.track_id
          WHERE event.user_id=${userId}::uuid AND event.type IN ('play_start','play_complete','like','search_click')
          GROUP BY track.genre
        ) activity ON lower(activity.genre)=lower(aff.genre)
        LEFT JOIN user_track_stats stats ON stats.user_id = aff.user_id AND stats.track_id = t.id
        LEFT JOIN user_track_preferences pref ON pref.user_id=aff.user_id AND pref.track_id=t.id
        WHERE aff.user_id = ${userId}::uuid AND aff.score > 0 AND COALESCE(stats.skips, 0) < 2
          AND COALESCE(pref.dismissed,false)=false AND COALESCE(pref.less_like,false)=false AND COALESCE(pref.rating,3)>2
          AND t.duration_sec BETWEEN 45 AND 599 AND t.title !~* '(mix|playlist|live|compilation|full album|radio)'
          AND (${showExplicit} OR t.is_explicit = false)
          AND (stats.last_played IS NULL OR stats.last_played < now() - interval '7 days')
        ORDER BY aff.score * exp(-LEAST(10,GREATEST(0,EXTRACT(EPOCH FROM (now()-COALESCE(activity.last_activity,now())))/86400.0/120.0))) DESC, random() LIMIT 16
      `,
      sql`
        SELECT t.id::text AS id, t.yt_video_id, t.title, COALESCE(a.name, 'Unknown artist') AS artist,
          t.duration_sec, t.thumbnail_url, t.genre,
          (20 + LEAST(40, ln(COALESCE(t.view_count,0)::double precision + 1) * 5))::real AS score
        FROM tracks t LEFT JOIN artists a ON a.id = t.artist_id
        LEFT JOIN user_track_stats stats ON stats.user_id=${userId}::uuid AND stats.track_id=t.id
        LEFT JOIN user_track_preferences pref ON pref.user_id=${userId}::uuid AND pref.track_id=t.id
        WHERE t.is_playable = true AND t.duration_sec BETWEEN 45 AND 599 AND t.title !~* '(mix|playlist|live|compilation|full album|radio)'
          AND COALESCE(pref.dismissed,false)=false AND COALESCE(pref.less_like,false)=false AND COALESCE(pref.rating,3)>2
          AND (stats.last_played IS NULL OR stats.last_played<now()-interval '7 days')
          AND (${showExplicit} OR t.is_explicit = false)
        ORDER BY random() LIMIT 48
      `,
      sql`
        SELECT t.id::text AS id,t.yt_video_id,t.title,COALESCE(a.name,'Unknown artist') AS artist,
          t.duration_sec,t.thumbnail_url,t.genre,(20+pref.rating*10)::real AS score
        FROM user_track_preferences pref JOIN tracks t ON t.id=pref.track_id
        LEFT JOIN artists a ON a.id=t.artist_id
        LEFT JOIN user_track_stats stats ON stats.user_id=pref.user_id AND stats.track_id=t.id
        WHERE pref.user_id=${userId}::uuid AND pref.rating>=4 AND pref.dismissed=false AND pref.less_like=false
          AND t.is_playable=true AND t.duration_sec BETWEEN 45 AND 599 AND (${showExplicit} OR t.is_explicit=false)
          AND (stats.last_played IS NULL OR stats.last_played<now()-interval '7 days')
        ORDER BY pref.rating DESC,pref.updated_at DESC LIMIT 16
      `,
      sql`
        SELECT t.title,COALESCE(a.name,'') AS artist
        FROM user_track_stats stats JOIN tracks t ON t.id=stats.track_id
        LEFT JOIN artists a ON a.id=t.artist_id
        WHERE stats.user_id=${userId}::uuid AND stats.score>0 AND stats.skips<2
        ORDER BY stats.score DESC,stats.last_played DESC NULLS LAST LIMIT 10
      `,
      sql`
        WITH tag_scores AS (
          SELECT t.id AS track_id,sum(aff.score)::real AS score
          FROM tracks t CROSS JOIN LATERAL unnest(t.tags) AS track_tags(track_tag)
          JOIN user_tag_affinity aff ON aff.user_id=${userId}::uuid AND lower(aff.tag)=lower(track_tags.track_tag)
          GROUP BY t.id HAVING sum(aff.score)>0
        )
        SELECT t.id::text AS id,t.yt_video_id,t.title,COALESCE(a.name,'Unknown artist') AS artist,
          t.duration_sec,t.thumbnail_url,t.genre,tag_scores.score
        FROM tag_scores JOIN tracks t ON t.id=tag_scores.track_id LEFT JOIN artists a ON a.id=t.artist_id
        LEFT JOIN user_track_stats stats ON stats.user_id=${userId}::uuid AND stats.track_id=t.id
        LEFT JOIN user_track_preferences pref ON pref.user_id=${userId}::uuid AND pref.track_id=t.id
        WHERE t.is_playable=true AND t.duration_sec BETWEEN 45 AND 599 AND (${showExplicit} OR t.is_explicit=false)
          AND COALESCE(pref.dismissed,false)=false AND COALESCE(pref.less_like,false)=false AND COALESCE(pref.rating,3)>2
          AND (stats.last_played IS NULL OR stats.last_played<now()-interval '7 days')
        ORDER BY tag_scores.score DESC,random() LIMIT 20
      `,
      sql`SELECT a.id::text AS id,a.name,a.yt_channel_id,COALESCE(a.image_url,first_track.thumbnail_url) AS image,COALESCE(aff.score,0)::real AS score
        FROM artists a LEFT JOIN user_artist_affinity aff ON aff.user_id=${userId}::uuid AND aff.artist_id=a.id
        LEFT JOIN LATERAL (SELECT thumbnail_url FROM tracks WHERE artist_id=a.id AND is_playable=true ORDER BY view_count DESC NULLS LAST LIMIT 1) first_track ON true
        WHERE (aff.score>0 OR aff.score IS NULL) AND a.name<>'Unknown artist' AND COALESCE(a.image_url,first_track.thumbnail_url) IS NOT NULL
        ORDER BY COALESCE(aff.score,0) DESC,random() LIMIT 20`,
    ]);
    const artistRows = resultSets[0] as unknown as TrackRow[];
    const genreRows = resultSets[1] as unknown as TrackRow[];
    let popularRows = resultSets[2] as unknown as TrackRow[];
    const ratedRows = resultSets[3] as unknown as TrackRow[];
    const tasteRows = resultSets[4] as unknown as Array<{ title: string; artist: string }>;
    const tagRows = resultSets[5] as unknown as TrackRow[];
    const artistSuggestionRows = resultSets[6] as unknown as Array<{ id: string; name: string; yt_channel_id: string | null; image: string | null; score: number }>;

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
    const personalRows = diverse(dedupe([...ratedRows, ...artistRows, ...genreRows, ...tagRows]), 48, 2);
    // Popularity is only a cold-start source. Once this profile has taste
    // signals, its mixes are drawn exclusively from its own affinity rows.
    const mixCandidates = personalRows.length ? personalRows : dedupe(popularRows);
    const taste = {
      artists: [...new Set(artistRows.map((row) => row.artist).filter((artist) => artist && artist !== "Various artists"))].slice(0, 8),
      genres: [...new Set(personalRows.map((row) => row.genre).filter((genre): genre is string => Boolean(genre)))].slice(0, 8),
      liked: tasteRows.slice(0, 8).map((row) => `${row.title} — ${row.artist}`),
    };
    const reranked = await rerankForTaste(taste, mixCandidates);
    const rankedMix = diverse(reranked, 12, 2);
    const mixName = await nameMix({ ...taste, tracks: rankedMix.slice(0, 10).map((row) => ({ title: row.title, artist: row.artist })) });
    const fallbackName = taste.artists.length || taste.genres.length ? "Your listening mix" : "A first mix to explore";
    const mixItems = rankedMix.map((row) => format(row, "Picked from your artists, genres, ratings, and listening history"));
    const seenRecommendations = new Set(mixItems.map((item) => item.ytId));
    const freshItems = (rows: TrackRow[], reason: string) => diverse(dedupe(rows)
      .filter((row) => !seenRecommendations.has(row.yt_video_id))
      , 12, 2)
      .map((row) => {
        seenRecommendations.add(row.yt_video_id);
        return format(row, reason);
      });
    const artistItems = freshItems(diverse([...ratedRows, ...artistRows], 24, 2), "Based on artists you return to");
    const genreItems = freshItems([...genreRows, ...tagRows], "Based on styles and tags in your listening");
    const discoveryItems = personalRows.length ? [] : freshItems(popularRows, "A fresh starting point while your listening builds");
    const shelves = [
      ...(mixItems.length ? [{ id: "your-mix", title: mixName?.name ?? fallbackName, description: mixName?.description ?? "A small, evolving mix shaped by songs you return to and artists you explore.", items: mixItems }] : []),
      { id: "artists", title: "More from artists you play", items: artistItems },
      { id: "genres", title: "More in your sound", items: genreItems },
      { id: "discover", title: "A place to start", items: discoveryItems },
    ].filter((shelf) => shelf.items.length > 0);
    const suggestions: ArtistSuggestion[] = artistSuggestionRows.slice(0, 12).map((artist) => ({ id: artist.id, name: artist.name, channelId: artist.yt_channel_id ?? undefined, image: artist.image ?? undefined, reason: "From your listening" }));
    const payload = { shelves, artists: suggestions };
    if (isHome) await sql`INSERT INTO recommendation_cache (user_id,mode,payload,expires_at)
      VALUES (${userId}::uuid,'home-personal-v5',${JSON.stringify(payload)}::jsonb,now()+interval '2 minutes')
      ON CONFLICT (user_id,mode) DO UPDATE SET payload=EXCLUDED.payload,expires_at=EXCLUDED.expires_at`;
    return NextResponse.json(payload, { headers: { "Cache-Control": "private, no-store" } });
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