import type { Effect } from "effect";
import type {
  Database,
  Json,
  Tables,
} from "@app/common/features/core/database/database.types";
import type {
  IndexContentPayload,
  IndexContentResult,
  PendingEmbedding,
} from "./indexing/shared/types";
import type { FunctionHandlerDeps } from "../core/handlers/types";
import type {
  ContentEntity,
  SelectorEntity,
} from "@app/common/features/page-interactions/types";
import type { SearchEntitiesFilters } from "@app/common/features/search/types";
import type {
  SearchViewKeywordsStorageInterface,
  QdrantSearchStorageInterface,
} from "./storage/types";
import type { ViewExpression } from "@app/common/features/views/types";

export type SocialIdentityContentType =
  "twitterProfile" | "linkedinProfile" | "youtubeChannel";

/** Exact-match identity terms: indexing never embeds them. */
export const UNEMBEDDED_CHUNK_ROLES: readonly string[] = [
  "social_handle",
  "social_handle_text",
  "social_name_text",
  "social_name_part",
];

/** The content types that embed only some of their chunks, with those roles. */
export const EMBEDDED_CHUNK_ROLES_BY_TYPE = {
  twitterProfile: ["summary", "description", "imageDescription"],
  linkedinProfile: ["summary", "description", "imageDescription"],
  instagramProfile: ["summary", "description", "imageDescription"],
  linkedinCompany: ["title", "summary", "metadata"],
} satisfies Record<string, PendingEmbedding["type"][]>;

export const SEARCH_CHUNK_STRATEGY_KEY = "canonical-chunks";
export const SEARCH_CHUNK_STRATEGY_VERSION = 1;

export type ContentEmbeddingConcurrency = number | { invalidValue: string };

/** The search queries that a backend process sends to Postgres without PostgREST. */
export type DirectSearchQueries = {
  callQdrantRerankCandidatesDirect: (
    args: DirectQdrantRerankArgs,
    credentials: { apiKey: string; authorizationHeader: string },
    onTiming?: (timing: DirectSearchPgTiming) => void,
  ) => Effect.Effect<DirectQdrantRerankRow[], unknown>;
  callGetContentEntitiesDirect: (
    args: ContentEntityHydrationRpc["Args"],
    authContext: PgAuthContext,
  ) => Effect.Effect<ContentEntityHydrationRpc["Returns"], unknown>;
  callGetContentEntitiesSearchHydrationDirect: (
    args: ContentEntityHydrationRpc["Args"],
    authContext: PgAuthContext,
  ) => Effect.Effect<ContentEntityHydrationRpc["Returns"], unknown>;
  callLexicalSearchV2Direct: (
    args: DirectLexicalSearchArgs,
    authContext: PgAuthContext,
    onTiming?: (timing: DirectSearchPgTiming) => void,
  ) => Effect.Effect<DirectLexicalSearchRow[], unknown>;
  callLibraryBrowsePageDirect: (
    args: DirectLibraryBrowsePageArgs,
    authContext: PgAuthContext,
    onTiming?: (timing: DirectSearchPgTiming) => void,
  ) => Effect.Effect<DirectLexicalSearchRow[], unknown>;
  callGetNamedEntityContentIdsDirect: (
    args: NamedEntityContentIdsRpc["Args"],
    authContext: PgAuthContext,
  ) => Effect.Effect<string[], unknown>;
  callGetTagIdsByNameDirect: (
    args: { userId: string; tagNames: string[] },
    authContext: PgAuthContext,
  ) => Effect.Effect<{ id: string; name: string }[], unknown>;
  callGetBrowseTagsDirect: (
    visibleTagIds: string[],
    authContext: PgAuthContext,
  ) => Effect.Effect<DirectBrowseTagRow[], unknown>;
  /**
   * `memex_library_browse_references` and its SQL helpers (`memex_browse_reference_ids`,
   * `memex_search_result_note_references`) grant EXECUTE only to `service_role`.
   * Only pass root `p_page_ids` returned by the authenticated browse read.
   */
  callGetBrowseReferencesDirect: (
    args: DirectBrowseReferencesArgs,
    onTiming?: (timing: DirectSearchPgTiming) => void,
  ) => Effect.Effect<BrowseReferencesRpc["Returns"], unknown>;
  callGetSearchResultNotePresenceDirect: (
    args: NotePresenceRpc["Args"],
    authContext: PgAuthContext,
    onTiming?: (timing: DirectSearchPgTiming) => void,
  ) => Effect.Effect<NotePresenceRpc["Returns"], unknown>;
};

export type DirectQdrantRerankArgs = Omit<
  QdrantRerankRpc["Args"],
  "p_ranking_config"
