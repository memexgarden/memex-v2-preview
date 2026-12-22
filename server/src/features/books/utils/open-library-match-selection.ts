import { normalizeBookIsbns } from "@app/common/features/books/identity";
import type {
  OpenLibraryDoc,
  OpenLibraryEditionDoc,
} from "../services/google-books-service";
import type { BookProviderMatchConfidence } from "../types";
import {
  normalizeSearchText,
  toTrimmedString,
  type AuthorMatchStrength,
} from "./matching";
import type { OpenLibraryTitleAuthorMatch } from "./books-helpers";
import {
  extractOpenLibraryIsbn13Values,
  getOpenLibraryEditionKey,
  normalizeBookIsbn10Values,
} from "./open-library-metadata";
import {
  type OpenLibraryTitleMatch,
  type OpenLibraryTitleMatchKind,
  getOpenLibraryTitleConfidence,
  getOpenLibraryTitleMatch,
} from "./open-library-title-match";
import { hasMatchingOpenLibraryAuthor } from "./open-library-author-match";

function getOpenLibraryMatchReason(
  confidence: BookProviderMatchConfidence,
): string {
  if (confidence === "high") {
    return "title_author";
  }
  if (confidence === "medium") {
    return "title_author_partial";
  }
  return "title_author_low_confidence";
}

function getOpenLibraryEditionScore(edition?: OpenLibraryEditionDoc): number {
  if (!edition) {
    return 0;
  }

  return (
    normalizeBookIsbns(edition.isbn ?? []).length * 8 +
    normalizeBookIsbn10Values(edition.isbn ?? []).length * 4 +
    (typeof edition.cover_i === "number" && edition.cover_i > 0 ? 18 : 0) +
    (edition.publisher?.length ?? 0) * 3 +
    (edition.language?.length ?? 0) * 3 +
    (typeof edition.number_of_pages === "number" && edition.number_of_pages > 0
      ? 8
      : 0) +
    (toTrimmedString(edition.subtitle) ? 8 : 0) +
    (toTrimmedString(edition.full_title) ? 4 : 0)
  );
}

function getOpenLibraryDocScore(params: {
  doc: OpenLibraryDoc;
  edition?: OpenLibraryEditionDoc;
}): number {
  return (
    extractOpenLibraryIsbn13Values(params.doc).length * 8 +
    normalizeBookIsbn10Values(params.doc.isbn ?? []).length * 4 +
    (typeof params.doc.cover_i === "number" && params.doc.cover_i > 0
      ? 16
      : 0) +
    (params.doc.edition_key?.length ?? 0) * 4 +
    (params.doc.publisher?.length ?? 0) * 2 +
    (params.doc.subject?.length ?? 0) +
    (params.doc.language?.length ?? 0) * 3 +
    (typeof params.doc.number_of_pages_median === "number" &&
    params.doc.number_of_pages_median > 0
      ? 6
      : 0) +
    getOpenLibraryEditionScore(params.edition)
  );
}

function hasLowQualityPublisher(params: {
  doc: OpenLibraryDoc;
  edition?: OpenLibraryEditionDoc;
}): boolean {
  return (params.edition?.publisher ?? params.doc.publisher ?? [])
    .map((publisher) => normalizeSearchText(publisher))
    .some(
      (publisher) =>
        publisher === "imprint unknown" ||
        publisher === "n a" ||
        publisher === "na",
    );
}

function chooseRichestOpenLibraryDoc(docs: OpenLibraryDoc[]): OpenLibraryDoc {
  const [richestDoc] = [...docs].sort(
    (left, right) =>
      getOpenLibraryDocScore({ doc: right }) -
      getOpenLibraryDocScore({ doc: left }),
  );
  if (!richestDoc) {
    throw new Error("Cannot choose an OpenLibrary doc from an empty list");
  }

  return richestDoc;
}

function getSharedOpenLibraryIsbns(docs: OpenLibraryDoc[]): string[] {
  const isbnSets = docs.map(
    (doc) => new Set(normalizeBookIsbns(doc.isbn ?? [])),
  );
  if (isbnSets.length === 0 || isbnSets.some((set) => set.size === 0)) {
    return [];
  }

  const [firstSet, ...remainingSets] = isbnSets;
  return [...firstSet].filter((isbn) =>
    remainingSets.every((set) => set.has(isbn)),
  );
}

function selectDuplicateOpenLibraryMatch(
  docs: OpenLibraryDoc[],
): OpenLibraryDoc | null {
  if (docs.length < 2 || getSharedOpenLibraryIsbns(docs).length === 0) {
    return null;
  }

  return chooseRichestOpenLibraryDoc(docs);
}

