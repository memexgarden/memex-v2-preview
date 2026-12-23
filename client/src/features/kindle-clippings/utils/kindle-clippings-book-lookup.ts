import type {
  KindleClippingBookCandidate,
  KindleClippingBookMetadata,
} from "@app/common/features/kindle-clippings/types";

function normalizeBookLookupValue(value: string): string {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

export function getBookLookupKey(book: KindleClippingBookCandidate): string {
  return JSON.stringify({
    title: normalizeBookLookupValue(book.title),
    authors: (book.authors ?? []).map(normalizeBookLookupValue),
  });
}

export function getUniqueBookLookupCandidates(
  books: KindleClippingBookCandidate[],
): KindleClippingBookCandidate[] {
  const byLookupKey = new Map<string, KindleClippingBookCandidate>();
  books.forEach((book) => {
    const lookupKey = getBookLookupKey(book);
    if (!byLookupKey.has(lookupKey)) {
      byLookupKey.set(lookupKey, book);
    }
  });
  return [...byLookupKey.values()];
}

export function toCandidateMetadata(params: {
  candidate: KindleClippingBookCandidate;
  metadata?: KindleClippingBookMetadata;
}): KindleClippingBookMetadata {
  if (!params.metadata) {
    return params.candidate;
  }

  return {
    ...params.metadata,
    clientBookKey: params.candidate.clientBookKey,
  };
}
