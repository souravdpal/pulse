export function notifyPlaylistsChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event("pulse:playlists-changed"));
}
