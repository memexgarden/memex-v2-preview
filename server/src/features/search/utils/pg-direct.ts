import { Effect } from "effect";
import { isUuidString } from "@app/common/features/core/utils/content/content-id-policy";
import {
  readDirectPgEffect,
  runDirectPgReadTransaction,
} from "../../core/storage/backend-read-query";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import {
  directDatabaseUrl,
  getDirectPgPool,
  type DirectPgClient,
} from "../../core/utils/direct-pg-pool";
import type {
  SearchDatabaseFunctions,
  QdrantRerankRpc,
  DirectQdrantRerankArgs,
  DirectSearchPgTiming,
  DirectQdrantRerankRow,
  ContentEntityHydrationRpc,
  PgAuthContext,
  LexicalSearchRpc,
  DirectLexicalSearchArgs,
  DirectLexicalSearchRow,
  LibraryBrowsePageRpc,
  DirectLibraryBrowsePageArgs,
  NamedEntityContentIdsRpc,
  DirectBrowseTagRow,
  BrowseReferencesRpc,
  DirectBrowseReferencesArgs,
  NotePresenceRpc,
} from "../types";

type RawDirectBrowseTagRow = Omit<
  DirectBrowseTagRow,
  "created_at" | "updated_at"
> & {
  created_at: string | Date;
  updated_at: string | Date;
};

type SearchPgClient = DirectPgClient;

type ReportDirectPgError = (error: unknown, context: string) => void;

export function isDirectPgSearchAvailable(): boolean {
  return Boolean(directDatabaseUrl());
}

/** The performance preset's work_mem; unset keeps the database's own setting. */
function presetWorkMem(): string | null {
  const raw = process.env.MEMEX_PERF_PG_WORK_MEM_MB?.trim();
  if (!raw) return null;
  const mb = Number(raw);
  if (!Number.isSafeInteger(mb) || mb < 1)
    throw new Error("Invalid MEMEX_PERF_PG_WORK_MEM_MB");
  return `${mb}MB`;
}

async function setupPgAuthContext(
  client: SearchPgClient,
  authContext: PgAuthContext,
): Promise<void> {
  const role = authContext.role;
  if (role !== "authenticated" && role !== "service_role")
    throw new Error("Unsupported search database role");
  if (
    role === "authenticated" &&
    (!authContext.claims?.sub || authContext.claims.role !== role)
  )
    throw new Error("Authenticated search requires verified user claims");
  const claims = role === "authenticated" ? authContext.claims : { role };
  // The login owns only the search grants. Claims select the RLS
  // context without switching to a more privileged database role.
  await client.query(
    `SELECT set_config('request.jwt.claim.sub', $1, true),
                  set_config('request.jwt.claim.role', $2, true),
                  set_config('request.jwt.claims', $3, true),
                  set_config('search_path', 'public, extensions', true),
                  set_config('TimeZone', 'UTC', true),
                  set_config('work_mem', coalesce($4, current_setting('work_mem')), true)`,
    [
      role === "authenticated" ? authContext.claims.sub : "",
      role,
      JSON.stringify(claims),
      presetWorkMem(),
    ],
  );
}

const rerankTypes = {
  p_user_id: "uuid",
  p_query_embedding: "text",
  p_query_text: "text",
  p_query_text_match_mode: "text",
  p_anchor_groups: "jsonb",
  p_phrase_groups: "jsonb",
  p_anchor_embeddings: "jsonb",
  p_view_ids: "uuid[]",
  p_include_user_library: "boolean",
  p_tag_ids: "uuid[]",
  p_tag_match_strategy: "text",
  p_content_types: "text[]",
  p_content_entity_ids: "uuid[]",
  p_time_start: "timestamptz",
  p_time_end: "timestamptz",
  p_sort_by: "text",
  p_offset: "integer",
  p_limit: "integer",
  p_relevance_threshold: "double precision",
  p_people_search_terms: "text[]",
  p_ranking_config: "jsonb",
  p_include_notes: "jsonb",
  p_scope_expression: "jsonb",
  p_date_basis: "text",
} satisfies Record<keyof QdrantRerankRpc["Args"], string>;

const hydrationTypes = {
  p_user_id: "uuid",
  p_entity_ids: "uuid[]",
  p_content_types: "text[]",
  p_include_selectors: "boolean",
} satisfies Record<keyof ContentEntityHydrationRpc["Args"], string>;

