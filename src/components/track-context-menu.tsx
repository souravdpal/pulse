"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { playerActions } from "@/lib/player/usePlayer";
import type { Track } from "@/lib/music";
import { artistHref } from "@/lib/artist-url";
import { PlaylistPicker } from "@/components/playlist-picker";

export function TrackContextMenu({ track, onDismiss }: { track: Track; onDismiss?: () => void }) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [rating, setRating] = useState(0);
  const ytId = track.ytId ?? "";

  useEffect(() => {
    if (!open || !ytId) return;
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
      })
      .catch(() => {
        if (!active) return;
        try { setRating(Number(localStorage.getItem(`pulse:rating:${ytId}`)) || 0); } catch { setRating(0); }
      });
    return () => { active = false; };
  }, [open, ytId]);

  function hide(action: "remove" | "less") {
    if (!ytId) return;
    if (action === "remove") {
      try {
        const key = "pulse:hidden-recommendations";
        const old = JSON.parse(localStorage.getItem(key) ?? "[]");
        localStorage.setItem(key, JSON.stringify([...new Set([...old, ytId])].slice(-500)));
      } catch { /* The active page still removes this card. */ }
    } else {
      try {
        const key = "pulse:less-like-recommendations";
        const old = JSON.parse(localStorage.getItem(key) ?? "[]");
        localStorage.setItem(key, JSON.stringify([...new Set([...old, ytId])].slice(-500)));
      } catch { /* The active page still removes this card. */ }
    }
    onDismiss?.();
    setMessage(action === "remove" ? "Removed from recommendations" : "We’ll show you less like this");
    void fetch("/api/recommendation-feedback", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ytId, action }) })
      .then((response) => { if (!response.ok) throw new Error(); window.dispatchEvent(new Event("pulse:listening-updated")); })
      .catch(() => undefined);
    window.dispatchEvent(new CustomEvent("pulse:recommendation-feedback", { detail: { ytId, kind: action } }));
  }

  function rate(value: number) {
    if (!ytId) return;
    setRating(value);
    try { localStorage.setItem(`pulse:rating:${ytId}`, String(value)); } catch { /* Remote rating still runs. */ }
    if (value >= 4) {
      for (const key of ["pulse:hidden-recommendations", "pulse:less-like-recommendations"]) {
        try { localStorage.setItem(key, JSON.stringify(JSON.parse(localStorage.getItem(key) ?? "[]").filter((id: string) => id !== ytId))); } catch { /* Remote rating still runs. */ }
      }
    }
    void fetch("/api/ratings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ytId, rating: value }) })
      .then((response) => { if (!response.ok) throw new Error(); window.dispatchEvent(new Event("pulse:listening-updated")); })
      .catch(() => undefined);
    setMessage(`Rated ${value} out of 5 stars`);
  }

  if (!ytId) return null;
  return <div className="track-context-menu" onClick={(event) => event.stopPropagation()}>
    <button type="button" className="track-context-trigger" aria-label={`More options for ${track.title}`} aria-expanded={open} onClick={() => setOpen((value) => !value)}>•••</button>
    {open && <div className="track-context-popover" role="menu">
      <button role="menuitem" onClick={() => { playerActions.playNext(track); setOpen(false); }}>Play next</button>
      <button role="menuitem" onClick={() => { playerActions.addToQueue(track); setOpen(false); }}>Add to queue</button>
      <PlaylistPicker ytId={ytId} buttonText="Add to playlist" />
      <Link role="menuitem" href={artistHref(track.artist)} onClick={() => setOpen(false)}>Go to {track.artist}</Link>
      <div className="context-rating" role="group" aria-label="Rate song"><span>Rate this song</span><div>{[1, 2, 3, 4, 5].map((value) => <button key={value} type="button" aria-label={`Rate ${value} stars`} aria-pressed={rating === value} onClick={() => rate(value)}>{value <= rating ? "★" : "☆"}</button>)}</div></div>
      <button role="menuitem" onClick={() => { hide("remove"); setOpen(false); }}>Remove from recommendations</button>
      <button role="menuitem" onClick={() => { hide("less"); setOpen(false); }}>Suggest less like this</button>
      {message && <small role="status">{message}</small>}
    </div>}
  </div>;
}
