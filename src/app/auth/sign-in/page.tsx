"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth/client";
import { notifyAuthChanged } from "@/components/auth-session-provider";
import { authSetupMissing } from "@/lib/auth/setup-status";

export default function SignInPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [configured] = useState(!authSetupMissing());

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setPending(true);
    try {
      const result = await authClient.signIn.email({ email, password });
      if (result.error) throw new Error(result.error.message || "Could not sign in.");
      notifyAuthChanged();
      router.replace("/account");
      router.refresh();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Could not sign in. Check your details and try again.";
      setError(message.includes("AUTH_NOT_CONFIGURED") ? "Neon Auth is not connected yet. Add its URL and cookie secret to .env.local." : message);
    } finally { setPending(false); }
  }

  return <main className="auth-page"><Link href="/" className="brand"><span className="brand-mark">p</span><span>pulse<span className="brand-period">.</span></span></Link><section className="auth-card"><div className="eyebrow muted">WELCOME BACK</div><h1>Sign in to Pulse</h1><p>Your library and listening progress will follow your account.</p>{!configured && <p className="auth-error">Connect Neon Auth to enable sign in. Local playback still works without an account.</p>}{error && <p className="auth-error" role="alert">{error}</p>}<form onSubmit={submit}><label>Email<input required type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} /></label><label>Password<input required type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} /></label><button className="auth-submit" disabled={pending || !configured}>{pending ? "Signing in…" : "Sign in"}</button></form><p className="auth-switch">New to Pulse? <Link href="/auth/sign-up">Create an account</Link></p></section></main>;
}
