import Link from "next/link";
import { Suspense } from "react";
import { PlayerBarSlot } from "@/components/player-bar-slot";
import { AuthSessionProvider } from "@/components/auth-session-provider";
import { UserMenu, SidebarProfile } from "@/components/user-menu";
import { TopSearch, HistoryButtons } from "@/components/top-search";
import { ActiveNavigation } from "@/components/active-navigation";
import { PlaylistSidebar } from "@/components/playlist-sidebar";

const navItems = [
  { href: "/", label: "Home", icon: "⌂" },
  { href: "/search", label: "Search", icon: "⌕" },
  { href: "/library", label: "Your library", icon: "▤" },
];

export function PulseShell({ children }: { children: React.ReactNode }) {
  return <AuthSessionProvider>
    <div className="app-shell">
      <aside className="sidebar">
        <Link className="brand" href="/" aria-label="Pulse home"><span className="brand-mark">p</span><span>pulse<span className="brand-period">.</span></span></Link>
        <div className="side-label">MENU</div>
        <nav className="side-nav" aria-label="Main navigation">
          <Suspense fallback={navItems.map((item) => <Link className="nav-link" href={item.href} key={item.href}><span className="nav-icon">{item.icon}</span>{item.label}</Link>)}>
            <ActiveNavigation items={navItems} />
          </Suspense>
        </nav>
        <div className="side-divider" />
        <div className="side-label side-label-row">YOUR MUSIC</div>
        <Link className="nav-link" href="/library#liked" title="Liked songs"><span className="nav-icon">♡</span>Liked songs</Link>
        <Link className="nav-link" href="/library#recent" title="Recently played"><span className="nav-icon">◷</span>Recently played</Link>
        <PlaylistSidebar />
        <div className="sidebar-bottom"><SidebarProfile /></div>
      </aside>
      <div className="main-column">
        <header className="topbar"><HistoryButtons /><TopSearch /><UserMenu /></header>
        <main className="page-content">{children}</main>
      </div>
      <Suspense fallback={null}><PlayerBarSlot /></Suspense>
      <nav className="mobile-nav" aria-label="Main navigation">
        <Suspense fallback={navItems.map((item) => <Link href={item.href} key={item.href}><span>{item.icon}</span>{item.label === "Your library" ? "Library" : item.label}</Link>)}>
          <ActiveNavigation items={navItems} mobile />
        </Suspense>
      </nav>
    </div>
  </AuthSessionProvider>;
}
