import { notFound } from "next/navigation";
import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { db } from "@/lib/db";

export default function ArtistPage({ params }: PageProps<"/artist/[id]">) {
  return <Suspense fallback={<div className="subpage"><p className="search-message" role="status">Loading artist…</p></div>}><ArtistContent params={params} /></Suspense>;
}

async function ArtistContent({ params }: { params: Promise<{ id: string }> }) {
  const { id: slug } = await params;
  await connection();
  if (!process.env.DATABASE_URL) notFound();
  const sql = db();
  const [artist] = await sql`
    SELECT id::text AS id, name FROM artists
    WHERE trim(both '-' from regexp_replace(lower(unaccent(name)), '[^a-z0-9]+', '-', 'g')) = ${slug}
    LIMIT 1
  `;
  if (!artist) notFound();
  const tracks = await sql`
    SELECT yt_video_id, title FROM tracks WHERE artist_id = ${artist.id}::uuid AND is_playable = true
    ORDER BY COALESCE(view_count,0) DESC LIMIT 20
  `;
  return <div className="subpage"><div className="eyebrow muted">ARTIST</div><h1>{String(artist.name)}</h1><p className="subpage-intro">Tracks and recommendations for this artist are based on the catalog you’ve searched and played.</p><Link className="feature-cta" href={`/search?q=${encodeURIComponent(String(artist.name))}`}>Search {String(artist.name)} <span>⌕</span></Link><div className="track-list library-section">{tracks.map((track,index) => <Link className="track-row" href={`/search?q=${encodeURIComponent(`${String(artist.name)} ${String(track.title)}`)}`} key={String(track.yt_video_id)}><span className="track-index">{String(index+1).padStart(2,"0")}</span><span className="track-info"><strong>{String(track.title)}</strong><span>{String(artist.name)}</span></span><span>Search to play ↗</span></Link>)}</div>{tracks.length===0 && <p className="search-message">No playable tracks for this artist have been cached yet. Search the artist to find songs.</p>}</div>;
}