> & {
  p_ranking_config?: Json | Record<string, unknown>;
};

export type QdrantRerankRpc =
  SearchDatabaseFunctions["qdrant_rerank_candidates_v1"];

export type SearchDatabaseFunctions = Database["public"]["Functions"];

export type DirectSearchPgTiming = {
  poolAcquireMs: number;
  transactionSetupMs: number;
  queryRoundTripMs: number;
  commitMs: number;
};

export type DirectQdrantRerankRow = Omit<
  QdrantRerankRpc["Returns"][number],
  "matched_source_content_id"
> & {
  matched_source_content_id: string | null;
};

export type ContentEntityHydrationRpc =
  SearchDatabaseFunctions["get_content_entities"];

/** Supply claims from the verified request identity used by the original client. */
export type PgAuthContext =
  | { role: "service_role" }
  | {
      role: "authenticated";
      claims: Record<string, unknown> & {
        sub: string;
        role: "authenticated";
      };
    };

export type DirectLexicalSearchArgs = Omit<
  LexicalSearchRpc["Args"],
  | "p_anchor_groups"
  | "p_phrase_groups"
  | "p_ranking_config"
  | "p_include_notes"
  | "p_scope_expression"
> & {
  p_anchor_groups?: Json | Record<string, unknown> | unknown[];
  p_phrase_groups?: Json | Record<string, unknown> | unknown[];
  p_ranking_config?: Json | Record<string, unknown>;
  p_include_notes?: Json | Record<string, unknown> | boolean;
  p_scope_expression?: Json | Record<string, unknown>;
};

export type LexicalSearchRpc = SearchDatabaseFunctions["lexical_search_v2"];

export type DirectLexicalSearchRow = Omit<
  LexicalSearchRpc["Returns"][number],
  "matched_source_content_id"
> & {
  matched_source_content_id: string | null;
};

export type DirectLibraryBrowsePageArgs = Omit<
  LibraryBrowsePageRpc["Args"],
  "p_cursor_created_at" | "p_cursor_id"
> & {
  p_cursor_created_at?: string | null;
  p_cursor_id?: string | null;
};

export type LibraryBrowsePageRpc =
  SearchDatabaseFunctions["memex_library_browse_page"];

export type NamedEntityContentIdsRpc =
  SearchDatabaseFunctions["memex_get_named_entity_content_ids"];

export type DirectBrowseTagRow = Pick<
  Tables<"user_tags">,
  | "id"
  | "name"
  | "user_id"
  | "created_at"
  | "updated_at"
  | "special_type"
  | "tag_type"
  | "hidden"
  | "external_id"
  | "avatar_path"
>;

export type DirectBrowseReferencesArgs = Omit<
  BrowseReferencesRpc["Args"],
  "p_include_notes"
> & {
  p_include_notes: Json | Record<string, unknown> | boolean;
};

export type BrowseReferencesRpc =
  SearchDatabaseFunctions["memex_library_browse_references"];

export type NotePresenceRpc =
  SearchDatabaseFunctions["get_search_result_note_presence"];

export interface QdrantPoint {
  id: string;
  dense?: number[] | null;
  text: string;
  payload: QdrantPayload;
}

export interface QdrantPayload {
  content_id: string;
  revision: number;
  chunk_type?: string;
  user_ids?: string[];
}

export interface QdrantDenseVectorUpdate {
  id: string;
  dense: number[];
}

export interface QdrantFilter {
  must?: QdrantCondition[];
  should?: QdrantCondition[];
  must_not?: QdrantCondition[];
}

export type QdrantCondition =
  | QdrantFilter
  | {
      key: string;
      match:
        | { value: string | number | boolean }
        | { any: string[] | number[] }
        | { text: string };
    }
  | {
      key: string;
      range: {
        gt?: number | string;
        gte?: number | string;
        lt?: number | string;
        lte?: number | string;
      };
    }
  | { nested: { key: string; filter: QdrantFilter } }
  | { is_empty: { key: string } }
  | { is_null: { key: string } }
  | { has_id: string[] };

export type QdrantSearchQuery = {
  filter: QdrantFilter;
  limit: number;
  scoreThreshold?: number;
  // HNSW search width; Qdrant otherwise searches max(limit, ef_construct) wide.
  hnswEf?: number;
  // Disable float32 rescoring on dense quantized vectors to avoid disk reads.
  quantizationRescore?: boolean;
} & ({ kind: "dense"; vector: number[] } | { kind: "lexical"; text: string });

export interface QdrantSearchHit {
  id: string;
  score: number;
  payload: QdrantPayload;
}

export interface QdrantChunkScore {
  id: string;
  score: number;
}

export type QdrantGroupedSearchQuery = QdrantSearchQuery & {
  groupBy: "content_id";
  groupSize: number;
};

