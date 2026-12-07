"use client";

import Link from "next/link";
import { playerActions } from "@/lib/player/usePlayer";
import { PlaylistPicker } from "@/components/playlist-picker";
import type { Track } from "@/lib/music";
import { highQualityArtwork } from "@/lib/music";
import { normalizeSearch } from "@/lib/youtube";
import type { ExternalArtistProfile } from "@/lib/youtube";

function artistHref(id: string, name: string) {
  const route = id || normalizeSearch(name).replace(/\s+/g, "-");
  return `/artist/${encodeURIComponent(route)}`;
}

export function ArtistProfileExperience({ profile }: { profile: ExternalArtistProfile }) {
  const tracks = profile.tracks;
  const queue: Track[] = tracks.map((track, index) => ({
    id: track.id,
    ytId: track.ytId,
    title: track.title,
    artist: track.artist || profile.artist.name,
    album: profile.artist.name,
    duration: `${Math.floor(track.durationSec / 60)}:${String(track.durationSec % 60).padStart(2, "0")}`,
    durationSec: track.durationSec,
    color: ["#829275", "#b78569", "#8783a1", "#c18e63"][index % 4],
    image: highQualityArtwork(track.cover, track.ytId),
  }));
  return <div className="subpage artist-profile-page">
    <section className="artist-profile-hero">
      <div className="artist-profile-image" style={profile.artist.thumbnail ? { backgroundImage: `url("${profile.artist.thumbnail.replaceAll('"', "")}")` } : undefined} />
      <div className="artist-profile-copy"><div className="eyebrow muted">ARTIST PROFILE</div><h1>{profile.artist.name}</h1>{profile.artist.monthlyListeners && <p>{profile.artist.monthlyListeners} monthly listeners</p>}{profile.artist.description && <p className="artist-profile-description">{profile.artist.description}</p>}<button className="feature-cta" disabled={!queue.length} onClick={() => playerActions.playTrack(queue[0], queue, 0)}>Play artist songs <span>▶</span></button></div>
    </section>
    <section className="section-block artist-catalog"><div className="section-heading"><div><div className="eyebrow muted">YOUTUBE MUSIC CATALOG</div><h2>All available songs</h2></div><span className="feed-note">{tracks.length} songs</span></div>
      {tracks.length ? <div className="track-list playlist-track-list">{tracks.map((track, index) => <div className="track-row playlist-row" key={track.ytId}>
        <span className="track-index">{String(index + 1).padStart(2, "0")}</span>
        <span className="track-art" style={{ backgroundImage: `url(${highQualityArtwork(track.cover, track.ytId)})` }} />
        <button className="playlist-track-play" onClick={() => playerActions.playTrack(queue[index], queue, index)}><strong>{track.title}</strong><span>{track.artist}</span></button>
        <span className="track-duration">{track.durationSec ? `${Math.floor(track.durationSec / 60)}:${String(track.durationSec % 60).padStart(2, "0")}` : "—"}</span>
        <PlaylistPicker compact ytId={track.ytId} />
      </div>)}</div> : <p className="search-message">No playable songs were returned for this artist. Try searching the artist again.</p>}
    </section>
    {profile.relatedArtists.length > 0 && <section className="section-block related-artists"><div className="section-heading"><div><div className="eyebrow muted">MORE TO EXPLORE</div><h2>Related artists</h2></div></div><div className="artist-profile-grid">{profile.relatedArtists.map((artist) => <Link className="artist-profile-card" href={artistHref(artist.id, artist.name)} key={artist.id}>
      <span style={artist.thumbnail ? { backgroundImage: `url("${artist.thumbnail.replaceAll('"', "")}")` } : undefined}>♫</span><strong>{artist.name}</strong>{artist.subscribers && <small>{artist.subscribers}</small>}
    </Link>)}</div></section>}
  </div>;
}
