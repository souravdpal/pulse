export type RepeatMode = "off" | "all" | "one";

/** Returns the next queue index, or null when a queue should stop. */
export function nextQueueIndex(
  index: number,
  length: number,
  shuffle: boolean,
  repeat: RepeatMode,
  random: () => number = Math.random,
): number | null {
  if (length <= 0) return null;
  if (repeat === "one") return index;
  if (shuffle && length > 1) {
    const choices = Array.from({ length }, (_, candidate) => candidate).filter((candidate) => candidate !== index);
    return choices[Math.min(choices.length - 1, Math.floor(random() * choices.length))];
  }
  if (index + 1 < length) return index + 1;
  return repeat === "all" ? 0 : null;
}

export function previousQueueIndex(index: number, position: number, length: number) {
  if (length <= 0) return { index: -1, restartCurrent: false };
  if (position > 3) return { index, restartCurrent: true };
  return { index: Math.max(0, index - 1), restartCurrent: false };
}
