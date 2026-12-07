import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { auth } from "@/lib/auth/server";

export const ANON_COOKIE = "anon_id";

async function saveAnonCookie(anonId: string) {
  const cookieStore = await cookies();
  cookieStore.set(ANON_COOKIE, anonId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
}

export async function getAnonymousUser() {
  const cookieStore = await cookies();
  const existingAnonId = cookieStore.get(ANON_COOKIE)?.value;
  const isValid = existingAnonId && /^[a-zA-Z0-9-]{20,80}$/.test(existingAnonId);
  let anonId = isValid ? existingAnonId : crypto.randomUUID();
  if (!isValid) await saveAnonCookie(anonId);
  const sql = db();
  if (auth) {
    const { data: session, error } = await auth.getSession();
    if (error) throw new Error("Could not verify the current account session.");
    const authUser = session?.user;
    if (authUser) {
      const authUserId = String(authUser.id);
      const email = authUser.email?.trim().toLowerCase() || null;

      const [byAuthId] = await sql`SELECT id::text AS id FROM users WHERE auth_user_id = ${authUserId} LIMIT 1`;
      if (byAuthId?.id) {
        if (email) await sql`UPDATE users SET email = ${email} WHERE id = ${byAuthId.id}::uuid AND email IS DISTINCT FROM ${email}`;
        return { id: String(byAuthId.id), anonId };
      }

      if (email) {
        const [byEmail] = await sql`SELECT id::text AS id, auth_user_id AS "authUserId" FROM users WHERE lower(email) = ${email} ORDER BY created_at LIMIT 1`;
        if (byEmail?.id) {
          if (byEmail.authUserId && byEmail.authUserId !== authUserId) throw new Error("This email is linked to a different Pulse profile.");
          await sql`UPDATE users SET auth_user_id = ${authUserId} WHERE id = ${byEmail.id}::uuid AND auth_user_id IS NULL`;
          return { id: String(byEmail.id), anonId };
        }
      }

      const [claimed] = await sql`
        UPDATE users SET email = COALESCE(${email}, email), auth_user_id = ${authUserId}
        WHERE anon_id = ${anonId} AND auth_user_id IS NULL AND email IS NULL
        RETURNING id::text AS id
      `;
      if (claimed?.id) return { id: String(claimed.id), anonId };

      const [created] = await sql`
        INSERT INTO users (email, auth_user_id, anon_id)
        VALUES (${email}, ${authUserId}, ${email ? null : anonId})
        ON CONFLICT DO UPDATE SET
          email = COALESCE(EXCLUDED.email, users.email),
          auth_user_id = COALESCE(users.auth_user_id, EXCLUDED.auth_user_id)
        WHERE users.auth_user_id IS NULL OR users.auth_user_id = EXCLUDED.auth_user_id
        RETURNING id::text AS id
      `;
      if (created?.id) return { id: String(created.id), anonId };
    }
  }

  const [anonymous] = await sql`
    SELECT id::text AS id FROM users
    WHERE anon_id = ${anonId} AND email IS NULL AND auth_user_id IS NULL LIMIT 1
  `;
  if (anonymous?.id) return { id: String(anonymous.id), anonId };

  // A browser that just signed out must not keep reading the account's profile.
  if (isValid) {
    anonId = crypto.randomUUID();
    await saveAnonCookie(anonId);
  }
  const result = await sql`
    INSERT INTO users (anon_id) VALUES (${anonId})
    ON CONFLICT (anon_id) DO UPDATE SET anon_id = EXCLUDED.anon_id
    RETURNING id::text AS id
  `;
  const user = result[0] as { id: string } | undefined;
  if (!user) throw new Error("Could not create anonymous user.");
  return { id: String(user.id), anonId };
}
