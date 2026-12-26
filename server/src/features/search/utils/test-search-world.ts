import { Effect } from "effect";
import type { SearchRetrievalExecutor } from "@app/common/features/page-interactions/types";
import { createFakeBackend } from "../../core/live/test-fake-backend";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { SearchL1Cache } from "./search-l1-cache";
import { SearchSessionStore } from "./search-session-store";
import { EMBED_DIMENSIONS } from "./constants";
import type { SearchRetrievalInput } from "../logic/types";

/** One searchable item. The documents of a world are in ranking order. */
export type SearchDocument = {
  id: string;
  type?: string;
  title?: string;
  /** False when the user removed the item from the library. */
  saved?: boolean;
  scores?: { fts?: number; vector?: number };
  /** The ranking debug fields of the item. */
  ranking?: Record<string, unknown>;
  /** The query words that the matched chunks contain. */
  coveredTerms?: string[];
  /** The matched chunk texts; the first is the best match. */
  chunks?: Array<{ text: string; type?: string }>;
  /** More fields of the stored entity. */
  entity?: Record<string, unknown>;
};

type Json = Record<string, unknown>;
type Modules = Record<string, Record<string, unknown>>;

/** The user of each request. Direct Qdrant scopes accept only a UUID. */
export const TEST_USER = "aaaaaaaa-0000-4000-8000-000000000001";
/** The content ID of a document whose ID ends in a number. */
export const contentIdOf = (id: string) =>
  `00000000-0000-4000-8000-${id.replace(/\D/g, "").padStart(12, "0")}`;
export const embeddingOf = (text: string) =>
  Array.from({ length: EMBED_DIMENSIONS }, (_, index) =>
    index === 0 ? text.length : 0,
  );

const chunkId = (id: string, index: number) => `chunk-${id}-${index}`;
const entityOf = (document: SearchDocument) => ({
  id: document.id,
  contentId: contentIdOf(document.id),
  type: document.type ?? "web",
  title: document.title ?? `Title ${document.id}`,
  ...document.entity,
});

/**
 * The search backend in memory: retrieval, the storage reads of a result page
 * and the model calls. It applies the filters, limits and ranking mode of a
 * request as the retrieval does, and records each call in order.
 */
