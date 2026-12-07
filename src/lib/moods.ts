export type MoodSuggestion = { name: string; query: string; detail: string; tone: string; icon: string };

function timeLabel(hour: number) {
  if (hour >= 22 || hour < 5) return "After hours";
  if (hour < 11) return "Slow morning";
  if (hour < 16) return "Midday";
  if (hour < 20) return "Golden hour";
  return "Tonight";
}

export function buildMoods(terms: string[], artists: string[], hour: number): MoodSuggestion[] {
  const context = timeLabel(hour);
  const unique = [...new Set(terms.map((term) => term.trim()).filter(Boolean))].slice(0, 4);
  return unique.map((term, index) => {
    const artist = artists[index % Math.max(artists.length, 1)];
    const titleTerm = term.replace(/\b\w/g, (letter) => letter.toUpperCase());
    return {
      name: artist && index === 0 ? `${context} · ${artist} & ${titleTerm}` : `${context} · ${titleTerm}`,
      query: artist && index === 0 ? `${term} ${artist} songs` : `${term} songs`,
      detail: `Shaped by ${artist ? `your plays of ${artist} and ` : ""}${term}`,
      tone: ["mood-rose", "mood-blue", "mood-violet", "mood-amber"][index % 4],
      icon: ["◷", "♫", "✦", "◌"][index % 4],
    };
  });
}