const lexicalSearchTypes = {
  p_user_id: "uuid",
  p_query_text: "text",
  p_query_text_match_mode: "text",
  p_anchor_groups: "jsonb",
  p_phrase_groups: "jsonb",
  p_people_search_terms: "text[]",
  p_view_ids: "uuid[]",
  p_include_user_library: "boolean",
  p_tag_ids: "uuid[]",
  p_tag_match_strategy: "text",
  p_content_types: "text[]",
  p_content_entity_ids: "uuid[]",
  p_time_start: "timestamptz",
  p_time_end: "timestamptz",
  p_sort_by: "text",
  p_offset: "integer",
  p_limit: "integer",
  p_relevance_threshold: "double precision",
  p_ranking_config: "jsonb",
  p_include_notes: "jsonb",
  p_scope_expression: "jsonb",
  p_date_basis: "text",
} satisfies Record<keyof LexicalSearchRpc["Args"], string>;

const libraryBrowsePageTypes = {
  p_user_id: "uuid",
  p_excluded_content_types: "text[]",
  p_cursor_created_at: "timestamptz",
  p_cursor_id: "uuid",
  p_offset: "integer",
  p_limit: "integer",
} satisfies Record<keyof LibraryBrowsePageRpc["Args"], string>;

const namedEntityContentIdsTypes = {
  p_user_id: "uuid",
  p_named_entity_ids: "uuid[]",
  p_content_entity_ids: "uuid[]",
} satisfies Record<keyof NamedEntityContentIdsRpc["Args"], string>;

const browseReferencesTypes = {
  p_user_id: "uuid",
  p_page_ids: "uuid[]",
  p_include_notes: "jsonb",
} satisfies Record<keyof BrowseReferencesRpc["Args"], string>;

const notePresenceTypes = {
  p_result_content_entity_ids: "uuid[]",
  p_user_id: "uuid",
} satisfies Record<keyof NotePresenceRpc["Args"], string>;

function maxDirectPgRows(): string | number {
  // PostgREST caps each response (see server/database/local.config.json and the Railway rest image).
  return process.env.PGRST_DB_MAX_ROWS ?? 1000;
}

function buildNamedRpcParams(
  name: string,
  types: Record<string, string>,
  args: Record<string, unknown>,
): { params: string[]; values: unknown[] } {
  const values: unknown[] = [];
  const params: string[] = [];
  for (const [key, value] of Object.entries(args)) {
    if (value === undefined) continue; // Let PostgreSQL apply the declared default.
    if (!Object.hasOwn(types, key))
      throw new Error(`Unknown ${name} argument: ${key}`);
    const type = types[key];
    values.push(
      type === "jsonb" && value !== null ? JSON.stringify(value) : value,
    );
    params.push(`${key} => $${values.length}::${type}`);
  }
  return { params, values };
}

function runDirectPgQueryEffect<Row extends Record<string, unknown>>(
  contextName: string,
  sql: string,
  values: unknown[],
  auth: PgAuthContext,
  reportError: ReportDirectPgError,
  onTiming?: (timing: DirectSearchPgTiming) => void,
): Effect.Effect<Row[], unknown> {
  return Effect.suspend(() => {
    const poolStartedAt = performance.now();
    return readDirectPgEffect({
      getPool: () =>
        getDirectPgPool((error) => reportError(error, "search:pg-pool")),
      onError: (error) => reportError(error, `search:pg:${contextName}`),
      run: async (client, signal) => {
        const connectionAcquiredAt = performance.now();
        let queryStartedAt = connectionAcquiredAt;
        let queryFinishedAt = connectionAcquiredAt;
        const rows = await runDirectPgReadTransaction({
          client,
          signal,
          setup: (connection) => setupPgAuthContext(connection, auth),
          query: async (connection) => {
            queryStartedAt = performance.now();
            const result = await connection.query<Row>(sql, values);
            queryFinishedAt = performance.now();
            return result.rows;
          },
          onRollbackError: (rollbackError) =>
            reportError(rollbackError, "search:pg-rollback"),
        });
        if (!signal.aborted) {
          onTiming?.({
            poolAcquireMs: Math.round(connectionAcquiredAt - poolStartedAt),
            transactionSetupMs: Math.round(
              queryStartedAt - connectionAcquiredAt,
            ),
            queryRoundTripMs: Math.round(queryFinishedAt - queryStartedAt),
            commitMs: Math.round(performance.now() - queryFinishedAt),
          });
        }
        return rows;
      },
    });
  });
}

function runDirectPgQuery<Row extends Record<string, unknown>>(
  contextName: string,
  sql: string,
  values: unknown[],
  auth: PgAuthContext,
  reportError: ReportDirectPgError,
  onTiming?: (timing: DirectSearchPgTiming) => void,
  signal?: AbortSignal,
): Promise<Row[]> {
  return runBoundaryEffect(
    runDirectPgQueryEffect<Row>(
      contextName,
      sql,
      values,
      auth,
      reportError,
      onTiming,
    ),
    { signal },
  );
}

