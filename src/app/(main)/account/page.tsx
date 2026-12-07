import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { AccountDashboard } from "@/components/account-dashboard";
import { auth, authSetupMissing } from "@/lib/auth/server";

export default function AccountPage() {
  return <Suspense fallback={<div className="subpage"><p className="search-message" role="status">Loading your account…</p></div>}><AccountContent /></Suspense>;
}

async function AccountContent() {
  if (authSetupMissing() || !auth) return <section className="account-setup"><div className="eyebrow muted">ACCOUNT</div><h1>Connect your Pulse account.</h1><p>Enable Neon Auth for this branch to sync your profile and listening history across devices.</p><Link className="feature-cta" href="/auth/sign-in">Go to sign in <span>↗</span></Link></section>;
  await connection();
  const { data, error } = await auth.getSession();
  if (error || !data?.user) redirect("/auth/sign-in");
  return <AccountDashboard name={data.user.name || data.user.email.split("@")[0] || "Listener"} email={data.user.email} />;
}
