import { createNeonAuth } from "@neon/auth/next/server";

const baseUrl = process.env.NEON_AUTH_BASE_URL;
const cookieSecret = process.env.NEON_AUTH_COOKIE_SECRET;

export const auth = baseUrl && cookieSecret && cookieSecret.length >= 32
  ? createNeonAuth({ baseUrl, cookies: { secret: cookieSecret } })
  : null;

export function authSetupMissing() {
  return !baseUrl || !cookieSecret || cookieSecret.length < 32;
}
