import { SearchExperience } from "@/components/search/search-experience";
import { Suspense } from "react";

function SearchFallback() { return <div className="search-message" role="status">Loading search…</div>; }

export default function SearchPage() {
  return <div className="subpage"><div className="eyebrow muted">A WORLD OF SOUND</div><h1>Find your <em>frequency.</em></h1><p className="subpage-intro">Search for a song, artist, or mood. We’ll meet you there.</p><Suspense fallback={<SearchFallback />}><SearchExperience /></Suspense></div>;
}
