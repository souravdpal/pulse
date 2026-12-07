"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

type Mood = { name: string; query: string; detail: string; tone: string; icon: string };

export function PersonalizedMoodShelf() {
  const [moods, setMoods] = useState<Mood[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    const hour = new Date().getHours();
    void fetch(`/api/moods?hour=${hour}&dow=${new Date().getDay()}&refresh=${refreshKey}`, { cache: "no-store" })
      .then((response) => response.ok ? response.json() : null)
      .then((body) => { if (active) setMoods(Array.isArray(body?.moods) ? body.moods : []); })
      .catch(() => { if (active) setMoods([]); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [refreshKey]);
  useEffect(() => {
    const refresh = () => setRefreshKey((value) => value + 1);
    const onVisible = () => { if (document.visibilityState === "visible") refresh(); };
    window.addEventListener("pulse:listening-updated", refresh);
    document.addEventListener("visibilitychange", onVisible);
    const interval = window.setInterval(refresh, 10 * 60_000);
    return () => { window.removeEventListener("pulse:listening-updated", refresh); document.removeEventListener("visibilitychange", onVisible); window.clearInterval(interval); };
  }, []);
  if (!loading && !moods.length) return null;
  return <section className="personalized-mood-shelf" aria-label="Your listening moods">
    <div className="section-heading"><div><div className="eyebrow muted">MADE FOR THIS MOMENT</div><h2>In the mood for</h2><p className="mix-description">Fresh picks shaped by your listening and the time of day.</p></div><button className="mood-refresh" type="button" aria-label="Refresh listening moods" onClick={() => setRefreshKey((value) => value + 1)}>↻</button></div>
    {loading ? <div className="mood-grid mood-grid-loading" aria-label="Loading moods"><span /><span /><span /><span /></div> : <div className="mood-grid">{moods.map((mood) => <Link href={`/search?q=${encodeURIComponent(mood.query)}`} className={`mood-card ${mood.tone}`} key={`${mood.query}-${mood.name}`}><span className="mood-icon">{mood.icon}</span><strong>{mood.name}</strong><span>{mood.detail}</span><span className="mood-arrow">↗</span></Link>)}</div>}
  </section>;
}