export interface QdrantSearchGroup {
  id: string;
  hits: QdrantSearchHit[];
}

export interface QdrantCollectionInfo {
  status: string;
  optimizerStatus: unknown;
  pointsCount: number | null;
  indexedVectorsCount: number | null;
  storage?: QdrantCollectionStorageInfo;
}

export interface QdrantCollectionStorageInfo {
  denseOnDisk: boolean | null;
  lexicalIndexOnDisk: boolean | null;
  onDiskPayload: boolean | null;
  quantization: unknown;
}

export interface QdrantSnapshot {
  name: string;
  size: number;
  checksum: string | null;
  creationTime: string | null;
}

export type SearchIndexingOperations = {
  indexContent: (
    requestPayload: IndexContentPayload,
    deps: FunctionHandlerDeps,
  ) => Promise<IndexContentResult>;
  materializeCanonicalChunks: (params: {
    deps: FunctionHandlerDeps;
    userId: string;
    parentContentEntityId: string;
    parentLibraryId: string;
    parentContentType: string;
    externalId?: string | null;
    row: Record<string, unknown>;
  }) => Effect.Effect<CanonicalChunkSpec[], unknown>;
  /**
   * Materializes the same transient selector shape that indexing will later
   * persist for a canonical chunk. The target entity is intentionally omitted:
   * callers already receive the root entity once and must not duplicate its
   * potentially large source payload for every chunk.
   */
  buildCanonicalChunkReferenceEntity: (params: {
    parentContentEntity: ContentEntity;
    chunk: SelectorChunkSpec;
  }) => SelectorEntity;
  buildRequiredSocialIdentitySearchChunks: (params: {
    contentType: SocialIdentityContentType;
    metadata: unknown;
  }) => RequiredSocialIdentitySearchChunk[];
  hasRequiredSocialIdentitySearchChunks: (params: {
    rows: SocialIdentitySearchChunkRow[];
    requiredChunks: RequiredSocialIdentitySearchChunk[];
  }) => boolean;
};

export type CanonicalChunkSpec = Omit<
  SelectorChunkSpec,
  "selectorContentId" | "selectorLibraryId" | "externalId"
> & {
  externalId: string;
  selectorContentId: string;
  selectorLibraryId?: string;
  searchChunkId?: string;
};

export type SelectorChunkSpec = {
  selectorContentId: string;
  selectorLibraryId?: string;
  searchChunkId?: string;
  selectorType:
    | "text_chunk"
    | "transcript_chunk"
    | "image_description"
    | "image"
    | "summary"
    | "title"
    | "description"
    | "social_handle"
    | "social_handle_text"
    | "social_name_text"
    | "social_name_part";
  chunkRole: PendingEmbedding["type"];
  index: number;
  fieldKey: string;
  itemKey?: string;
  text: string;
  anchorText?: string;
  externalId: string;
  position?: number;
  startTime?: number;
  endTime?: number;
  elementType?: string;
  metadata?: Record<string, unknown>;
};

export type RequiredSocialIdentitySearchChunk = {
  chunkType: string;
  text: string;
};

export type SocialIdentitySearchChunkRow = {
  chunk_type: string | null;
  text: string | null;
};

export type ViewKeywordOperations = {
  /**
   * Resolves any saved-view keyword (`query`) rules in `filters.viewIds` and
   * `filters.scopeExpression` via Qdrant before passing filters to SQL search
   * RPCs. Views without `query` nodes remain in `filters.viewIds` untouched.
   */
  resolveSearchFilterViewKeywords: <
    TFilters extends SearchEntitiesFilters,
  >(params: {
    userId: string;
    filters: TFilters;
    viewStorage: SearchViewKeywordsStorageInterface;
    qdrant?: QdrantLexicalReader;
  }) => Effect.Effect<TFilters, unknown>;
  /**
   * Evaluates a saved view expression against the view's pre-filtered universe
   * (owner library + positive-tag items) using Qdrant for any `query` nodes and
   * `memex_search_view_expression_content_ids` in PostgreSQL for all rules.
   */
  resolveViewExpressionContentEntityIds: (params: {
    viewId: string;
    viewOwnerId: string;
    expression: ViewExpression;
    viewStorage: SearchViewKeywordsStorageInterface;
    qdrant?: QdrantLexicalReader;
    ownerLibraryIds?: Effect.Effect<string[], unknown>;
    refinementExpression?: ViewExpression;
    restrictToContentEntityId?: string;
  }) => Effect.Effect<string[], unknown>;
};

export type QdrantLexicalReader = Pick<
  QdrantSearchStorageInterface,
  "queryGroupsBatch"
>;