export function getTitleAuthorMatchesFromDocs(params: {
  title: string;
  incomingAuthors: string[];
  resolvedAuthorKeys: Set<string>;
  docs: OpenLibraryDoc[];
}): OpenLibraryTitleAuthorMatch[] {
  return params.docs
    .map((doc) => {
      const workTitleConfidence = getOpenLibraryTitleConfidence({
        incomingTitle: params.title,
        candidateTitle: doc.title ?? "",
      });
      const authorMatchStrength = hasMatchingOpenLibraryAuthor({
        incomingAuthors: params.incomingAuthors,
        candidateAuthors: doc.author_name ?? [],
        candidateAuthorKeys: doc.author_key ?? [],
        resolvedAuthorKeys: params.resolvedAuthorKeys,
      });
      if (!authorMatchStrength) {
        return null;
      }

      const titleMatch = getBestTitleMatchForDoc({
        title: params.title,
        doc,
        workTitleConfidence,
      });
      return titleMatch
        ? {
            ...titleMatch,
            authorMatchStrength,
          }
        : null;
    })
    .filter((match): match is OpenLibraryTitleAuthorMatch => match != null);
}

function getBestTitleMatchForDoc(params: {
  title: string;
  doc: OpenLibraryDoc;
  workTitleConfidence: BookProviderMatchConfidence | null;
}): {
  doc: OpenLibraryDoc;
  edition?: OpenLibraryEditionDoc;
  confidence: BookProviderMatchConfidence;
  editionSpecific: boolean;
  requiresFallbackRanking: boolean;
} | null {
  const editionMatches =
    params.doc.editions?.docs
      ?.map((edition) => {
        const candidates = [
          edition.title,
          edition.subtitle,
          edition.full_title,
          edition.title && edition.subtitle
            ? `${edition.title} ${edition.subtitle}`
            : undefined,
        ].filter(
          (value): value is string =>
            typeof value === "string" && Boolean(value.trim()),
        );
        const titleMatch = candidates
          .map((candidateTitle) =>
            getOpenLibraryTitleMatch({
              incomingTitle: params.title,
              candidateTitle,
            }),
          )
          .filter((value): value is OpenLibraryTitleMatch => value != null)
          .sort(
            (left, right) =>
              getConfidenceRank(right.confidence) -
                getConfidenceRank(left.confidence) ||
              getTitleMatchKindRank(right.kind) -
                getTitleMatchKindRank(left.kind),
          )[0];

        return titleMatch
          ? {
              doc: params.doc,
              edition,
              confidence: titleMatch.confidence,
              editionSpecific: true,
              requiresFallbackRanking: titleMatch.kind === "meaningful_tokens",
            }
          : null;
      })
      .filter(
        (
          match,
        ): match is {
          doc: OpenLibraryDoc;
          edition: OpenLibraryEditionDoc;
          confidence: BookProviderMatchConfidence;
          editionSpecific: true;
          requiresFallbackRanking: boolean;
        } => match != null,
      ) ?? [];

  const [bestEditionMatch] = [...editionMatches].sort(
    (left, right) =>
      getConfidenceRank(right.confidence) -
        getConfidenceRank(left.confidence) ||
      getOpenLibraryDocScore({
        doc: right.doc,
        edition: right.edition,
      }) -
        getOpenLibraryDocScore({
          doc: left.doc,
          edition: left.edition,
        }),
  );

  if (
    bestEditionMatch &&
    (!params.workTitleConfidence ||
      getConfidenceRank(bestEditionMatch.confidence) >=
        getConfidenceRank(params.workTitleConfidence))
  ) {
    return bestEditionMatch;
  }

  if (!params.workTitleConfidence) {
    return null;
  }

  return {
    doc: params.doc,
    confidence: params.workTitleConfidence,
    editionSpecific: false,
    requiresFallbackRanking: false,
  };
}

