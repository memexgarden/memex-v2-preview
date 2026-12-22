import type {
  Database,
  Json,
  Tables,
} from "@app/common/storage/database.types";

export type SocialIdentityContentType =
  "twitterProfile" | "linkedinProfile" | "youtubeChannel";

export const SEARCH_CHUNK_STRATEGY_KEY = "canonical-chunks";
export const SEARCH_CHUNK_STRATEGY_VERSION = 1;

export type ContentEmbeddingConcurrency = number | { invalidValue: string };

/** The search queries that a backend process sends to Postgres without PostgREST. */
export type DirectSearchQueries = {
  callQdrantRerankCandidatesDirect: (
    args: DirectQdrantRerankArgs,
    credentials: { apiKey: string; authorizationHeader: string },
    onTiming?: (timing: DirectSearchPgTiming) => void,
  ) => Promise<DirectQdrantRerankRow[]>;
  callGetContentEntitiesDirect: (
    args: ContentEntityHydrationRpc["Args"],
    authContext: PgAuthContext,
  ) => Promise<ContentEntityHydrationRpc["Returns"]>;
  callGetContentEntitiesSearchHydrationDirect: (
    args: ContentEntityHydrationRpc["Args"],
    authContext: PgAuthContext,
  ) => Promise<ContentEntityHydrationRpc["Returns"]>;
  callLexicalSearchV2Direct: (
    args: DirectLexicalSearchArgs,
    authContext: PgAuthContext,
    onTiming?: (timing: DirectSearchPgTiming) => void,
  ) => Promise<DirectLexicalSearchRow[]>;
  callLibraryBrowsePageDirect: (
    args: DirectLibraryBrowsePageArgs,
    authContext: PgAuthContext,
    onTiming?: (timing: DirectSearchPgTiming) => void,
  ) => Promise<DirectLexicalSearchRow[]>;
  callGetNamedEntityContentIdsDirect: (
    args: NamedEntityContentIdsRpc["Args"],
    authContext: PgAuthContext,
  ) => Promise<string[]>;
  callGetTagIdsByNameDirect: (
    args: { userId: string; tagNames: string[] },
    authContext: PgAuthContext,
  ) => Promise<{ id: string; name: string }[]>;
  callGetBrowseTagsDirect: (
    visibleTagIds: string[],
    authContext: PgAuthContext,
  ) => Promise<DirectBrowseTagRow[]>;
  /**
   * `memex_library_browse_references` and its SQL helpers (`memex_browse_reference_ids`,
   * `memex_search_result_note_references`) grant EXECUTE only to `service_role`.
   * Only pass root `p_page_ids` returned by the authenticated browse read.
   */
  callGetBrowseReferencesDirect: (
    args: DirectBrowseReferencesArgs,
    onTiming?: (timing: DirectSearchPgTiming) => void,
  ) => Promise<BrowseReferencesRpc["Returns"]>;
  callGetSearchResultNotePresenceDirect: (
    args: NotePresenceRpc["Args"],
    authContext: PgAuthContext,
    onTiming?: (timing: DirectSearchPgTiming) => void,
  ) => Promise<NotePresenceRpc["Returns"]>;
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
