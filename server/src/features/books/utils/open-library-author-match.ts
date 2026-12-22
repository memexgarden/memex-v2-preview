import type { OpenLibraryAuthorDoc } from "../services/google-books-service";
import {
  getAuthorMatchingVariants,
  getAuthorNameMatchStrength,
  getStrongestAuthorMatch,
  normalizeSearchText,
  stripSubtitle,
  type AuthorMatchStrength,
} from "./matching";

export function isDomainLikeAuthor(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  if (!normalized) {
    return false;
  }

  if (normalized.includes("://")) {
    return true;
  }

  return /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}(?:\/|$)/.test(normalized);
}

export function getFirstSearchableAuthor(values: unknown): string | undefined {
  return Array.isArray(values)
    ? values.find(
        (value): value is string =>
          typeof value === "string" &&
          Boolean(value.trim()) &&
          !isDomainLikeAuthor(value),
      )
    : undefined;
}

function hasMatchingAuthor(params: {
  incomingAuthors: string[];
  candidateAuthors: string[];
}): AuthorMatchStrength | null {
  if (params.incomingAuthors.length === 0) {
    return null;
  }

  return getStrongestAuthorMatch(
    params.incomingAuthors.flatMap(getAuthorMatchingVariants),
    params.candidateAuthors,
  );
}

export function normalizeOpenLibraryAuthorKey(value: string): string {
  return value.trim().replace(/^\/?authors\//, "");
}

export function hasMatchingOpenLibraryAuthor(params: {
  incomingAuthors: string[];
  candidateAuthors: string[];
  candidateAuthorKeys: string[];
  resolvedAuthorKeys: Set<string>;
}): AuthorMatchStrength | null {
  if (
    params.candidateAuthorKeys.some((authorKey) =>
      params.resolvedAuthorKeys.has(normalizeOpenLibraryAuthorKey(authorKey)),
    )
  ) {
    return "key";
  }

  return hasMatchingAuthor({
    incomingAuthors: params.incomingAuthors,
    candidateAuthors: params.candidateAuthors,
  });
}

function getOpenLibraryAuthorNameScore(params: {
  incomingAuthor: string;
  candidateName: string;
}): number | null {
  const strength = getAuthorNameMatchStrength({
    incomingAuthor: params.incomingAuthor,
    candidateAuthor: params.candidateName,
  });
  if (!strength) {
    return null;
  }

  return {
    key: 55,
    exact: 50,
    reordered: 48,
    middle_name: 44,
    initials: 40,
    weak: 25,
  }[strength];
}

export function getOpenLibraryAuthorScore(params: {
  author: string;
  title: string;
  doc: OpenLibraryAuthorDoc;
}): number | null {
  const nameCandidates = [
    params.doc.name,
    ...(params.doc.alternate_names ?? []),
  ].filter(
    (value): value is string =>
      typeof value === "string" && Boolean(value.trim()),
  );
  const bestNameScore = nameCandidates
    .map((candidateName) =>
      getOpenLibraryAuthorNameScore({
        incomingAuthor: params.author,
        candidateName,
      }),
    )
    .filter((score): score is number => score != null)
    .sort((left, right) => right - left)[0];
  if (typeof bestNameScore !== "number") {
    return null;
  }

  const workCount =
    typeof params.doc.work_count === "number" && params.doc.work_count > 0
      ? params.doc.work_count
      : 0;
  const workCountScore = Math.min(30, Math.log10(workCount + 1) * 8);
  const normalizedTitle = normalizeSearchText(stripSubtitle(params.title));
  const normalizedTopWork = normalizeSearchText(params.doc.top_work ?? "");
  const topWorkScore =
    normalizedTitle &&
    normalizedTopWork &&
    (normalizedTitle === normalizedTopWork ||
      normalizedTitle.includes(normalizedTopWork) ||
      normalizedTopWork.includes(normalizedTitle))
      ? 15
      : 0;

  return bestNameScore + workCountScore + topWorkScore;
}