export function selectTitleAuthorMatch(
  matches: OpenLibraryTitleAuthorMatch[],
): {
  doc: OpenLibraryDoc;
  edition?: OpenLibraryEditionDoc;
  confidence: BookProviderMatchConfidence;
  reason: string;
  requiresFallbackRanking: boolean;
  authorMatchStrength: AuthorMatchStrength;
} | null {
  const uniqueMatches = dedupeTitleAuthorMatches(matches);
  for (const confidence of ["high", "medium", "low"] as const) {
    const confidenceMatches = uniqueMatches.filter(
      (match) => match.confidence === confidence,
    );
    if (confidenceMatches.length === 1) {
      const [match] = confidenceMatches;
      const selectedConfidence =
        match.authorMatchStrength === "key" ? "medium" : match.confidence;
      return {
        doc: match.doc,
        edition: match.edition,
        confidence: selectedConfidence,
        reason:
          match.editionSpecific && match.authorMatchStrength === "key"
            ? "title_author_edition"
            : getOpenLibraryMatchReason(selectedConfidence),
        requiresFallbackRanking: match.requiresFallbackRanking,
        authorMatchStrength: match.authorMatchStrength,
      };
    }

    const duplicateDoc = selectDuplicateOpenLibraryMatch(
      confidenceMatches.map((match) => match.doc),
    );
    if (duplicateDoc) {
      return {
        doc: duplicateDoc,
        confidence: "medium",
        reason: "title_author_duplicate_isbn",
        requiresFallbackRanking: false,
        authorMatchStrength: "exact",
      };
    }

    const selectedScoredMatch =
      selectHighestScoredTitleAuthorMatch(confidenceMatches);
    if (selectedScoredMatch) {
      return {
        doc: selectedScoredMatch.doc,
        edition: selectedScoredMatch.edition,
        confidence:
          selectedScoredMatch.authorMatchStrength === "key"
            ? "medium"
            : selectedScoredMatch.confidence,
        reason: selectedScoredMatch.editionSpecific
          ? "title_author_edition"
          : getOpenLibraryMatchReason(selectedScoredMatch.confidence),
        requiresFallbackRanking: selectedScoredMatch.requiresFallbackRanking,
        authorMatchStrength: selectedScoredMatch.authorMatchStrength,
      };
    }
  }

  return null;
}

function dedupeTitleAuthorMatches(
  matches: OpenLibraryTitleAuthorMatch[],
): OpenLibraryTitleAuthorMatch[] {
  const matchesByKey = new Map<string, OpenLibraryTitleAuthorMatch>();
  for (const match of matches) {
    const matchKey = `${match.doc.key ?? ""}|${
      getOpenLibraryEditionKey({
        doc: match.doc,
        edition: match.edition,
      }) ?? ""
    }`;
    const existingMatch = matchesByKey.get(matchKey);
    if (
      !existingMatch ||
      getTitleAuthorMatchScore(match) > getTitleAuthorMatchScore(existingMatch)
    ) {
      matchesByKey.set(matchKey, match);
    }
  }

  return [...matchesByKey.values()];
}

function selectHighestScoredTitleAuthorMatch(
  matches: OpenLibraryTitleAuthorMatch[],
): OpenLibraryTitleAuthorMatch | null {
  if (matches.length === 0) {
    return null;
  }

  const [bestMatch, secondBestMatch] = [...matches].sort(
    (left, right) =>
      getTitleAuthorMatchScore(right) - getTitleAuthorMatchScore(left),
  );
  if (
    !bestMatch ||
    (secondBestMatch &&
      getTitleAuthorMatchScore(bestMatch) -
        getTitleAuthorMatchScore(secondBestMatch) <=
        5)
  ) {
    return null;
  }

  return bestMatch;
}

function getTitleAuthorMatchScore(match: OpenLibraryTitleAuthorMatch): number {
  const titleScore =
    getConfidenceRank(match.confidence) * 1_000 +
    (match.editionSpecific ? 25 : 0);
  const authorScore =
    {
      key: 100,
      exact: 80,
      reordered: 40,
      middle_name: 40,
      initials: 40,
      weak: 10,
    }[match.authorMatchStrength] ?? 0;
  const firstPublishYearScore =
    typeof match.doc.first_publish_year === "number"
      ? Math.max(0, 2030 - match.doc.first_publish_year) / 2
      : 0;

  return (
    titleScore +
    authorScore +
    firstPublishYearScore +
    getOpenLibraryDocScore({
      doc: match.doc,
      edition: match.edition,
    }) -
    (hasLowQualityPublisher({
      doc: match.doc,
      edition: match.edition,
    })
      ? 40
      : 0)
  );
}

function getConfidenceRank(confidence: BookProviderMatchConfidence): number {
  return confidence === "high" ? 3 : confidence === "medium" ? 2 : 1;
}

function getTitleMatchKindRank(kind: OpenLibraryTitleMatchKind): number {
  return {
    exact: 5,
    subtitle: 4,
    expanded: 3,
    meaningful_tokens: 2,
    contains: 1,
  }[kind];
}
