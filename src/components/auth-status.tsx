"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { authClient } from "@/lib/auth/client";

export function AuthStatus() {
  const [email, setEmail] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void authClient.getSession().then(({ data }) => {
      if (active) setEmail(data?.user?.email ?? null);
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  if (!email) return <Link className="account-link" href="/auth/sign-in">Sign in</Link>;
  return <Link className="account-link" href="/account">{email.split("@")[0]}</Link>;
}