async function callRpc<Row extends Record<string, unknown>>(
  name:
    | "get_content_entities"
    | "get_content_entities_search_hydration"
    | "qdrant_rerank_candidates_v1"
    | "lexical_search_v2"
    | "memex_library_browse_page"
    | "memex_library_browse_references"
    | "get_search_result_note_presence",
  types: Record<string, string>,
  args: Record<string, unknown>,
  auth: PgAuthContext,
  reportError: ReportDirectPgError,
  onTiming?: (timing: DirectSearchPgTiming) => void,
  signal?: AbortSignal,
): Promise<Row[]> {
  const { params, values } = buildNamedRpcParams(name, types, args);
  values.push(maxDirectPgRows());
  const sql = `SELECT * FROM public.${name}(${params.join(", ")}) LIMIT $${values.length}`;
  return runDirectPgQuery<Row>(
    name,
    sql,
    values,
    auth,
    reportError,
    onTiming,
    signal,
  );
}

async function callQdrantRerankCandidatesDirect(
  reportError: ReportDirectPgError,
  args: DirectQdrantRerankArgs,
  credentials: { apiKey: string; authorizationHeader: string },
  onTiming?: (timing: DirectSearchPgTiming) => void,
  signal?: AbortSignal,
): Promise<DirectQdrantRerankRow[]> {
  // Only the backend service credential has EXECUTE on this definer function.
  const key = process.env.MEMEX_SERVICE_ROLE_KEY?.trim();
  if (
    !key ||
    credentials.apiKey !== key ||
    credentials.authorizationHeader !== `Bearer ${key}`
  ) {
    const error = new Error(
      "Qdrant reranking requires the backend service-role credential",
    );
    reportError(error, "search:pg:qdrant_rerank_candidates_v1");
    throw error;
  }
  return callRpc(
    "qdrant_rerank_candidates_v1",
    rerankTypes,
    args,
    { role: "service_role" },
    reportError,
    onTiming,
    signal,
  );
}

function callGetContentEntitiesDirect(
  reportError: ReportDirectPgError,
  args: ContentEntityHydrationRpc["Args"],
  authContext: PgAuthContext,
): Promise<ContentEntityHydrationRpc["Returns"]> {
  return callRpc(
    "get_content_entities",
    hydrationTypes,
    args,
    authContext,
    reportError,
  );
}

function callGetContentEntitiesSearchHydrationDirect(
  reportError: ReportDirectPgError,
  args: ContentEntityHydrationRpc["Args"],
  authContext: PgAuthContext,
): Promise<ContentEntityHydrationRpc["Returns"]> {
  if (!args.p_entity_ids?.length) return Promise.resolve([]);
  return callRpc(
    "get_content_entities_search_hydration",
    hydrationTypes,
    args,
    authContext,
    reportError,
  );
}

function callLexicalSearchV2Direct(
  reportError: ReportDirectPgError,
  args: DirectLexicalSearchArgs,
  authContext: PgAuthContext,
  onTiming?: (timing: DirectSearchPgTiming) => void,
  signal?: AbortSignal,
): Promise<DirectLexicalSearchRow[]> {
  return callRpc(
    "lexical_search_v2",
    lexicalSearchTypes,
    args,
    authContext,
    reportError,
    onTiming,
    signal,
  );
}

function callLibraryBrowsePageDirect(
  reportError: ReportDirectPgError,
  args: DirectLibraryBrowsePageArgs,
  authContext: PgAuthContext,
  onTiming?: (timing: DirectSearchPgTiming) => void,
  signal?: AbortSignal,
): Promise<DirectLexicalSearchRow[]> {
  return callRpc(
    "memex_library_browse_page",
    libraryBrowsePageTypes,
    args,
    authContext,
    reportError,
    onTiming,
    signal,
  );
}

async function callGetNamedEntityContentIdsDirect(
  reportError: ReportDirectPgError,
  args: NamedEntityContentIdsRpc["Args"],
  authContext: PgAuthContext,
  signal?: AbortSignal,
): Promise<string[]> {
  if (
    !args.p_named_entity_ids.length ||
    args.p_content_entity_ids?.length === 0
  ) {
    return [];
  }
  const { params, values } = buildNamedRpcParams(
    "memex_get_named_entity_content_ids",
    namedEntityContentIdsTypes,
    args,
  );
  const rows = await runDirectPgQuery<{ content_ids: string[] | null }>(
    "memex_get_named_entity_content_ids",
    `SELECT public.memex_get_named_entity_content_ids(${params.join(", ")}) AS content_ids`,
    values,
    authContext,
    reportError,
    undefined,
    signal,
  );
  return rows[0]?.content_ids ?? [];
}

