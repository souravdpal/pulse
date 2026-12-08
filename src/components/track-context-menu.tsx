"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { playerActions } from "@/lib/player/usePlayer";
import type { Track } from "@/lib/music";
import { artistHref } from "@/lib/artist-url";
import { PlaylistPicker } from "@/components/playlist-picker";

const MENU_OPEN_EVENT = "pulse:context-menu-open";

export function TrackContextMenu({ track, onDismiss }: { track: Track; onDismiss?: () => void }) {
  const menuId = useId();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [rating, setRating] = useState(0);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const ytId = track.ytId ?? "";

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const menuWidth = 238;
    const estimatedHeight = 330;
    const margin = 12;
    const left = Math.max(margin, Math.min(window.innerWidth - menuWidth - margin, rect.right - menuWidth));
    const openAbove = rect.bottom + 6 + estimatedHeight > window.innerHeight - margin && rect.top - 6 - estimatedHeight >= margin;
    const top = openAbove
      ? Math.max(margin, rect.top - estimatedHeight - 6)
      : Math.min(window.innerHeight - estimatedHeight - margin, rect.bottom + 6);
    setCoords({ top, left });
  }, []);

  useEffect(() => {
    const onOtherMenuOpen = (event: Event) => {
      const activeId = (event as CustomEvent<string>).detail;
      if (activeId !== menuId) setOpen(false);
    };
    window.addEventListener(MENU_OPEN_EVENT, onOtherMenuOpen);
    return () => window.removeEventListener(MENU_OPEN_EVENT, onOtherMenuOpen);
  }, [menuId]);

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const onReposition = () => updatePosition();
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onReposition);
    window.addEventListener("scroll", onReposition, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onReposition);
      window.removeEventListener("scroll", onReposition, true);
    };
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open || !ytId) return;
    let active = true;
    void fetch(`/api/ratings?ytId=${encodeURIComponent(ytId)}`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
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
  return (
    <div className="track-context-menu" onClick={(event) => event.stopPropagation()}>
      <button
        ref={triggerRef}
        type="button"
        className="track-context-trigger"
        aria-label={`More options for ${track.title}`}
        aria-expanded={open}
        onClick={() => {
          setOpen((value) => {
            const next = !value;
            if (next) window.dispatchEvent(new CustomEvent(MENU_OPEN_EVENT, { detail: menuId }));
            return next;
          });
        }}
      >
        •••
      </button>
      {open && typeof document !== "undefined" && createPortal(
        <div
          ref={popoverRef}
          className="track-context-popover track-context-portal"
          role="menu"
          style={coords ? { top: `${coords.top}px`, left: `${coords.left}px` } : { visibility: "hidden" }}
          onClick={(event) => event.stopPropagation()}
        >
          <button role="menuitem" onClick={() => { playerActions.playNext(track); setOpen(false); }}>Play next</button>
          <button role="menuitem" onClick={() => { playerActions.addToQueue(track); setOpen(false); }}>Add to queue</button>
          <PlaylistPicker ytId={ytId} buttonText="Add to playlist" />
          <Link role="menuitem" href={artistHref(track.artist)} onClick={() => setOpen(false)}>Go to {track.artist}</Link>
          <div className="context-rating" role="group" aria-label="Rate song">
            <span>Rate this song</span>
            <div>
              {[1, 2, 3, 4, 5].map((value) => (
                <button key={value} type="button" aria-label={`Rate ${value} stars`} aria-pressed={rating === value} onClick={() => rate(value)}>
                  {value <= rating ? "★" : "☆"}
                </button>
              ))}
            </div>
          </div>
          <button role="menuitem" onClick={() => { hide("remove"); setOpen(false); }}>Remove from recommendations</button>
          <button role="menuitem" onClick={() => { hide("less"); setOpen(false); }}>Suggest less like this</button>
          {message && <small role="status">{message}</small>}
        </div>,
        document.body,
      )}
    </div>
  );
}
