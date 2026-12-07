import Link from "next/link";
import { HomeRecommendations, HomeBottomNote } from "@/components/home-recommendations";
import { AiPlaylistStudio } from "@/components/ai-playlist-studio";

const startingPoints = [
  { label: "Soft focus", query: "lofi chill" },
  { label: "Indie pop", query: "indie pop" },
  { label: "Late night", query: "late night R&B" },
  { label: "Instrumental", query: "ambient instrumental" },
];

export default function Home() {
  return <div className="home-page">
    <section className="welcome-row"><div><div className="eyebrow"><span className="live-dot" /> MUSIC FROM YOUTUBE MUSIC</div><h1>Find your <em>frequency.</em></h1><p>Search for a real song, artist, or mood. Play a result and Pulse keeps the player with you as you move around.</p></div><Link className="round-arrow" href="/search" aria-label="Search music">↗</Link></section>
    <section className="section-block home-search-block"><div className="section-heading"><div><div className="eyebrow muted">START LISTENING</div><h2>What are you in the mood for?</h2></div></div><div className="home-start-grid">{startingPoints.map((item, index) => <Link className={`home-start-card start-tone-${index + 1}`} href={`/search?q=${encodeURIComponent(item.query)}`} key={item.label}><span>{item.label}</span><b>↗</b></Link>)}</div><Link href="/search" className="feature-cta">Search YouTube Music <span>⌕</span></Link></section>
    <AiPlaylistStudio compact />
    <HomeRecommendations />
    <HomeBottomNote />
  </div>;
}