async function callGetTagIdsByNameDirect(
  reportError: ReportDirectPgError,
  args: { userId: string; tagNames: string[] },
  authContext: PgAuthContext,
  signal?: AbortSignal,
): Promise<{ id: string; name: string }[]> {
  if (!args.tagNames.length) return [];
  return runDirectPgQuery<{ id: string; name: string }>(
    "user_tags:by-name",
    `SELECT id, name
         FROM public.user_tags
         WHERE (user_id = $1::uuid OR user_id IS NULL)
           AND tag_type IS NULL
           AND name = ANY($2::text[])
         LIMIT $3`,
    [args.userId, args.tagNames, maxDirectPgRows()],
    authContext,
    reportError,
    undefined,
    signal,
  );
}

async function callGetBrowseTagsDirect(
  reportError: ReportDirectPgError,
  visibleTagIds: string[],
  authContext: PgAuthContext,
  signal?: AbortSignal,
): Promise<DirectBrowseTagRow[]> {
  const ids = [...new Set(visibleTagIds.filter(isUuidString))];
  if (!ids.length) return [];
  const rows = await runDirectPgQuery<RawDirectBrowseTagRow>(
    "user_tags:browse",
    `SELECT id, name, user_id, created_at, updated_at, special_type, tag_type, hidden, external_id, avatar_path
         FROM public.user_tags
         WHERE id = ANY($1::uuid[])
         LIMIT $2`,
    [ids, maxDirectPgRows()],
    authContext,
    reportError,
    undefined,
    signal,
  );
  return rows.map((row) => ({
    ...row,
    created_at:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : String(row.created_at),
    updated_at:
      row.updated_at instanceof Date
        ? row.updated_at.toISOString()
        : String(row.updated_at),
  }));
}

/**
 * `memex_library_browse_references` and its SQL helpers (`memex_browse_reference_ids`,
 * `memex_search_result_note_references`) grant EXECUTE only to `service_role`.
 * Only pass root `p_page_ids` returned by the authenticated browse read.
 */
function callGetBrowseReferencesDirect(
  reportError: ReportDirectPgError,
  args: DirectBrowseReferencesArgs,
  onTiming?: (timing: DirectSearchPgTiming) => void,
  signal?: AbortSignal,
): Promise<BrowseReferencesRpc["Returns"]> {
  if (!args.p_page_ids.length) return Promise.resolve([]);
  return callRpc(
    "memex_library_browse_references",
    browseReferencesTypes,
    args,
    { role: "service_role" },
    reportError,
    onTiming,
    signal,
  );
}

function callGetSearchResultNotePresenceDirect(
  reportError: ReportDirectPgError,
  args: NotePresenceRpc["Args"],
  authContext: PgAuthContext,
  onTiming?: (timing: DirectSearchPgTiming) => void,
  signal?: AbortSignal,
): Promise<NotePresenceRpc["Returns"]> {
  if (!args.p_result_content_entity_ids.length) return Promise.resolve([]);
  return callRpc(
    "get_search_result_note_presence",
    notePresenceTypes,
    args,
    authContext,
    reportError,
    onTiming,
    signal,
  );
}

export function createDirectSearchQueries(reportError: ReportDirectPgError) {
  return {
    callQdrantRerankCandidatesDirect: callQdrantRerankCandidatesDirect.bind(
      null,
      reportError,
    ),
    callGetContentEntitiesDirect: callGetContentEntitiesDirect.bind(
      null,
      reportError,
    ),
    callGetContentEntitiesSearchHydrationDirect:
      callGetContentEntitiesSearchHydrationDirect.bind(null, reportError),
    callLexicalSearchV2Direct: callLexicalSearchV2Direct.bind(
      null,
      reportError,
    ),
    callLibraryBrowsePageDirect: callLibraryBrowsePageDirect.bind(
      null,
      reportError,
    ),
    callGetNamedEntityContentIdsDirect: callGetNamedEntityContentIdsDirect.bind(
      null,
      reportError,
    ),
    callGetTagIdsByNameDirect: callGetTagIdsByNameDirect.bind(
      null,
      reportError,
    ),
    callGetBrowseTagsDirect: callGetBrowseTagsDirect.bind(null, reportError),
    callGetBrowseReferencesDirect: callGetBrowseReferencesDirect.bind(
      null,
      reportError,
    ),
    callGetSearchResultNotePresenceDirect:
      callGetSearchResultNotePresenceDirect.bind(null, reportError),
  };
}
