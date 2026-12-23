/**
 * The pattern of the search terms in `query`, one capture group around all of
 * them, or null when no term is long enough. The editor's decorations and
 * static content (`ui/static-document-content.tsx`) mark the same matches with it.
 */
export const getSearchHighlightPattern = ({
  query,
  literal,
}: {
  query: string | undefined;
  literal: boolean;
}): RegExp | null => {
  if (!query || !query.trim()) return null;

  const trimmedQuery = literal ? query.trim() : query.trim().toLowerCase();
  let terms: string[] = [];

  if (literal) {
    terms = [trimmedQuery];
  } else if (
    trimmedQuery.startsWith('"') &&
    !trimmedQuery.slice(1).includes('"')
  ) {
    terms = [trimmedQuery.slice(1)].filter((term) => term.length > 2);
  } else {
    const exactMatchRegex = /"([^"]+)"/g;
    const exactMatches = [...trimmedQuery.matchAll(exactMatchRegex)].map(
      (m) => m[1],
    );
    const queryWithoutExact = trimmedQuery.replace(exactMatchRegex, "");
    const otherTerms = queryWithoutExact
      .split(/\s+/)
      .filter((term) => term.length > 2);
    terms = [...exactMatches, ...otherTerms].filter(Boolean);
  }

  if (terms.length === 0) return null;

  const escapedTerms = terms.map((term) =>
    term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
  );
  return new RegExp(`(${escapedTerms.join("|")})`, literal ? "giu" : "gi");
};
