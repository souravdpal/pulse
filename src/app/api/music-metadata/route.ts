import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { enrichArtist } from "@/lib/music-metadata";

const schema = z.object({
  name: z.string().trim().min(1).max(120),
  appleArtistId: z.number().int().positive().optional(),
  channelId: z.string().max(128).optional(),
}).strict();

export async function POST(request: Request) {
  let raw: unknown;
  try { raw = await request.json(); } catch { return NextResponse.json({ error: { message: "Send an artist name." } }, { status: 400 }); }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: { message: "Send a valid artist name." } }, { status: 400 });
  if (!process.env.DATABASE_URL) return NextResponse.json({ enriched: false, persistence: "local" });

  try {
    const metadata = await enrichArtist(parsed.data.name, parsed.data.appleArtistId);
    const channelId = parsed.data.channelId ?? "";
    const appleArtistId = metadata.appleArtistId ?? "";
    const musicbrainzId = metadata.musicbrainzId ?? "";
    const sql = db();
    let artists = await sql`
      UPDATE artists SET
        apple_artist_id=COALESCE(NULLIF(${appleArtistId},''),apple_artist_id),
        musicbrainz_id=COALESCE(NULLIF(${musicbrainzId},''),musicbrainz_id),
        tags=ARRAY(SELECT DISTINCT lower(tag_value) FROM unnest(artists.tags || ${metadata.tags}::text[]) AS tag_values(tag_value))
      WHERE (${channelId}<>'' AND yt_channel_id=${channelId}) OR lower(name)=lower(${metadata.name})
      RETURNING id
    `;
    if (!artists.length) {
      artists = await sql`
        INSERT INTO artists (name,yt_channel_id,apple_artist_id,musicbrainz_id,tags)
        VALUES (${metadata.name},NULLIF(${channelId},''),NULLIF(${appleArtistId},''),NULLIF(${musicbrainzId},''),${metadata.tags}::text[])
        ON CONFLICT (yt_channel_id) DO UPDATE SET
          apple_artist_id=COALESCE(EXCLUDED.apple_artist_id,artists.apple_artist_id),
          musicbrainz_id=COALESCE(EXCLUDED.musicbrainz_id,artists.musicbrainz_id),
          tags=ARRAY(SELECT DISTINCT lower(tag_value) FROM unnest(artists.tags || EXCLUDED.tags) AS tag_values(tag_value))
        RETURNING id
      `;
    }
    const artistIds = artists.map((artist) => artist.id);
    if (metadata.tags.length && artistIds.length) {
      await sql`UPDATE tracks SET tags=ARRAY(SELECT DISTINCT lower(tag_value) FROM unnest(tracks.tags || ${metadata.tags}::text[]) AS tag_values(tag_value))
        WHERE artist_id=ANY(${artistIds}::uuid[])`;
    }
    return NextResponse.json({ enriched: Boolean(metadata.musicbrainzId || metadata.appleArtistId || metadata.tags.length) });
  } catch (error) {
    console.warn("Artist metadata enrichment failed:", error instanceof Error ? error.message : "metadata error");
    return NextResponse.json({ error: { message: "Artist metadata is temporarily unavailable." } }, { status: 503 });
  }
}
