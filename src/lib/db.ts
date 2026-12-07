import "server-only";
import { neon, type NeonQueryFunction } from "@neondatabase/serverless";

let cachedUrl: string | undefined;
let cachedSql: NeonQueryFunction<false, false> | undefined;

export function db(): NeonQueryFunction<false, false> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not configured.");
  if (!cachedSql || cachedUrl !== url) {
    cachedUrl = url;
    cachedSql = neon(url);
  }
  return cachedSql;
}
