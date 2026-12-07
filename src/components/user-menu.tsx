"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth/client";
import { notifyAuthChanged, useAuthSession } from "@/components/auth-session-provider";

function initials(value: string) {
  return value.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "P";
}

export function UserMenu() {
  const { user, loading } = useAuthSession();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const router = useRouter();

  async function signOut() {
    setPending(true);
    setError("");
    try {
      const result = await authClient.signOut();
      if (result.error) throw new Error(result.error.message);
      notifyAuthChanged();
      setOpen(false);
      router.replace("/");
      router.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not sign out. Try again."); }
    finally { setPending(false); }
  }

  return <div className="user-menu">
    <button className="user-menu-trigger" aria-label={user ? `Account menu for ${user.displayName}` : "Sign in or create an account"} aria-expanded={open} onClick={() => setOpen(!open)}>
      <span className="user-avatar">{user ? initials(user.displayName) : "P"}</span>
      <span className="user-menu-name">{loading ? "Loading…" : user?.displayName ?? "Sign in"}</span>
      <span className="user-menu-caret" aria-hidden="true">⌄</span>
    </button>
    {open && <div className="user-menu-popover" role="menu">
      {error && <p className="user-menu-error" role="alert">{error}</p>}
      {user ? <>
        <div className="user-menu-identity"><strong>{user.displayName}</strong><span>{user.email}</span><small>Signed in · Sync is on</small></div>
        <Link href="/account" role="menuitem" onClick={() => setOpen(false)}>Account &amp; preferences</Link>
        <button role="menuitem" onClick={() => void signOut()} disabled={pending}>{pending ? "Signing out…" : "Sign out"}</button>
      </> : <>
        <div className="user-menu-identity"><strong>Your music, saved</strong><span>Sign in to sync your library and recommendations.</span></div>
        <Link href="/auth/sign-in" role="menuitem" onClick={() => setOpen(false)}>Sign in</Link>
        <Link href="/auth/sign-up" role="menuitem" onClick={() => setOpen(false)}>Create account</Link>
      </>}
    </div>}
  </div>;
}

export function SidebarProfile() {
  const { user, loading } = useAuthSession();
  const label = loading ? "Loading profile…" : user?.displayName ?? "Pulse listener";
  return <Link className="sidebar-profile" href={user ? "/account" : "/auth/sign-in"}>
    <span className="user-avatar sidebar-avatar">{user ? initials(user.displayName) : "P"}</span>
    <span className="sidebar-profile-copy"><strong>{label}</strong><small>{user ? "Signed in · Sync on" : "Guest · Local profile"}</small></span>
    {!user && !loading && <span className="sidebar-profile-action">Sign in ↗</span>}
  </Link>;
}
