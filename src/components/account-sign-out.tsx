"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth/client";
import { notifyAuthChanged } from "@/components/auth-session-provider";

export function AccountSignOut() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function signOut() {
    setError("");
    setPending(true);
    try {
      const result = await authClient.signOut();
      if (result.error) throw new Error(result.error.message);
      notifyAuthChanged();
      router.replace("/");
      router.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not sign out. Try again."); }
    finally { setPending(false); }
  }
  return <div className="sign-out-control">{error && <span className="auth-error" role="alert">{error}</span>}<button className="auth-submit" disabled={pending} onClick={signOut}>{pending ? "Signing out…" : "Sign out"}</button></div>;
}
