/** Words of a text that carry meaning, in lower case, for a simple comparison. */
const COMMON_WORDS = new Set(
  "about and are for from how into its not of on that the their this to was what when where which who why with you your".split(
    " ",
  ),
);

export function words(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((word) => word.length > 1 && !COMMON_WORDS.has(word))
    .map((word) => (word.length > 3 ? word.replace(/(?:es|s)$/, "") : word));
}

/** The share of the words of the query that the text has, from 0 to 1. */
export function overlap(query: string, text: string): number {
  const wanted = new Set(words(query));
  if (wanted.size === 0) return 0;
  const found = new Set(words(text));
  return [...wanted].filter((word) => found.has(word)).length / wanted.size;
}

/** The first characters of a text on one line, cut at a word. */
export function firstWords(text: string, length: number): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (line.length <= length) return line;
  return line.slice(0, line.lastIndexOf(" ", length) + 1 || length).trim();
}
