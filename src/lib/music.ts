export type Track = {
  id: string;
  ytId?: string;
  audioUrl?: string;
  audioMimeType?: string;
  durationSec?: number;
  title: string;
  artist: string;
  album: string;
  duration: string;
  color: string;
  image: string;
};

export function highQualityArtwork(url: string | null | undefined, videoId?: string) {
  if (!url) return videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : "";
  if (/yt3\.googleusercontent\.com|ggpht\.com/.test(url)) return url.replace(/=w\d+-h\d+[^?]*/, "=w800-h800-l90-rj");
  return url.replace(/\/(?:mqdefault|default)\.jpg(?=\?|$)/, "/hqdefault.jpg");
}

export const tracks: Track[] = [
  { id: "1", title: "Midnight City", artist: "M83", album: "Hurry Up, We're Dreaming", duration: "4:03", color: "#e88849", image: "https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=700&q=85" },
  { id: "2", title: "The Less I Know The Better", artist: "Tame Impala", album: "Currents", duration: "3:36", color: "#b75b48", image: "https://images.unsplash.com/photo-1519608487953-e999c86e7455?w=700&q=85" },
  { id: "3", title: "Snooze", artist: "SZA", album: "SOS", duration: "3:22", color: "#e6aa66", image: "https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?w=700&q=85" },
  { id: "4", title: "Sunset Lover", artist: "Petit Biscuit", album: "Presence", duration: "3:57", color: "#d7835a", image: "https://images.unsplash.com/photo-1470252649378-9c29740c9fa8?w=700&q=85" },
  { id: "5", title: "Space Song", artist: "Beach House", album: "Depression Cherry", duration: "5:20", color: "#6b728b", image: "https://images.unsplash.com/photo-1462331940025-496dfbfc7564?w=700&q=85" },
  { id: "6", title: "After the Storm", artist: "Kali Uchis", album: "Isolation", duration: "3:27", color: "#c17b83", image: "https://images.unsplash.com/photo-1490730141103-6cac27aaab94?w=700&q=85" },
];

export const mixes = [
  { title: "Soft focus", subtitle: "Easy listening for slow mornings", color: "#d59b77", image: "https://images.unsplash.com/photo-1470252649378-9c29740c9fa8?w=700&q=85" },
  { title: "After hours", subtitle: "For the last train home", color: "#817a9a", image: "https://images.unsplash.com/photo-1519608487953-e999c86e7455?w=700&q=85" },
  { title: "Golden hour", subtitle: "A little warmth goes a long way", color: "#ddaa62", image: "https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?w=700&q=85" },
  { title: "New noise", subtitle: "Fresh finds, just for you", color: "#849879", image: "https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=700&q=85" },
];
