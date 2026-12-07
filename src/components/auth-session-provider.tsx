"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { authClient } from "@/lib/auth/client";
import { setTrackingProfileReady } from "@/lib/tracking/tracker";

export type CurrentUser = { id: string; displayName: string; email: string };
type AuthContextValue = { user: CurrentUser | null; loading: boolean; refresh: () => Promise<void> };
const AuthContext = createContext<AuthContextValue>({ user: null, loading: true, refresh: async () => undefined });
const AUTH_CHANGED = "pulse:auth-changed";

export function notifyAuthChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(AUTH_CHANGED));
}

export function AuthSessionProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    setLoading(true);
    setTrackingProfileReady(false);
    try {
      const { data } = await authClient.getSession();
      const current = data?.user;
      setUser(current ? {
        id: String(current.id),
        displayName: current.name?.trim() || current.email.split("@")[0] || "Listener",
        email: current.email,
      } : null);
    } catch {
      setUser(null);
    } finally { setLoading(false); setTrackingProfileReady(true); }
  }, []);

  useEffect(() => {
    queueMicrotask(() => { void refresh(); });
    window.addEventListener(AUTH_CHANGED, refresh);
    return () => window.removeEventListener(AUTH_CHANGED, refresh);
  }, [refresh]);

  const value = useMemo(() => ({ user, loading, refresh }), [user, loading, refresh]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuthSession() { return useContext(AuthContext); }
