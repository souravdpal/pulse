"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth/client";
import { notifyAuthChanged } from "@/components/auth-session-provider";

export default function SignUpPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setPending(true);
    try {
      const result = await authClient.signUp.email({ name, email, password });
      if (result.error) throw new Error(result.error.message || "Could not create your account.");
      notifyAuthChanged();
      router.replace("/account");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create your account. Try again.");
    } finally { setPending(false); }
  }

  return <main className="auth-page"><Link href="/" className="brand"><span className="brand-mark">p</span><span>pulse<span className="brand-period">.</span></span></Link><section className="auth-card"><div className="eyebrow muted">MAKE IT YOURS</div><h1>Create your account</h1><p>Save your listening progress and bring your library with you.</p>{error && <p className="auth-error" role="alert">{error}</p>}<form onSubmit={submit}><label>Name<input required maxLength={80} autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} /></label><label>Email<input required type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} /></label><label>Password<input required minLength={8} type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} /><small>Use at least 8 characters.</small></label><button className="auth-submit" disabled={pending}>{pending ? "Creating account…" : "Create account"}</button></form><p className="auth-switch">Already have an account? <Link href="/auth/sign-in">Sign in</Link></p></section></main>;
}
