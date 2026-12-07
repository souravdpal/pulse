"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

export function HistoryButtons() {
  const router = useRouter();
  return <div className="history-buttons"><button aria-label="Go back" onClick={() => router.back()}>‹</button><button aria-label="Go forward" onClick={() => router.forward()}>›</button></div>;
}

export function TopSearch() {
  const inputRef = useRef<HTMLInputElement>(null);
  const router = useRouter();
  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target?.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target?.tagName ?? "");
      if ((event.key === "/" && !typing) || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k")) {
        event.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  const shortcut = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘ K" : "Ctrl K";
  return <form className="search-pill" role="search" onSubmit={(event) => {
    event.preventDefault();
    const query = new FormData(event.currentTarget).get("q")?.toString().trim() ?? "";
    router.push(query ? `/search?q=${encodeURIComponent(query)}` : "/search");
  }}>
    <span aria-hidden="true">⌕</span>
    <input ref={inputRef} type="search" name="q" aria-label="Search songs, artists and moods" placeholder="What do you want to hear?" />
    <kbd>{shortcut}</kbd>
    <button aria-label="Search" type="submit">↵</button>
  </form>;
}
