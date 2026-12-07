import { NextResponse } from "next/server";
import { connection } from "next/server";
import { db } from "@/lib/db";
import { getAnonymousUser } from "@/lib/anonymous-user";
import { buildMoods } from "@/lib/moods";

export async function GET(request: Request) {
  await connection();
  if (!process.env.DATABASE_URL) return NextResponse.json({ moods: [], persistence: "local" }, { headers: { "Cache-Control": "private, no-store" } });
  try {
    const { id: userId } = await getAnonymousUser();
    const params = new URL(request.url).searchParams;
    const requestedHour = Number(params.get("hour"));
    const requestedDay = Number(params.get("dow"));
    const hour = Number.isInteger(requestedHour) ? Math.max(0, Math.min(23, requestedHour)) : new Date().getHours();
    const day = Number.isInteger(requestedDay) ? Math.max(0, Math.min(6, requestedDay)) : new Date().getDay();
    const sql = db();
    const [terms, artists, catalog] = await Promise.all([
      sql`SELECT lower(term) AS term,sum(score)::real AS score FROM (
        SELECT tag AS term,score FROM user_tag_affinity WHERE user_id=${userId}::uuid AND score>0
        UNION ALL SELECT genre AS term,score FROM user_genre_affinity WHERE user_id=${userId}::uuid AND score>0
        UNION ALL SELECT genre AS term,score FROM user_time_profile WHERE user_id=${userId}::uuid AND dow=${day} AND hour BETWEEN ${Math.max(0, hour-2)} AND ${Math.min(23, hour+2)} AND score>0
      ) taste GROUP BY lower(term) ORDER BY score DESC LIMIT 12`,
      sql`SELECT a.name FROM user_artist_affinity aff JOIN artists a ON a.id=aff.artist_id WHERE aff.user_id=${userId}::uuid AND aff.score>0 ORDER BY aff.score DESC,aff.last_played DESC NULLS LAST LIMIT 4`,
      sql`SELECT lower(genre) AS term,count(*)::real AS score FROM tracks WHERE genre IS NOT NULL AND genre<>'' GROUP BY lower(genre) ORDER BY count(*) DESC LIMIT 12`,
    ]);
    const termsToUse = terms.length ? terms.map((row) => String(row.term)) : catalog.map((row) => String(row.term));
    const moods = buildMoods(termsToUse, artists.map((row) => String(row.name)), hour);
    return NextResponse.json({ moods }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Personalized moods could not load:", error instanceof Error ? error.message : "database error");
    return NextResponse.json({ moods: [] }, { headers: { "Cache-Control": "private, no-store" } });
  }
}
