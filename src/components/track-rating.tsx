"use client";

import { useEffect, useState } from "react";

export function TrackRating({ ytId, compact = false }: { ytId: string; compact?: boolean }) {
  const [rating, setRating] = useState(0);
  useEffect(() => {
    if (!ytId) { setRating(0); return; }
    let active = true;
    void fetch(`/api/ratings?ytId=${encodeURIComponent(ytId)}`, { cache: "no-store" })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => {
        if (!active) return;
        const saved = Number(data?.rating) || 0;
        if (saved) setRating(saved);
        else {
          try { setRating(Number(localStorage.getItem(`pulse:rating:${ytId}`)) || 0); } catch { setRating(0); }
        }
      }).catch(() => {
        if (!active) return;
        try { setRating(Number(localStorage.getItem(`pulse:rating:${ytId}`)) || 0); } catch { setRating(0); }
      });
    return () => { active = false; };
  }, [ytId]);
  if (!ytId) return null;
  function rate(value: number) {
    setRating(value);
    try { localStorage.setItem(`pulse:rating:${ytId}`, String(value)); } catch { /* Ratings still update recommendations for this session. */ }
    void fetch("/api/ratings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ytId, rating: value }) })
      .then((response) => { if (!response.ok) throw new Error("Rating could not be saved."); window.dispatchEvent(new Event("pulse:listening-updated")); })
      .catch(() => undefined);
  }
  return <div className={`track-rating ${compact ? "compact" : ""}`} role="group" aria-label="Rate this song">
    {!compact && <span>Your rating</span>}
    <div>{[1, 2, 3, 4, 5].map((value) => <button key={value} type="button" aria-label={`Rate ${value} out of 5 stars`} aria-pressed={rating === value} onClick={() => rate(value)}>{value <= rating ? "★" : "☆"}</button>)}</div>
  </div>;
}
