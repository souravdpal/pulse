export type EventType = "play_start" | "play_progress" | "play_complete" | "skip" | "seek" | "like" | "unlike" | "rating" | "add_playlist" | "search" | "search_click" | "impression" | "replay" | "playback_error";
export type ClientEvent = {
  type: EventType;
  trackId?: string;
  listenedSec?: number;
  durationSec?: number;
  positionSec?: number;
  context?: string;
  query?: string;
  resultRank?: number;
};
type QueuedEvent = ClientEvent & { sessionId: string; device: string; hour: number; dow: number; ts: number };

const queue: QueuedEvent[] = [];
const listenedSeconds = new Map<string, number>();
const sessionKey = "pulse:session";
let sessionId = "";
let profileReady = true;
function getSessionId() {
  if (sessionId) return sessionId;
  try {
    sessionId = sessionStorage.getItem(sessionKey) ?? crypto.randomUUID();
    sessionStorage.setItem(sessionKey, sessionId);
  } catch { sessionId = crypto.randomUUID(); }
  return sessionId;
}
function deviceType() { return window.matchMedia("(max-width: 760px)").matches ? "mobile" : "desktop"; }

export function trackEvent(event: ClientEvent) {
  if (typeof window === "undefined" || !profileReady) return;
  const now = new Date();
  queue.push({
    ...event,
    sessionId: getSessionId(),
    context: event.context ?? window.location.pathname,
    device: deviceType(),
    hour: now.getHours(),
    dow: now.getDay(),
    ts: now.getTime(),
  });
  if (queue.length >= 40) void flushEvents();
}

export function addListenedSeconds(trackId: string, seconds: number) {
  if (!trackId || !Number.isFinite(seconds) || seconds <= 0) return;
  listenedSeconds.set(trackId, (listenedSeconds.get(trackId) ?? 0) + seconds);
}

export function getListenedSeconds(trackId: string) {
  return listenedSeconds.get(trackId) ?? 0;
}

export async function flushEvents(beacon = false) {
  if (!profileReady || !queue.length || typeof window === "undefined") return;
  const batch = queue.splice(0, 100);
  const body = JSON.stringify({ events: batch });
  if (beacon && navigator.sendBeacon) {
    if (!navigator.sendBeacon("/api/events", new Blob([body], { type: "application/json" }))) queue.unshift(...batch);
    return;
  }
  try {
    const response = await fetch("/api/events", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: beacon });
    if (!response.ok) queue.unshift(...batch);
    else window.dispatchEvent(new Event("pulse:listening-updated"));
  } catch { queue.unshift(...batch); }
}

export function setTrackingProfileReady(ready: boolean) {
  profileReady = ready;
  if (!ready) {
    queue.length = 0;
    listenedSeconds.clear();
    sessionId = "";
    try { sessionStorage.removeItem(sessionKey); } catch { /* Session storage is optional. */ }
  }
}

if (typeof window !== "undefined") {
  window.setInterval(() => { void flushEvents(); }, 5000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") void flushEvents(true); });
  window.addEventListener("pagehide", () => { void flushEvents(true); });
}
