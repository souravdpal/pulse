export type RequestedArtist = { name: string; search: string };
export type PlaylistCandidate = { id: string; artist: string };

/** Recognizes casual references to The Weeknd, including the common "weekend" typo. */
export function requestedArtistFromPrompt(prompt: string): RequestedArtist | null {
  const normalized = prompt.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const refersToWeeknd = /\bweeknd\b/.test(normalized)
    || /\bthe weekend\b/.test(normalized)
    || (/\bweekend\b/.test(normalized) && /\b(his|artist|songs|music|tracks)\b/.test(normalized));
  return refersToWeeknd ? { name: "The Weeknd", search: "weeknd" } : null;
}

export function playlistSearchQueries(prompt: string, artist: RequestedArtist | null): string[] {
  if (artist) return [
    `${artist.name} best songs`,
    `artists similar to ${artist.name} songs`,
    `${artist.name} fans also like songs`,
  ];
  const normalizedPrompt = prompt.toLowerCase()
    .replace(/\b(make|create|build|generate|find)\b/g, " ")
    .replace(/\b(me|my|a|an|the|playlist|mix|of|his|her|their|music|songs|song|tracks|track|for|please)\b/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const topic = normalizedPrompt || "popular music";
  const languageOrStyle = normalizedPrompt.match(/\b(hindi|punjabi|tamil|telugu|bengali|marathi|malayalam|kannada|urdu|indian|indie|rock|pop|jazz|soul|hip hop|rap|bollywood|classical|lofi|lo fi|ambient|acoustic|metal|country|electronic|r&b)\b/)?.[0];
  const broadStyle = languageOrStyle?.replace("lo fi", "lofi");
  const broadQueries = broadStyle ? [
    `${broadStyle} road trip songs`,
    `best ${broadStyle} songs`,
    `${broadStyle} hits`,
  ] : [
    `${topic} playlist songs`,
    `${topic} popular songs`,
    `songs for ${topic}`,
  ];
  return [...new Set([`${prompt.trim()} songs`, `${topic} songs`, `${topic} similar artists`, ...broadQueries])];
}

/** Keep playlist selections varied by artist while retaining the search/model order. */
export function diversifyPlaylistSelection(
  ids: string[],
  candidates: PlaylistCandidate[],
  count: number,
  requestedArtist?: string,
): string[] {
  const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
  const ordered = [...new Set(ids)].map((id) => byId.get(id)).filter((candidate): candidate is PlaylistCandidate => Boolean(candidate));
  const requestedKey = requestedArtist?.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const requestedTrack = requestedKey
    ? candidates.find((candidate) => candidate.artist.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").includes(requestedKey))
    : undefined;
  if (requestedTrack) {
    const existingIndex = ordered.findIndex((candidate) => candidate.id === requestedTrack.id);
    if (existingIndex >= 0) ordered.splice(existingIndex, 1);
    ordered.unshift(requestedTrack);
  }

  const result: PlaylistCandidate[] = [];
  const artistCounts = new Map<string, number>();
  const addUpTo = (maxPerArtist: number, pool: PlaylistCandidate[]) => {
    for (const candidate of pool) {
      if (result.length >= count || result.some((item) => item.id === candidate.id)) continue;
      const key = candidate.artist.trim().toLowerCase() || "unknown";
      if ((artistCounts.get(key) ?? 0) >= maxPerArtist) continue;
      result.push(candidate);
      artistCounts.set(key, (artistCounts.get(key) ?? 0) + 1);
    }
  };
  addUpTo(2, ordered);
  addUpTo(2, candidates);
  addUpTo(3, candidates);
  // If search only finds a small artist pool, use those playable tracks rather
  // than turning a useful short mix into a hard failure.
  addUpTo(count, candidates);
  return result.map((candidate) => candidate.id);
}
