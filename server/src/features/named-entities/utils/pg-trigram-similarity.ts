const ASCII_TRIGRAM_ALPHABET = " 0123456789abcdefghijklmnopqrstuvwxyz";
const ASCII_TRIGRAM_INDEX = new Map<string, number>(
  [...ASCII_TRIGRAM_ALPHABET].map((char, idx) => [char, idx]),
);
const NON_ASCII_INDEX_OFFSET = 65_536;
const NON_ASCII_INDEX_SPACE = 2_000_000_000;

/**
 * Splits lowercase text into Unicode alphanumeric words. Pads each word with
 * two leading spaces and one trailing space, then collects unique slices of
 * three UTF-16 code units.
 */
function extractPgTrigrams(text: string): string[] {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const trigrams = new Set<string>();
  for (const word of words) {
    const padded = `  ${word} `;
    for (let i = 0; i <= padded.length - 3; i += 1) {
      trigrams.add(padded.slice(i, i + 3));
    }
  }
  return [...trigrams];
}

/**
 * Computes exact PostgreSQL `extensions.similarity(a, b)` (trigram Jaccard similarity).
 */
export function computePgTrgmSimilarity(a: string, b: string): number {
  const trigramsA = extractPgTrigrams(a);
  const trigramsB = extractPgTrigrams(b);
  if (trigramsA.length === 0 || trigramsB.length === 0) {
    return 0;
  }
  const setB = new Set(trigramsB);
  let intersection = 0;
  for (const trigram of trigramsA) {
    if (setB.has(trigram)) {
      intersection += 1;
    }
  }
  const union = trigramsA.length + trigramsB.length - intersection;
  return union === 0 ? 0 : intersection / union;
}

function fnv1a32(value: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function pgTrigramToIndex(trigram: string): number {
  const c0 = ASCII_TRIGRAM_INDEX.get(trigram[0] ?? "");
  const c1 = ASCII_TRIGRAM_INDEX.get(trigram[1] ?? "");
  const c2 = ASCII_TRIGRAM_INDEX.get(trigram[2] ?? "");
  if (c0 !== undefined && c1 !== undefined && c2 !== undefined) {
    return (c0 * 37 + c1) * 37 + c2;
  }
  return NON_ASCII_INDEX_OFFSET + (fnv1a32(trigram) % NON_ASCII_INDEX_SPACE);
}

/**
 * Encodes a string's `pg_trgm` trigrams into an L2-normalized Qdrant sparse vector.
 * Dot product between two such vectors equals their cosine similarity.
 */
export function buildPgTrgmSparseVector(text: string): {
  indices: number[];
  values: number[];
} {
  const trigrams = extractPgTrigrams(text);
  if (trigrams.length === 0) {
    return { indices: [], values: [] };
  }
  const uniqueIndices = [...new Set(trigrams.map(pgTrigramToIndex))].sort(
    (a, b) => a - b,
  );
  const weight = 1 / Math.sqrt(uniqueIndices.length);
  return {
    indices: uniqueIndices,
    values: uniqueIndices.map(() => weight),
  };
}
