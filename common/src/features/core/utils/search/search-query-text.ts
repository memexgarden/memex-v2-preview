import type { SearchQueryTextMatchMode } from "@app/common/features/search/types";

export function preprocessSearchQuery(query: string): string {
  return query
    .replace(/[^\p{L}\p{M}\p{N}\s"']/gu, " ")
    .trim()
    .split(/\s+/)
    .filter((term) => term.length > 0)
    .join(" ");
}

export function formatWebsearchOperand(value: string): string {
  return /\s/.test(value) ? `"${value}"` : value;
}

export function tokenizeQuery(
  query: string,
): { term: string; quoted: boolean }[] {
  const terms: { term: string; quoted: boolean }[] = [];
  const regex = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match;
  while ((match = regex.exec(query)) !== null) {
    if (match[1] !== undefined && match[1].length > 0) {
      terms.push({ term: match[1], quoted: true });
    } else if (match[2] !== undefined && match[2].length > 0) {
      terms.push({ term: match[2], quoted: true });
    } else if (match[3] !== undefined && match[3].length > 0) {
      const term = match[3].replace(/^["']|["']$/g, "");
      if (term.length > 0) {
        terms.push({ term, quoted: false });
      }
    }
  }
  return terms;
}

export function buildSearchQueryText(
  query: string,
  matchMode: SearchQueryTextMatchMode = "OR",
): string {
  if (matchMode === "WEBSEARCH") {
    return query.trim();
  }

  if (matchMode === "AND") {
    return preprocessSearchQuery(query);
  }

  return tokenizeQuery(preprocessSearchQuery(query))
    .map(({ term }) => formatWebsearchOperand(term))
    .join(" OR ");
}
