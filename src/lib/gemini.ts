type RankedCandidate = { title: string; artist: string; genre?: string | null; score?: number };
type RankedAnswer = { score?: number; expected_score_0_to_4?: number; confidence?: number };
type PlaylistCandidate = RankedCandidate & { id: string };
type AiMessageContent = string | Array<{ text?: string }>;

let preferredKey = 0;

function apiKeys() {
  const names = [
    "GEMINI_API_KEY", ...Array.from({ length: 6 }, (_, index) => `GEMINI_API_KEY_${index + 1}`),
    ...Array.from({ length: 6 }, (_, index) => `gem${index + 1}`),
  ];
  return [...new Set(names.map((name) => process.env[name]?.trim()).filter((key): key is string => Boolean(key)))];
}

export function isAiConfigured() {
  return Boolean(process.env.NEON_AI_GATEWAY_BASE_URL?.trim() && process.env.NEON_AI_GATEWAY_TOKEN?.trim()) || apiKeys().length > 0;
}

async function withNeonGatewayJson(input: unknown, instructions: string, timeoutMs = 12_000): Promise<unknown | null> {
  const baseUrl = process.env.NEON_AI_GATEWAY_BASE_URL?.trim().replace(/\/+$/, "");
  const token = process.env.NEON_AI_GATEWAY_TOKEN?.trim();
  if (!baseUrl || !token) return null;
  try {
    const response = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        model: process.env.PULSE_AI_MODEL || "gemini-3-flash",
        messages: [{ role: "system", content: instructions }, { role: "user", content: JSON.stringify(input) }],
        response_format: { type: "json_object" },
        temperature: 0.2,
        max_tokens: 1200,
      }),
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    if (!response.ok) {
      console.error(`Neon AI Gateway request failed with HTTP ${response.status}.`);
      return null;
    }
    const body = await response.json() as { choices?: Array<{ message?: { content?: AiMessageContent } }> };
    const content = body.choices?.[0]?.message?.content;
    const text = typeof content === "string" ? content : content?.map((part) => part.text ?? "").join("");
    if (!text) return null;
    return JSON.parse(text) as unknown;
  } catch (error) {
    console.error("Neon AI Gateway request failed:", error instanceof Error ? error.message : "invalid response");
    return null;
  }
}

async function withKeyFallback<T>(url: string, body: unknown, read: (response: Response) => Promise<T | null>, options: { timeoutMs?: number; maxAttempts?: number } = {}) {
  const keys = apiKeys();
  if (!keys.length) return null;
  const start = preferredKey % keys.length;
  for (let offset = 0; offset < Math.min(keys.length, options.maxAttempts ?? keys.length); offset += 1) {
    const index = (start + offset) % keys.length;
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": keys[index] },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(options.timeoutMs ?? 4_500),
        cache: "no-store",
      });
      if (response.ok) {
        preferredKey = index;
        return await read(response);
      }
      if (![401, 403, 404, 408, 429].includes(response.status) && response.status < 500) return null;
    } catch {
      // Try another configured key; never include credentials or provider bodies in logs.
    }
  }
  preferredKey = (start + 1) % keys.length;
  return null;
}