export function createSearchWorld({
  documents = [],
  storage = {},
  services = {},
  workflow = {},
  runtime = {},
  listener = {},
}: {
  documents?: SearchDocument[];
  storage?: Modules;
  services?: Modules;
  workflow?: Partial<FunctionHandlerDeps["searchWorkflow"]>;
  runtime?: Record<string, unknown>;
  listener?: { configured?: boolean; healthy?: boolean };
} = {}) {
  const calls: Array<{ call: string; input: unknown }> = [];
  const reported: Array<{ error: unknown; context: unknown }> = [];
  // A search store starts from marker "0", the marker of an unchanged library.
  const world = { documents, marker: "0", listener };
  const byContentId = (contentId: string) =>
    world.documents.find(({ id }) => contentIdOf(id) === contentId);

  /** Wraps each function so that the world records its call. */
  const recorded = <T extends object>(group: string, module: T): T =>
    Object.fromEntries(
      Object.entries(module).map(([name, value]) => [
        name,
        typeof value === "function"
          ? (...args: unknown[]) => {
              calls.push({
                call: group ? `${group}.${name}` : name,
                input: args.length > 1 ? args : args[0],
              });
              return (value as (...args: unknown[]) => unknown)(...args);
            }
          : value,
      ]),
    ) as T;

  const retrieve = async ({ params, onTiming }: SearchRetrievalInput) => {
    const { payload } = params;
    const config = (payload.p_ranking_config ?? {}) as Json;
    const contentIds = (payload.p_content_entity_ids ?? []) as string[];
    const types = (payload.p_content_types ?? []) as string[];
    const matches = world.documents.filter(
      (document) =>
        (document.saved !== false ||
          config.internalPageMembershipCheck === true) &&
        (!contentIds.length || contentIds.includes(contentIdOf(document.id))) &&
        (!types.length || types.includes(document.type ?? "web")),
    );
    const pool = Number(config.internalCandidateLimit ?? Infinity);
    const offset = Number(payload.p_offset ?? 0);
    const page = matches
      .slice(0, pool)
      .slice(offset, offset + Number(payload.p_limit ?? 30));
    onTiming?.({
      backend: "qdrant",
      scopeMs: 0,
      candidateMs: 0,
      compositionMs: 0,
      totalMs: 0,
      candidateLimit: Number.isFinite(pool) ? pool : page.length,
      lexicalCandidates: page.length,
      vectorCandidates: page.length,
      results: page.length,
      moreCandidates: matches.length > pool,
    });
    const rankingOnly = config.internalOutputMode === "ranking";
    return page.map((document, index) => {
      const chunks = document.chunks ?? [{ text: `Text of ${document.id}` }];
      const entity = entityOf(document);
      return {
        payload: {
          ...(rankingOnly
            ? {
                id: entity.id,
                contentId: entity.contentId,
                type: entity.type,
                rankingCoveredTerms: document.coveredTerms,
              }
            : entity),
          ...(document.ranking ? { rankingDebug: document.ranking } : {}),
        },
        fts_score: document.scores?.fts ?? 1 / (index + 1),
        vector_score: document.scores?.vector ?? 0.5 / (index + 1),
        matched_source_content_id: entity.contentId,
        matched_source_content_matches: chunks.map((chunk, position) => ({
          sourceContentEntityId: `${entity.contentId}-${position}`,
          searchChunkId: chunkId(document.id, position),
          type: chunk.type ?? "text",
          evidenceScore: 1 / (position + 1),
          contributionScore: 0.5,
          ...(rankingOnly ? {} : { text: chunk.text, metadata: { index: 0 } }),
        })),
        reference_relationships: [],
        referenced_entity_payloads: [],
      };
    });
  };

  const noReferences = async () => ({
    referencedEntities: [],
    referencesByContentEntityId: {},
  });
  const storageFakes: Modules = {
    user: {},
    search: {
      getUserLibraryChangeMarker: async () => world.marker,
      getRankedPageEntities: (_userId: string, ids: string[]) =>
        Effect.sync(() =>
          world.documents
            .filter(
              ({ id, saved }) =>
                saved !== false && ids.includes(contentIdOf(id)),
            )
            .map(entityOf),
        ),
      getSearchChunkTexts: (ids: string[]) =>
        Effect.sync(() =>
          world.documents.flatMap((document) =>
            (document.chunks ?? [{ text: `Text of ${document.id}` }])
              .map(({ text }, index) => ({
                id: chunkId(document.id, index),
                text,
              }))
              .filter(({ id }) => ids.includes(id)),
          ),
        ),
      getSocialBacklinks: noReferences,
      getValidRewriteCacheEntry: async () => null,
      upsertRewriteCacheEntry: async () => undefined,
      getSearchQueryEmbedding: async () => undefined,
      upsertSearchQueryEmbedding: async () => undefined,
    },
    pageInteractions: {
      getTagIdsByName: async (_userId: string, names: string[]) =>
        names.map((name) => ({ id: `tag-${name}`, name })),
      getDirectContentEntitiesByIds: async (ids: string[]) =>
        ids.flatMap((contentId) => {
          const document = byContentId(contentId);
          return document ? [{ ...entityOf(document), id: contentId }] : [];
        }),
      loadDirectSearchAnnotationReferences: noReferences,
      loadDirectSearchResultNoteReferences: noReferences,
      getTagEntities: async (ids: string[]) =>
        ids.map((id) => ({ id, name: `Name of ${id}` })),
      getSearchChunkMatchContexts: async ({
        matches,
      }: {
        matches: Array<{ resultId: string; sourceContentEntityId: string }>;
      }) => {
        const contexts: Record<string, unknown[]> = {};
        for (const { resultId, sourceContentEntityId } of matches) {
          (contexts[resultId] ??= []).push({
            matchedSourceContentId: sourceContentEntityId,
            chunks: [
              {
                id: sourceContentEntityId,
                index: 0,
                type: "text",
                text: `Context of ${sourceContentEntityId}`,
              },
            ],
          });
        }
        return contexts;
      },
    },
  };
  const serviceFakes: Modules = {
    typeSafe: { hasApiKey: () => false },
    openRouter: {
      supportsChat: async () => false,
      supportsEmbeddings: async () => true,
      supportsChatEffect: undefined,
      supportsEmbeddingsEffect: undefined,
      generateEmbedding: async (text: string) => embeddingOf(text),
      generateEmbeddings: async (texts: string[]) => texts.map(embeddingOf),
      rewriteSearchQuery: async (query: string) => ({
        embeddingQuery: query,
        detectedContentTypes: [],
      }),
    },
    search: {
      executeSearchRpc: ({ payload }: { payload: Json }) => {
        const params = payload.p_search_params as Json;
        const ids = (params.p_content_entity_ids ?? []) as string[];
        const types = (params.p_content_types ?? []) as string[];
        const passing = world.documents.filter(
          ({ id, type }) =>
            (!ids.length || ids.includes(contentIdOf(id))) &&
            (!types.length || types.includes(type ?? "web")),
        );
        return Effect.succeed({
          content_ids: passing.map(({ id }) => contentIdOf(id)),
          named_entity_content_ids: [],
        });
      },
    },
    logger: Object.fromEntries(
      ["debug", "info", "warn", "error"].map((level) => [
        level,
        () => undefined,
      ]),
    ),
    backendSentry: {
      captureException: (error: unknown, details?: { context?: string }) => {
        reported.push({ error, context: details?.context });
      },
    },
    edgeRuntime: { getWaitUntil: () => undefined },
    runtimeConfig: {
      isEmulator: false,
      publicOrigin: "https://app.test",
      apiBaseUrl: "https://api.test",
      storageBaseUrl: "https://storage.test",
      publicImageFunctionBaseUrl: "https://images.test",
      mediaBaseUrl: "https://media.test",
    },
  };
  const merged = (fakes: Modules, overrides: Modules) =>
    Object.fromEntries(
      [...new Set([...Object.keys(fakes), ...Object.keys(overrides)])].map(
        (name) => [
          name,
          recorded(name, { ...fakes[name], ...overrides[name] }),
        ],
      ),
    );

  const { workflows, request } = createFakeBackend({
    storage: merged(storageFakes, storage),
    services: merged(serviceFakes, services),
  });
  const modelSelection = { source: "typesafe", model: "test-model" };
  const searchWorkflow = {
    ...workflows.searchWorkflow,
    cache: new SearchL1Cache({
      ttl: 60_000,
      embeddingMaxEntries: 100,
      rewriteMaxEntries: 100,
    }),
    searchSessionStore: new SearchSessionStore(100_000_000),
    getLibraryInvalidationListener: () => ({
      configured: world.listener.configured === true,
      isHealthy: () => world.listener.healthy === true,
      subscribe: () => undefined,
      ensureStarted: () => undefined,
    }),
    ...recorded("", {
      retrieve,
      classifyJev: async () => ({
        queryIntent: undefined,
        detectedContentTypes: [],
        mediaIntent: undefined,
        model: "test-model",
        source: "typesafe",
        probabilities: {},
      }),
      // The models put the last candidate first.
      rerankJev: async ({
        candidates,
      }: {
        candidates: Array<{ id: string }>;
      }) => ({
        rankedIds: candidates.map(({ id }) => id).toReversed(),
        confidentIds: [],
        rerankModelSelection: modelSelection,
      }),
      findGoodMatchesJev: async () => [],
      rerankCandidates: async ({
        candidates,
      }: {
        candidates: Array<{ id: string }>;
      }) => ({
        status: "applied",
        rankedIds: candidates.map(({ id }) => id).toReversed(),
        rerankModelSelection: { source: "openrouter", model: "test-model" },
      }),
      ...workflow,
    }),
  } as unknown as FunctionHandlerDeps["searchWorkflow"];
  const deps = (overrides: Partial<FunctionHandlerDeps> = {}) =>
    request({
      userId: TEST_USER,
      searchWorkflow,
      searchRuntimeWorkflow: {
        ...workflows.searchRuntimeWorkflow,
        isFeatureEnabledForUser: async () => false,
        createScopedPageInteractionsStorage: (
          _deps: unknown,
          _db: unknown,
          _execute: SearchRetrievalExecutor,
        ) => ({}),
        ...runtime,
      } as unknown as FunctionHandlerDeps["searchRuntimeWorkflow"],
      ...overrides,
    });

  return {
    ...world,
    world,
    calls,
    reported,
    searchWorkflow,
    deps,
    /** The inputs of each call with this name, in order. */
    inputs: <T = Json>(call: string) =>
      calls
        .filter((entry) => entry.call === call)
        .map(({ input }) => input as T),
    /** The retrieval requests: the RPC, its page and its filters. */
    retrievals: () =>
      calls
        .filter(({ call }) => call === "retrieve")
        .map(({ input }) => (input as SearchRetrievalInput).params),
  };
}

/** `count` documents: doc-1, doc-2, and so on. */
export const testDocuments = (
  count: number,
  fields: Partial<SearchDocument> = {},
): SearchDocument[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `doc-${index + 1}`,
    ...fields,
  }));
