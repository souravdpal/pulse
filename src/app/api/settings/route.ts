import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { getAnonymousUser } from "@/lib/anonymous-user";

const settingsSchema = z.object({
  autoplay: z.boolean().optional(),
  allowLongMixes: z.boolean().optional(),
  showExplicit: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).length > 0);

const defaults = { autoplay: false, allowLongMixes: false, showExplicit: false };

export async function GET() {
  if (!process.env.DATABASE_URL) return NextResponse.json({ settings: defaults, persistence: "local" });
  try {
    const { id } = await getAnonymousUser();
    const sql = db();
    const [row] = await sql`SELECT autoplay, allow_long_mixes AS "allowLongMixes", show_explicit AS "showExplicit" FROM user_settings WHERE user_id = ${id}::uuid`;
    return NextResponse.json({ settings: row ?? defaults }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Settings load failed:", error instanceof Error ? error.message : "database error");
    return NextResponse.json({ error: { code: "SETTINGS_UNAVAILABLE", message: "Your listening settings could not be loaded." } }, { status: 503 });
  }
}

export async function PATCH(request: Request) {
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: { code: "INVALID_JSON", message: "Send a settings object." } }, { status: 400 }); }
  const parsed = settingsSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: { code: "INVALID_SETTINGS", message: "The settings were not valid." } }, { status: 400 });
  if (!process.env.DATABASE_URL) return NextResponse.json({ settings: { ...defaults, ...parsed.data }, persistence: "local" }, { status: 202 });
  try {
    const { id } = await getAnonymousUser();
    const sql = db();
    const [row] = await sql`
      INSERT INTO user_settings (user_id, autoplay, allow_long_mixes, show_explicit)
      VALUES (${id}::uuid, ${parsed.data.autoplay ?? defaults.autoplay}, ${parsed.data.allowLongMixes ?? defaults.allowLongMixes}, ${parsed.data.showExplicit ?? defaults.showExplicit})
      ON CONFLICT (user_id) DO UPDATE SET
        autoplay = COALESCE(${parsed.data.autoplay ?? null}, user_settings.autoplay),
        allow_long_mixes = COALESCE(${parsed.data.allowLongMixes ?? null}, user_settings.allow_long_mixes),
        show_explicit = COALESCE(${parsed.data.showExplicit ?? null}, user_settings.show_explicit),
        updated_at = now()
      RETURNING autoplay, allow_long_mixes AS "allowLongMixes", show_explicit AS "showExplicit"
    `;
    return NextResponse.json({ settings: row });
  } catch (error) {
    console.error("Settings update failed:", error instanceof Error ? error.message : "database error");
    return NextResponse.json({ error: { code: "SETTINGS_UNAVAILABLE", message: "Your listening settings could not be saved." } }, { status: 503 });
  }
}
