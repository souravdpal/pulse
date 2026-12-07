"use client";

import { useEffect, useState } from "react";
import { trackEvent } from "@/lib/tracking/tracker";

export function TrackRating({ ytId, compact = false }: { ytId: string; compact?: boolean }) {
  const [rating, setRating] = useState(0);
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      try { setRating(Number(localStorage.getItem(`pulse:rating:${ytId}`)) || 0); } catch { setRating(0); }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [ytId]);
  if (!ytId) return null;
  function rate(value: number) {
    setRating(value);
    try { localStorage.setItem(`pulse:rating:${ytId}`, String(value)); } catch { /* Ratings still update recommendations for this session. */ }
    trackEvent({ type: "rating", trackId: ytId, listenedSec: value, context: `rating:${rating}:${value}` });
  }
  return <div className={`track-rating ${compact ? "compact" : ""}`} role="group" aria-label="Rate this song">
    {!compact && <span>Your rating</span>}
    <div>{[1, 2, 3, 4, 5].map((value) => <button key={value} type="button" aria-label={`Rate ${value} out of 5 stars`} aria-pressed={rating === value} onClick={() => rate(value)}>{value <= rating ? "★" : "☆"}</button>)}</div>
  </div>;
}
