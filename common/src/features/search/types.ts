import type { ContentType } from "@app/common/features/page-interactions/types";
import type { PersistedContentEntityType } from "@app/common/features/content-entity-types/types";
import type { ViewExpression } from "@app/common/features/views/types";

export type { SearchServerTiming } from "./performance-types";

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