export async function rerankForTaste<T extends RankedCandidate>(taste: { artists: string[]; genres: string[]; liked: string[] }, candidates: T[]): Promise<T[]> {
  const bounded = candidates.slice(0, 12);
  if (bounded.length < 2 || !isAiConfigured()) return candidates;
  const gatewayRanking = await withNeonGatewayJson({
    taste,
    candidates: bounded.map((candidate, index) => ({ index, title: candidate.title, artist: candidate.artist, genre: candidate.genre ?? "unknown" })),
  }, "Rank each real song for the listener's taste. Return JSON with a scores array containing one object per candidate: index (the candidate index), score (0 to 4), confidence (0 to 1). Do not omit candidates or invent index values. A high score means a credible personal fit, not popularity.");
  if (gatewayRanking && typeof gatewayRanking === "object" && "scores" in gatewayRanking && Array.isArray(gatewayRanking.scores)) {
    const scoreByIndex = new Map<number, { score: number; confidence: number }>();
    for (const item of gatewayRanking.scores) {
      if (!item || typeof item !== "object") continue;
      const score = item as Record<string, unknown>;
      const index = Number(score.index);
      const value = Number(score.score);
      const confidence = Number(score.confidence);
      if (Number.isInteger(index) && index >= 0 && index < bounded.length && Number.isFinite(value) && Number.isFinite(confidence)) {
        scoreByIndex.set(index, { score: value, confidence });
      }
    }
    if (scoreByIndex.size) {
      const ranked = bounded.map((candidate, index) => {
        const answer = scoreByIndex.get(index);
        const modelScore = answer?.score ?? 0;
        const confidence = answer?.confidence ?? 0;
        const blended = confidence >= 0.4 && modelScore >= 0
          ? (Number(candidate.score) || 0) * 0.72 + Math.max(0, Math.min(4, modelScore)) * 25 * 0.28
          : Number(candidate.score) || 0;
        return { candidate: { ...candidate, score: Math.round(blended * 100) / 100 } as T, rank: blended, index };
      }).sort((left, right) => right.rank - left.rank || left.index - right.index).map((item) => item.candidate);
      return [...ranked, ...candidates.slice(bounded.length)];
    }
  }
  if (!apiKeys().length) return candidates;
  const questions = Object.fromEntries(bounded.map((candidate, index) => [`track_${index}`, {
    type: "score",
    instructions: `Rate this song for the listener's taste. Candidate: ${candidate.title} by ${candidate.artist}; genre: ${candidate.genre || "unknown"}. Give a high score only when it is a credible fit, not merely because it is popular.`,
    criteria: ["Poor fit", "Weak fit", "Possible fit", "Good fit", "Strong fit"],
  }]));
  const response = await withKeyFallback(
    "https://generativelanguage.googleapis.com/v1beta/decisions",
    { model: process.env.GEMINI_DECISION_MODEL || "gemini-decision-1", input: JSON.stringify(taste), questions },
    (value) => value.json() as Promise<{ answers?: Record<string, RankedAnswer> }>,
  );
  if (!response?.answers) return candidates;
  const rescored = bounded.map((candidate, index) => {
    const answer = response.answers?.[`track_${index}`];
    const modelScore = Number(answer?.expected_score_0_to_4 ?? answer?.score);
    const confidence = Number(answer?.confidence ?? 0);
    if (!Number.isFinite(modelScore) || confidence < 0.4) return { candidate, rank: Number(candidate.score) || 0, index };
    const blended = (Number(candidate.score) || 0) * 0.72 + Math.max(0, Math.min(4, modelScore)) * 25 * 0.28;
    return { candidate: { ...candidate, score: Math.round(blended * 100) / 100 } as T, rank: blended, index };
  }).sort((left, right) => right.rank - left.rank || left.index - right.index).map((item) => item.candidate);
  return [...rescored, ...candidates.slice(bounded.length)];
}

export async function nameMix(input: { artists: string[]; genres: string[]; tracks: Array<{ title: string; artist: string }> }) {
  if (!isAiConfigured() || input.tracks.length < 4) return null;
  const instructions = "Name a music playlist from these real songs. Return a short original playlist name (2 to 5 words) and one grounded sentence describing its shared mood or sound. Do not invent songs, artists, facts, or genres. Return only JSON.";
  const gatewayResponse = await withNeonGatewayJson(input, instructions);
  if (gatewayResponse && typeof gatewayResponse === "object") {
    const result = gatewayResponse as Record<string, unknown>;
    const name = typeof result.name === "string" ? result.name.trim().replace(/[\r\n<>]/g, " ").slice(0, 60) : "";
    const description = typeof result.description === "string" ? result.description.trim().replace(/[\r\n<>]/g, " ").slice(0, 160) : "";
    if (name.length >= 2 && description) return { name, description };
  }
  if (!apiKeys().length) return null;
  const response = await withKeyFallback(
    "https://generativelanguage.googleapis.com/v1beta/interactions",
    {
      model: process.env.GEMINI_TEXT_MODEL || "gemini-3.8-flash",
      input,
      instructions,
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: {
          type: "object",
          properties: { name: { type: "string" }, description: { type: "string" } },
          required: ["name", "description"],
        },
      },
    },
    (value) => value.json() as Promise<{ output_text?: string; steps?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }> }>,
  );
  if (!response) return null;
  try {
    const text = response.output_text ?? response.steps?.flatMap((step) => step.content ?? []).find((part) => part.type === "text")?.text;
    const parsed = JSON.parse(text ?? "") as { name?: unknown; description?: unknown };
    const name = typeof parsed.name === "string" ? parsed.name.trim().replace(/[\r\n<>]/g, " ").slice(0, 60) : "";
    const description = typeof parsed.description === "string" ? parsed.description.trim().replace(/[\r\n<>]/g, " ").slice(0, 160) : "";
    return name.length >= 2 && description ? { name, description } : null;
  } catch {
    return null;
  }
}

