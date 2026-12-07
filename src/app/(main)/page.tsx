import Link from "next/link";
import { HomeRecommendations, HomeBottomNote } from "@/components/home-recommendations";
import { AiPlaylistStudio } from "@/components/ai-playlist-studio";
import { PersonalizedMoodShelf } from "@/components/personalized-mood-shelf";

export default function Home() {
  return <div className="home-page">
    <section className="welcome-row"><div><div className="eyebrow"><span className="live-dot" /> MADE FOR YOUR LISTENING</div><h1>Your music, <em>in motion.</em></h1><p>A changing mix of familiar favorites and artists worth discovering.</p></div><Link className="round-arrow" href="/search" aria-label="Search music">⌕</Link></section>
    <PersonalizedMoodShelf />
    <AiPlaylistStudio compact />
    <HomeRecommendations />
    <HomeBottomNote />
  </div>;
}
