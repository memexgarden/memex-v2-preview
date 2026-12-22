import type { BookProviderMatchConfidence } from "../types";
import {
  escapeRegExp,
  getAuthorMatchingVariants,
  getOpenLibrarySearchText,
  normalizeCompactUnicodeSearchText,
  normalizeOpenLibraryQueryText,
  normalizeSearchText,
  normalizeUnicodeSearchText,
  stripSubtitle,
} from "./matching";

export type OpenLibraryTitleMatchKind =
  "exact" | "subtitle" | "expanded" | "meaningful_tokens" | "contains";

export type OpenLibraryTitleMatch = {
  confidence: BookProviderMatchConfidence;
  kind: OpenLibraryTitleMatchKind;
};
const TITLE_FILLER_TOKENS = new Set([
  "a",
  "an",
  "and",
  "by",
  "book",
  "edition",
  "for",
  "from",
  "in",
  "of",
  "on",
  "or",
  "part",
  "the",
  "to",
  "vol",
  "volume",
  "with",
  "without",
]);

function getTitleSearchQuery(value: string): string {
  return getOpenLibrarySearchText(value);
}

export function getFallbackTitleSearchQueries(params: {
  title: string;
  authors: string[];
}): string[] {
  const titleSearchQuery = getTitleSearchQuery(params.title);
  const mainTitleSearchQuery = getTitleSearchQuery(stripSubtitle(params.title));
  const reducedTitleSearchQuery = removeAuthorBylineFromTitleSearchQuery({
    titleSearchQuery,
    authors: params.authors,
  });
  const reducedMainTitleSearchQuery = removeAuthorBylineFromTitleSearchQuery({
    titleSearchQuery: mainTitleSearchQuery,
    authors: params.authors,
  });

  return [
    ...new Set([
      titleSearchQuery,
      reducedTitleSearchQuery,
      mainTitleSearchQuery,
      reducedMainTitleSearchQuery,
    ]),
  ].filter(Boolean);
}

function removeAuthorBylineFromTitleSearchQuery(params: {
  titleSearchQuery: string;
  authors: string[];
}): string {
  return params.authors
    .flatMap(getAuthorMatchingVariants)
    .reduce((titleSearchQuery, authorVariant) => {
      const authorPattern = authorVariant
        .split(/\s+/)
        .filter(Boolean)
        .map(escapeRegExp)
        .join("\\s+");
      if (!authorPattern) {
        return titleSearchQuery;
      }

      return titleSearchQuery.replace(
        new RegExp(`\\bby\\s+${authorPattern}\\b`, "i"),
        " ",
      );
    }, params.titleSearchQuery)
    .replace(/\s+/g, " ")
    .trim();
}

export function removeTrailingAuthorSuffixFromTitle(params: {
  title: string;
  authors: unknown;
}): string {
  let title = params.title;
  const authors = Array.isArray(params.authors)
    ? params.authors
        .filter((author): author is string => typeof author === "string")
        .map((author) => author.trim())
        .filter(Boolean)
    : [];

  for (const author of [...authors].sort(
    (left, right) => right.length - left.length,
  )) {
    title = title.replace(
      new RegExp(`\\s*[-–—]\\s*${escapeRegExp(author)}\\s*$`, "i"),
      "",
    );
  }

  const normalizedAuthorSuffixes = new Set(
    authors.flatMap(getAuthorMatchingVariants).map(normalizeSearchText),
  );
  const trailingDashSuffix = title.match(
    /^(?<title>.+?)\s*[-–—]\s*(?<suffix>.+?)\s*$/u,
  );
  if (
    trailingDashSuffix?.groups?.title &&
    normalizedAuthorSuffixes.has(
      normalizeSearchText(trailingDashSuffix.groups.suffix),
    )
  ) {
    title = trailingDashSuffix.groups.title;
  }

  return normalizeOpenLibraryQueryText(title);
}

function getMeaningfulTitleTokens(value: string): string[] {
  return normalizeUnicodeSearchText(value)
    .split(/\s+/)
    .filter(
      (token) =>
        token.length > 1 &&
        !/^\d+$/.test(token) &&
        !TITLE_FILLER_TOKENS.has(token),
    );
}

function getMeaningfulTitleTokenMatch(params: {
  incomingTitle: string;
  candidateTitle: string;
}): OpenLibraryTitleMatch | null {
  const compactIncomingTitle = normalizeCompactUnicodeSearchText(
    params.incomingTitle,
  );
  const compactCandidateTitle = normalizeCompactUnicodeSearchText(
    params.candidateTitle,
  );
  if (
    compactIncomingTitle.length >= 12 &&
    compactIncomingTitle === compactCandidateTitle
  ) {
    return { confidence: "high", kind: "meaningful_tokens" };
  }

  const incomingTokens = new Set(
    getMeaningfulTitleTokens(params.incomingTitle),
  );
  const candidateTokens = new Set(
    getMeaningfulTitleTokens(params.candidateTitle),
  );
  if (incomingTokens.size < 3 || candidateTokens.size < 3) {
    return null;
  }

  const commonTokenCount = [...incomingTokens].filter((token) =>
    candidateTokens.has(token),
  ).length;
  const incomingCoverage = commonTokenCount / incomingTokens.size;
  if (commonTokenCount >= 3 && incomingCoverage === 1) {
    return { confidence: "high", kind: "meaningful_tokens" };
  }

  return null;
}

export function getOpenLibraryTitleMatch(params: {
  incomingTitle: string;
  candidateTitle: string;
}): OpenLibraryTitleMatch | null {
  const incomingTitle = normalizeUnicodeSearchText(params.incomingTitle);
  const candidateTitle = normalizeUnicodeSearchText(params.candidateTitle);
  if (!incomingTitle || !candidateTitle) {
    return null;
  }

  if (incomingTitle === candidateTitle) {
    return { confidence: "high", kind: "exact" };
  }

  const incomingBaseTitle = normalizeUnicodeSearchText(
    stripSubtitle(params.incomingTitle),
  );
  if (
    incomingBaseTitle &&
    incomingBaseTitle ===
      normalizeUnicodeSearchText(stripSubtitle(params.candidateTitle))
  ) {
    return { confidence: "medium", kind: "subtitle" };
  }

  if (
    candidateTitle.startsWith(`${incomingTitle} `) &&
    candidateTitle.slice(incomingTitle.length).trim().split(/\s+/).length >= 2
  ) {
    return { confidence: "high", kind: "expanded" };
  }

  const meaningfulTokenMatch = getMeaningfulTitleTokenMatch(params);
  if (meaningfulTokenMatch) {
    return meaningfulTokenMatch;
  }

  if (
    incomingTitle.length >= 12 &&
    candidateTitle.length >= 12 &&
    (incomingTitle.includes(candidateTitle) ||
      candidateTitle.includes(incomingTitle))
  ) {
    return { confidence: "low", kind: "contains" };
  }

  return null;
}

export function getOpenLibraryTitleConfidence(params: {
  incomingTitle: string;
  candidateTitle: string;
}): BookProviderMatchConfidence | null {
  return getOpenLibraryTitleMatch(params)?.confidence ?? null;
}
