import type { ContentType } from "@app/common/features/page-interactions/types";
import {
  type SearchMediaIntentFilters,
  type SearchQueryTextMatchMode,
  type SearchAnchorGroup,
  type SearchPhraseGroup,
} from "@app/common/features/search/types";
import { buildStrictSearchQueryText } from "@app/common/features/search/utils/strict-search-query";
import { applySearchIntentHeuristics } from "@app/common/features/search/utils/search-intent-heuristics";
import {
  ANNOTATION_MEMORY_QUERY_PATTERNS,
  GENERIC_MEMORY_QUERY_PATTERNS,
  IMAGE_MEMORY_QUERY_PATTERNS,
  PODCAST_MEMORY_QUERY_PATTERNS,
  EXPLICIT_YOUTUBE_INTENT_PATTERN,
  EXPLICIT_WEB_INTENT_PATTERN,
} from "./memory-query-patterns";
import { normalizeRewriteDetectedContentTypes } from "./search-rewrite-normalization";
import type { SearchRewriteResult } from "../../open-router/types";

const AMBIGUOUS_REWRITE_CONTENT_TYPES: ContentType[] = [
  "youtube",
  "twitter",
  "tiktok",
  "reddit",
  "web",
  "image",
];

const isAnnotationMemoryStyleSearchQuery = (query?: string): boolean => {
  const trimmedQuery = query?.trim();
  return trimmedQuery
    ? ANNOTATION_MEMORY_QUERY_PATTERNS.some((pattern) =>
        pattern.test(trimmedQuery),
      )
    : false;
};

const isGenericMemoryStyleSearchQuery = (query?: string): boolean => {
  const trimmedQuery = query?.trim();
  return trimmedQuery
    ? GENERIC_MEMORY_QUERY_PATTERNS.some((pattern) =>
        pattern.test(trimmedQuery),
      )
    : false;
};

const isImageMemoryStyleSearchQuery = (query?: string): boolean => {
  const trimmedQuery = query?.trim();
  return trimmedQuery
    ? IMAGE_MEMORY_QUERY_PATTERNS.some((pattern) => pattern.test(trimmedQuery))
    : false;
};

const isPodcastMemoryStyleSearchQuery = (query?: string): boolean => {
  const trimmedQuery = query?.trim();
  return trimmedQuery
    ? PODCAST_MEMORY_QUERY_PATTERNS.some((pattern) =>
        pattern.test(trimmedQuery),
      )
    : false;
};