export async function generatePlaylistMix(input: { prompt: string; count: number; candidates: PlaylistCandidate[]; requestedArtist?: string }) {
  if (input.candidates.length < 4) return null;
  const candidates = input.candidates.slice(0, 100);
  const instructions = "Create a music playlist matching the listener's request from these fresh music search results. Select only track IDs from available_tracks; never invent, modify, or repeat IDs. Build a coherent mix across related artists, include the named artist when present, and use no more than two tracks per artist until the available artists are exhausted. Return a short original playlist name and one concise description grounded in these tracks. Return only valid JSON with name, description, and track_ids.";
  const inputValue = { prompt: input.prompt, requested_tracks: input.count, available_tracks: candidates.map(({ id, title, artist, genre }) => ({ id, title, artist, genre })) };
  const allowed = new Set(candidates.map((candidate) => candidate.id));
  const parseSelection = (value: unknown) => {
    if (!value || typeof value !== "object") return null;
    const parsed = value as { name?: unknown; description?: unknown; track_ids?: unknown };
    const name = typeof parsed.name === "string" ? parsed.name.trim().replace(/[\r\n<>]/g, " ").slice(0, 60) : "";
    const description = typeof parsed.description === "string" ? parsed.description.trim().replace(/[\r\n<>]/g, " ").slice(0, 160) : "";
    const trackIds = Array.isArray(parsed.track_ids)
      ? [...new Set(parsed.track_ids.filter((id): id is string => typeof id === "string" && allowed.has(id)))].slice(0, input.count)
      : [];
    return name.length >= 2 && description && trackIds.length >= 4 ? {
      name: input.requestedArtist ? `${input.requestedArtist} & Friends` : name,
      description: input.requestedArtist ? `Freshly searched songs from ${input.requestedArtist} and related artists.` : description,
      trackIds,
      curation: "ai" as const,
    } : null;
  };
  if (isAiConfigured()) {
    const gatewayResponse = await withNeonGatewayJson(inputValue, instructions, 3_000);
    const gatewaySelection = parseSelection(gatewayResponse);
    if (gatewaySelection) return gatewaySelection;
    const generated = await withKeyFallback(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(process.env.GEMINI_TEXT_MODEL || "gemini-3-flash")}:generateContent`,
      {
        contents: [{ role: "user", parts: [{ text: `${instructions}\n\nPlaylist request and available tracks:\n${JSON.stringify(inputValue)}` }] }],
        generationConfig: { responseMimeType: "application/json" },
      },
      async (value) => {
        const body = await value.json() as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
        const text = body.candidates?.flatMap((candidate) => candidate.content?.parts ?? []).map((part) => part.text ?? "").join("");
        if (!text) return null;
        try { return JSON.parse(text) as unknown; } catch { return null; }
      },
      { timeoutMs: 3_000, maxAttempts: 1 },
    );
    const selection = parseSelection(generated);
    if (selection) return selection;
  }

  // Keep playlist creation useful when model credentials or credits are unavailable.
  // Candidates are from fresh music searches and the result is diversified after selection.
  const words = input.prompt.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").match(/[\p{L}\p{N}]+/gu) ?? [];
  const stop = new Set(["make", "me", "a", "an", "the", "for", "with", "some", "playlist", "songs", "song", "music", "my", "to", "of", "and", "in", "on"]);
  const tokens = [...new Set(words.filter((word) => word.length > 2 && !stop.has(word)))];
  const scored = candidates.map((candidate, index) => {
    const text = `${candidate.title} ${candidate.artist} ${candidate.genre ?? ""}`.toLowerCase();
    const match = tokens.reduce((total, token) => total + (text.includes(token) ? 18 : 0), 0);
    return { candidate, index, score: (Number(candidate.score) || 0) + match };
  }).sort((a, b) => b.score - a.score || a.index - b.index);
  const chosen: typeof scored = [];
  const artists = new Set<string>();
  for (const item of scored) {
    const artist = item.candidate.artist.toLowerCase();
    if (artists.has(artist)) continue;
    chosen.push(item); artists.add(artist);
    if (chosen.length >= input.count) break;
  }
  if (chosen.length < Math.min(4, input.count)) {
    for (const item of scored) {
      if (!chosen.some((selected) => selected.candidate.id === item.candidate.id)) chosen.push(item);
      if (chosen.length >= Math.min(input.count, candidates.length)) break;
    }
  }
  const name = input.requestedArtist ? `${input.requestedArtist} & Friends` : input.prompt.trim().replace(/[.!?]+$/g, "").replace(/\s+/g, " ").slice(0, 54);
  return {
    name: name.length >= 2 ? name[0].toUpperCase() + name.slice(1) : "Your personal mix",
    description: input.requestedArtist
      ? `Freshly searched songs from ${input.requestedArtist} and related artists.`
      : "Built from fresh music searches and balanced across artists.",
    trackIds: chosen.slice(0, input.count).map(({ candidate }) => candidate.id),
    curation: "search-fallback" as const,
  };
}
