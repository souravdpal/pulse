"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { notifyPlaylistsChanged } from "@/lib/playlists/events";

type Mood = { name: string; query: string };

export function AiPlaylistStudio({ compact = false }: { compact?: boolean }) {
  const router = useRouter();
  const [prompt, setPrompt] = useState("");
  const [count, setCount] = useState(12);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [moods, setMoods] = useState<Mood[]>([]);

  useEffect(() => {
    let active = true;
    const loadMoods = () => {
      const hour = new Date().getHours();
      void fetch(`/api/moods?hour=${hour}&dow=${new Date().getDay()}`, { cache: "no-store" })
        .then((response) => response.ok ? response.json() : null)
        .then((body) => { if (active) setMoods(Array.isArray(body?.moods) ? body.moods.slice(0, 3) : []); })
        .catch(() => { if (active) setMoods([]); });
    };
    loadMoods();
    window.addEventListener("pulse:listening-updated", loadMoods);
    const interval = window.setInterval(loadMoods, 10 * 60_000);
    return () => { active = false; window.removeEventListener("pulse:listening-updated", loadMoods); window.clearInterval(interval); };
  }, []);

  function tryBroaderPrompt() {
    const style = prompt.match(/\b(hindi|punjabi|tamil|telugu|bengali|marathi|malayalam|kannada|urdu|indian|indie|rock|pop|jazz|soul|rap|bollywood|classical|lofi|ambient|acoustic|metal|country|electronic|r&b)\b/i)?.[0];
    setPrompt(style ? `${style} popular songs` : `${prompt.trim()} popular songs`);
    setError("");
  }

  async function createPlaylist(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creating) return;
    setCreating(true);
    setError("");
    try {
      const response = await fetch("/api/playlists/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, count }),
      });
      const data = await response.json();
      if (!response.ok || !data?.playlist?.id) throw new Error(data?.error?.message ?? "Your playlist could not be created.");
      if (data.curationMessage) {
        try { window.sessionStorage.setItem(`pulse:playlist-curation:${data.playlist.id}`, data.curationMessage); } catch { /* Optional one-time notice. */ }
      }
      notifyPlaylistsChanged();
      router.push(`/playlist/${encodeURIComponent(data.playlist.id)}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Your playlist could not be created.");
    } finally {
      setCreating(false);
    }
  }

  return <section className={`ai-playlist-studio${compact ? " compact" : ""}`}>
    <div className="ai-studio-copy">
      <div className="eyebrow"><span className="ai-spark">✳</span> BUILD A MIX</div>
      <h2>Music for this moment.</h2>
      <p>Describe a mood, activity, or sound. Pulse finds playable songs and balances artists.</p>
      {moods.length > 0 && <div className="ai-prompt-ideas" aria-label="Your current listening moods">
        {moods.map((mood) => <button key={mood.query} type="button" onClick={() => { setPrompt(mood.query); setError(""); }}>{mood.name}</button>)}
      </div>}
    </div>
    <form className="ai-playlist-form" onSubmit={(event) => void createPlaylist(event)}>
      <label htmlFor="ai-playlist-prompt">What should this playlist feel like?</label>
      <textarea id="ai-playlist-prompt" value={prompt} onChange={(event) => { setPrompt(event.target.value); if (error) setError(""); }} placeholder="e.g. mellow songs for a late-night train ride" minLength={8} maxLength={240} required rows={3} />
      <div className="ai-playlist-form-bottom">
        <div className="ai-count-options" role="group" aria-label="Playlist length">
          {[8, 12, 20].map((size) => <button key={size} type="button" className={count === size ? "selected" : ""} aria-pressed={count === size} onClick={() => setCount(size)}>{size} songs</button>)}
        </div>
        <button className="feature-cta" type="submit" disabled={creating || prompt.trim().length < 8}>{creating ? "Making your mix…" : "Make my playlist"} <span>{creating ? "✳" : "↗"}</span></button>
      </div>
      {error && <div className="ai-playlist-error" role="alert"><span>Couldn’t make this mix</span><p>{error}</p><button type="button" onClick={tryBroaderPrompt}>Try a broader search</button></div>}
    </form>
  </section>;
}
