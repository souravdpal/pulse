"use client";

import { useEffect, useState } from "react";
import { trackEvent } from "@/lib/tracking/tracker";

export function RecommendationFeedback({ ytId, title, onHide }: { ytId: string; title: string; onHide?: () => void }) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(""), 2200);
    return () => window.clearTimeout(timer);
  }, [message]);
  function choose(kind: "hide" | "less") {
    if (kind === "hide") {
      try {
        const key = "pulse:hidden-recommendations";
        const old = JSON.parse(localStorage.getItem(key) ?? "[]");
        localStorage.setItem(key, JSON.stringify([...new Set([...old, ytId])].slice(-500)));
      } catch { /* Feedback still applies to the active feed. */ }
      onHide?.();
      setMessage("Removed from your recommendations");
    } else {
      trackEvent({ type: "skip", trackId: ytId, listenedSec: 0, durationSec: 0, context: "recommendation:less-like-this" });
      setMessage("We’ll show you less like this");
      window.dispatchEvent(new Event("pulse:listening-updated"));
    }
    window.dispatchEvent(new CustomEvent("pulse:recommendation-feedback", { detail: { ytId, kind } }));
    setOpen(false);
  }
  return <div className="recommendation-feedback">
    <button type="button" aria-label={`More options for ${title}`} aria-expanded={open} onClick={() => setOpen((value) => !value)}>···</button>
    {open && <div className="feedback-menu" role="menu"><button role="menuitem" onClick={() => choose("hide")}>Remove from recommendations</button><button role="menuitem" onClick={() => choose("less")}>Suggest less like this</button></div>}
    {message && <span className="feedback-status" role="status">{message}</span>}
  </div>;
}