export const resolveDetectedSearchFilters = (
  inputContentTypes: string[] | undefined,
  originalQueryText: string,
  rewriteResult: SearchRewriteResult,
): {
  contentTypes: ContentType[];
  mediaIntent?: SearchMediaIntentFilters;
} => {
  const hasExplicitContentTypes = (inputContentTypes?.length ?? 0) > 0;
  const explicitContentTypes = (inputContentTypes ?? []) as ContentType[];
  const hasAnnotationMemoryIntent =
    isAnnotationMemoryStyleSearchQuery(originalQueryText);
  let contentTypes = hasExplicitContentTypes
    ? explicitContentTypes
    : hasAnnotationMemoryIntent
      ? (["annotation"] as ContentType[])
      : normalizeRewriteDetectedContentTypes(
          rewriteResult.detectedContentTypes,
        );
  const isImageMemoryQuery = isImageMemoryStyleSearchQuery(originalQueryText);
  const isPodcastMemoryQuery =
    isPodcastMemoryStyleSearchQuery(originalQueryText);

  if (
    !hasExplicitContentTypes &&
    !hasAnnotationMemoryIntent &&
    !EXPLICIT_YOUTUBE_INTENT_PATTERN.test(originalQueryText) &&
    contentTypes.length === 1 &&
    contentTypes[0] === "youtube"
  ) {
    contentTypes = [];
  }

  if (
    !hasExplicitContentTypes &&
    !hasAnnotationMemoryIntent &&
    !EXPLICIT_WEB_INTENT_PATTERN.test(originalQueryText) &&
    contentTypes.length === 1 &&
    contentTypes[0] === "web"
  ) {
    contentTypes = [];
  }

  if (
    !hasExplicitContentTypes &&
    !hasAnnotationMemoryIntent &&
    isImageMemoryQuery
  ) {
    contentTypes = ["image", "twitter"];
  }

  if (!hasExplicitContentTypes && isPodcastMemoryQuery) {
    contentTypes = ["youtube"];
  }

  if (
    !hasExplicitContentTypes &&
    !isImageMemoryQuery &&
    contentTypes.length === 1 &&
    contentTypes[0] === "image"
  ) {
    contentTypes = [];
  }

  if (
    !hasExplicitContentTypes &&
    isGenericMemoryStyleSearchQuery(originalQueryText) &&
    contentTypes.length === 1 &&
    contentTypes[0] === "web"
  ) {
    contentTypes = [];
  }

  const hasAmbiguousRewriteContentTypes =
    !hasExplicitContentTypes &&
    contentTypes.length === AMBIGUOUS_REWRITE_CONTENT_TYPES.length &&
    AMBIGUOUS_REWRITE_CONTENT_TYPES.every((contentType) =>
      contentTypes.includes(contentType),
    );

  if (hasAmbiguousRewriteContentTypes) {
    return {
      contentTypes: [],
    };
  }

  // An empty media filter would force ordinary tweets to load full
  // entities before reranking, even though there is no media to check.
  if (
    !contentTypes.includes("twitter") ||
    (!isImageMemoryQuery &&
      !rewriteResult.mediaIntent?.twitterHasImage &&
      !rewriteResult.mediaIntent?.twitterHasVideo)
  ) {
    return {
      contentTypes,
    };
  }

  return {
    contentTypes,
    mediaIntent: {
      ...rewriteResult.mediaIntent,
      ...(isImageMemoryQuery ? { twitterHasImage: true } : {}),
    },
  };
};

export const resolveIntentAwareSearchText = (
  originalQueryText: string,
  rewriteResult: SearchRewriteResult,
): {
  queryText: string;
  queryTextMatchMode: SearchQueryTextMatchMode;
  strictIntentApplied: boolean;
  anchorGroups?: SearchAnchorGroup[];
  phraseGroups?: SearchPhraseGroup[];
} => {
  const strictSearchQuery = buildStrictSearchQueryText(rewriteResult);
  if (
    strictSearchQuery.strictIntentApplied &&
    typeof strictSearchQuery.queryText === "string" &&
    strictSearchQuery.queryText.length > 0
  ) {
    return {
      queryText: strictSearchQuery.queryText,
      queryTextMatchMode: strictSearchQuery.queryTextMatchMode,
      strictIntentApplied: true,
      anchorGroups: rewriteResult.anchorGroups,
      phraseGroups: rewriteResult.phraseGroups,
    };
  }

  const rewrittenQueryText = rewriteResult.embeddingQuery.trim();

  return {
    queryText:
      rewrittenQueryText.length > 0 ? rewrittenQueryText : originalQueryText,
    queryTextMatchMode: "OR",
    strictIntentApplied: false,
    anchorGroups: rewriteResult.anchorGroups,
    phraseGroups: rewriteResult.phraseGroups,
  };
};

export const applyRewriteIntentHeuristics = (
  originalQueryText: string,
  rewriteResult: SearchRewriteResult,
): SearchRewriteResult => {
  const heuristicIntent = applySearchIntentHeuristics({
    originalQuery: originalQueryText,
    embeddingQuery: rewriteResult.embeddingQuery,
    intent: rewriteResult,
  });

  return {
    ...rewriteResult,
    ...heuristicIntent,
    embeddingQuery: rewriteResult.queryIntent
      ? rewriteResult.embeddingQuery
      : heuristicIntent.embeddingQuery,
  };
};

export const createDeterministicSearchRewrite = (
  queryText: string,
): SearchRewriteResult => ({
  embeddingQuery: queryText.trim(),
  detectedContentTypes: [],
});
