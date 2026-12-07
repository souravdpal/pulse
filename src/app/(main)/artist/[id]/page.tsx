import { Suspense } from "react";
import { connection } from "next/server";
import { db } from "@/lib/db";
import { getYouTubeArtistProfile, normalizeSearch, searchYouTubeMusic, type ExternalArtistProfile } from "@/lib/youtube";
import { highQualityArtwork } from "@/lib/music";
import { ArtistProfileExperience } from "@/components/artist-profile-experience";

export default function ArtistPage({ params }: PageProps<"/artist/[id]">) {
  return <Suspense fallback={<div className="subpage"><p className="search-message" role="status">Loading artist…</p></div>}><ArtistContent params={params} /></Suspense>;
}

async function ArtistContent({ params }: { params: Promise<{ id: string }> }) {
  const { id: routeId } = await params;
  await connection();
  const sql = process.env.DATABASE_URL ? db() : null;
  let artistName = routeId.replace(/-/g, " ").replace(/\b\p{L}/gu, (letter) => letter.toUpperCase());
  let artistId = /^UC[A-Za-z0-9_-]{20,128}$/.test(routeId) ? routeId : "";
  let cachedArtistId = "";
  let cachedArtistDbId = "";

  if (sql) {
    const [artist] = await sql`
      SELECT id::text AS id,name,yt_channel_id FROM artists
      WHERE yt_channel_id=${routeId} OR trim(both '-' from regexp_replace(lower(unaccent(name)), '[^a-z0-9]+', '-', 'g'))=${routeId}
      LIMIT 1
    `;
    if (artist) {
      artistName = String(artist.name);
      cachedArtistId = typeof artist.yt_channel_id === "string" ? artist.yt_channel_id : "";
      cachedArtistDbId = String(artist.id);
      if (cachedArtistId) artistId = cachedArtistId;
    }
  }

  let profile: ExternalArtistProfile | null = null;
  if (artistId) {
    try { profile = await getYouTubeArtistProfile(artistId); } catch { /* Fall back to fresh song search below. */ }
  }
  if (!profile) {
    try {
      const searched = await searchYouTubeMusic(`${artistName} songs`, 40);
      const exactArtistTracks = searched.filter((track) => normalizeSearch(track.artist) === normalizeSearch(artistName));
      const foundArtistId = exactArtistTracks.find((track) => track.channelId)?.channelId;
      if (foundArtistId) {
        try { profile = await getYouTubeArtistProfile(foundArtistId); } catch { /* Search results still form a usable artist page. */ }
      }
      if (!profile) {
        profile = {
          artist: { id: foundArtistId || artistId || routeId, name: artistName, thumbnail: exactArtistTracks[0]?.image ?? "", description: "", monthlyListeners: "" },
          tracks: exactArtistTracks.map((track) => ({ id: track.id, ytId: track.ytId, title: track.title, artist: track.artist, durationSec: track.durationSec, cover: track.image, score: track.score, reason: track.reason })),
          relatedArtists: [],
        };
      }
    } catch { /* Keep a useful cached catalog fallback if live search is unavailable. */ }
  }

  if ((!profile || !profile.tracks.length) && sql) {
    const cached = await sql`
      SELECT t.id::text AS id,t.yt_video_id AS "ytId",t.title,COALESCE(a.name,${artistName}) AS artist,
        t.duration_sec AS "durationSec",COALESCE(t.thumbnail_url,'https://i.ytimg.com/vi/' || t.yt_video_id || '/hqdefault.jpg') AS cover
      FROM tracks t LEFT JOIN artists a ON a.id=t.artist_id
      WHERE t.artist_id=${cachedArtistDbId || "00000000-0000-0000-0000-000000000000"}::uuid AND t.is_playable=true
      ORDER BY COALESCE(t.view_count,0) DESC LIMIT 100
    `;
    if (cached.length) {
      profile = {
        artist: { id: artistId || routeId, name: artistName, thumbnail: String(cached[0].cover), description: "", monthlyListeners: "" },
        tracks: cached.map((track) => ({ id: String(track.id), ytId: String(track.ytId), title: String(track.title), artist: String(track.artist), durationSec: Number(track.durationSec) || 0, cover: highQualityArtwork(track.cover, track.ytId), score: 0, reason: "From your saved catalog" })),
        relatedArtists: [],
      };
    }
  }

  const result = profile ?? { artist: { id: artistId || routeId, name: artistName, thumbnail: "", description: "", monthlyListeners: "" }, tracks: [], relatedArtists: [] };
  return <ArtistProfileExperience profile={result} />;
}
