import type { ContentType } from "@app/common/features/page-interactions/types";
import type { PersistedContentEntityType } from "@app/common/features/content-entity-types/types";
import type { ViewExpression } from "@app/common/features/views/types";

export type { SearchServerTiming } from "@app/common/features/search-performance/types";

export type SearchQueryTextMatchMode = "AND" | "OR" | "WEBSEARCH";

export type SearchIntentConfidence = "high" | "medium" | "low";

export type SearchRewriteClassification = "skip" | "rewrite" | "uncertain";

export interface SearchAnchorGroup {
  key: string;
  exactTerms: string[];
  weight: number;
}

export interface SearchPhraseGroup {
  phrase: string;
  weight: number;
}

export interface SearchAnchorEmbedding {
  key: string;
  kind: "anchor" | "phrase";
  text: string;
  weight: number;
  embedding: number[];
}

export interface StructuredSearchIntent {
  wordingUncertain?: boolean;
  requiredTerms?: string[];
  requiredPhrases?: string[];
  optionalTerms?: string[];
  excludedTerms?: string[];
  intentConfidence?: SearchIntentConfidence;
  anchorGroups?: SearchAnchorGroup[];
  phraseGroups?: SearchPhraseGroup[];
}

export const SEARCH_FILTER_CONTENT_TYPES = [
  "web",
  "substack",
  "pdf",
  "twitter",
  "twitterProfile",
  "instagram",
  "instagramProfile",
  "linkedin",
  "linkedinProfile",
  "linkedinCompany",
  "reddit",
  "youtube",
  "youtubeShorts",
  "youtubeChannel",
  "book",
  "tiktok",
  "rumble",
  "rumbleChannel",
  "image",
  "annotation",
  "chatThread",
] as const satisfies readonly PersistedContentEntityType[];

export interface SearchMediaIntentFilters {
  twitterHasVideo?: boolean;
  twitterHasImage?: boolean;
}

export type SearchDateBasis = "saved" | "published";

export interface SearchEntitiesFilters {
  tag_ids: string[];
  siteDomains?: string[];
  tagMatchStrategy?: "AND" | "OR";
  contentTypes: ContentType[];
  contentEntityIds?: string[];
  namedEntityIds?: string[];
  viewIds?: string[];
  scopeExpression?: ViewExpression;
  includeUserLibrary?: boolean;
  mediaIntent?: SearchMediaIntentFilters;
  timeRange: {
    start?: number;
    end?: number;
  };
  dateBasis?: SearchDateBasis;
  sortBy?: "date-asc" | "date-desc";
}

export type SearchRewriteStatus =
  | "not_requested"
  | "llm_succeeded"
  | "legacy_translate_succeeded"
  | "deterministic_only"
  | "llm_unavailable_fallback"
  | "llm_failed_fallback";

export type SearchRewriteWarning =
  "search_rewrite_unavailable" | "search_rewrite_failed";

export type SearchQualityWarning =
  | "search_quality_degraded"
  /** AI search ran on an instance with neither an OpenRouter key nor Memex credits. */
  | "openrouter_key_missing"
  /** The instance pays with Memex credits, and none are left. */
  | "memex_credits_exhausted";

export type EmbeddingFailureReason =
  "missing_openrouter_config" | "memex_credits_exhausted" | "generation_failed";

export type SearchPaginationWarning = "search_pagination_unavailable";
