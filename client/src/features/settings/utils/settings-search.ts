type SearchableText = string | null | undefined | SearchableText[];
function flattenSearchableText(text: SearchableText): string[] {
  if (Array.isArray(text)) {
    return text.flatMap(flattenSearchableText);
  }
  return text ? [text] : [];
}
export function getSettingsSearchTerms(query?: string): string[] {
  return (query ?? "")
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .filter((term) => term.length > 0);
}
export function getSettingsSearchMatchScore(
  text: SearchableText,
  query?: string,
): number {
  const terms = getSettingsSearchTerms(query);
  if (terms.length === 0) {
    return 0;
  }
  const lowerTexts = flattenSearchableText(text).map((value) =>
    value.toLowerCase(),
  );
  return terms.filter((term) =>
    lowerTexts.some((lowerText) => lowerText.includes(term)),
  ).length;
}
export function matchesSettingsSearch(
  text: SearchableText,
  query?: string,
): boolean {
  const terms = getSettingsSearchTerms(query);
  if (terms.length === 0) {
    return true;
  }
  return getSettingsSearchMatchScore(text, query) > 0;
}
