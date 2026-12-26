import type { embeddingCheckpoints } from "./embedding-checkpoints";
import { Effect, Result } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { FunctionHandlerDeps } from "../../../core/handlers/types";
import {
  attempt,
  attemptSync,
  attemptWrite,
} from "../../../core/utils/attempt";
import { EMBED_MODEL } from "../../utils/constants";
import type {
  EmbeddingProcessingIssue,
  PendingEmbedding,
  ResolvedEmbedding,
} from "./types";
import { DEFAULT_IN_FILTER_BATCH_SIZE, fetchWithInFilter } from "./in-filter";
import { getContentEmbeddingConcurrencyLimiter } from "../../utils/content-embedding-concurrency";

const DEFAULT_BATCH_SIZE = 12;
const DEFAULT_CONCURRENCY = 3;
const REF_REGEX = /\{\{ref-\d+\}\}/g;
const FIXTURE_BUNDLE_EMBEDDING_MISS_PATTERN =
  /^\[fixture-bundle:[^\]]+\] Missing recorded embedding for input:/;
const TEST_OPENROUTER_EMBEDDING_MISS_PATTERN = /^Unexpected embedding input:/;
const DISABLE_CONTENT_EMBEDDINGS_ENV = "DISABLE_CONTENT_EMBEDDINGS";
const EMBEDDING_TEXT_LIMIT = 8000;

export const cleanText = (text: string) => text.replace(REF_REGEX, "").trim();
let hasLoggedContentEmbeddingSkip = false;

type EmbeddingStorageDeps = {
  storage: Pick<FunctionHandlerDeps["storage"], "search" | "searchQdrant">;
};

type EmbeddingGenerationDeps = EmbeddingStorageDeps &
  Pick<FunctionHandlerDeps, "userId"> & {
    services: Pick<
      FunctionHandlerDeps["services"],
      "openRouter" | "contentEmbeddingConcurrency" | "logger"
    >;
    aiBillingWorkflow: Pick<
      FunctionHandlerDeps["aiBillingWorkflow"],
      "getContentProcessingBillingContext"
    >;
  };

type EmbeddingWriteDeps = EmbeddingStorageDeps & {
  services: Pick<FunctionHandlerDeps["services"], "backendSentry">;
};

type EmbeddingWriteOptions = {
  entityId: string;
  /** "pending" also updates chunks that already have an embedding. */
  mode?: "pending" | "missing";
  onChunkPersisted?: (searchChunkId: string) => void;
};

type EmbeddingInput = PendingEmbedding & {
  entityId?: string;
  sourceText: string;
};

function requireQdrantSearchStorage(params: { deps: EmbeddingStorageDeps }) {
  const qdrant = params.deps.storage.searchQdrant;
  if (!qdrant) {
    throw new Error("Qdrant is required for content embedding persistence");
  }
  return qdrant;
}

type RuntimeGlobals = typeof globalThis & {
  process?: { env?: Record<string, string | undefined> };
};

function getRuntimeEnvValue(key: string): string | undefined {
  const runtime = globalThis as RuntimeGlobals;

  return runtime.process?.env?.[key];
}

export function areContentEmbeddingsDisabled(): boolean {
  const value = getRuntimeEnvValue(DISABLE_CONTENT_EMBEDDINGS_ENV)
    ?.trim()
    .toLowerCase();

  return value === "true" || value === "1" || value === "yes";
}

export function logContentEmbeddingsDisabledOnce({
  context,
  logger,
}: {
  context: string;
  logger: LoggerServiceInterface;
}): void {
  if (hasLoggedContentEmbeddingSkip) {
    return;
  }

  hasLoggedContentEmbeddingSkip = true;
  logger.warn("Skipping content embedding generation because it is disabled", {
    context,
    setting: DISABLE_CONTENT_EMBEDDINGS_ENV,
  });
}

function shouldLogEmbeddingError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return true;
  }

  return (
    !FIXTURE_BUNDLE_EMBEDDING_MISS_PATTERN.test(error.message) &&
    !TEST_OPENROUTER_EMBEDDING_MISS_PATTERN.test(error.message)
  );
}

function logEmbeddingError({
  errorLabel,
  error,
  logger,
}: {
  errorLabel: string;
  error: unknown;
  logger: LoggerServiceInterface;
}): void {
  if (!shouldLogEmbeddingError(error)) {
    return;
  }

  logger.error("Content embedding generation failed", {
    context: errorLabel,
    error,
  });
}

function getEmbeddingErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function buildEmbeddingGenerationIssue(params: {
  errors: unknown[];
  itemCount: number;
  embeddingUpdated: boolean;
}): EmbeddingProcessingIssue | undefined {
  if (params.errors.length === 0) {
    return undefined;
  }

  return {
    status: params.embeddingUpdated ? "partial" : "failed",
    stage: "embedding_generation",
    message: getEmbeddingErrorMessage(params.errors[0]),
    needsBackfill: true,
    provider: "openrouter",
    errorCount: params.errors.length,
    itemCount: params.itemCount,
  };
}

const chunkArray = <T>(items: T[], chunkSize: number): T[][] => {
  if (chunkSize <= 0) {
    return [items];
  }

  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += chunkSize) {
    chunks.push(items.slice(i, i + chunkSize));
  }

  return chunks;
};

type InsertPendingEmbeddingsParams = EmbeddingWriteOptions & {
  deps: EmbeddingGenerationDeps &
    EmbeddingWriteDeps & {
      searchWorkflow: Pick<
        FunctionHandlerDeps["searchWorkflow"],
        "prepareSearchContentChunks"
      >;
    };
  userId?: string | null;
  items: Array<PendingEmbedding & { entityId?: string }>;
  batchSize?: number;
  concurrency?: number;
  errorLabel: string;
  checkpoints?: Effect.Success<ReturnType<typeof embeddingCheckpoints>>;
  skipPrepare?: boolean;
  onEmbeddingError?: (error: unknown, searchChunkId?: string) => void;
};

/** The embeddings of the batch that worked. Each other item is reported. */
function generateBatch(
  params: InsertPendingEmbeddingsParams,
  batch: EmbeddingInput[],
): Effect.Effect<ResolvedEmbedding[]> {
  const { deps } = params;
  return Effect.gen(function* () {
    const results = yield* Effect.forEach(
      batch,
      ({ text, metadata: _metadata, ...item }) =>
        Effect.gen(function* () {
          const saved =
            item.searchChunkId &&
            params.checkpoints?.recovered.get(item.searchChunkId);
          if (saved) return { ...item, embedding: saved };
          const processingJobId =
            item.entityId ??
            item.sourceContentEntityId ??
            item.searchChunkId ??
            item.id;
          if (!processingJobId) {
            return yield* Effect.fail(
              new Error(
                "Content embedding requires a stable processing job id",
              ),
            );
          }
          const embedding = yield* attempt(() =>
            deps.services.openRouter.generateEmbedding(
              text,
              deps.aiBillingWorkflow.getContentProcessingBillingContext({
                processingJobId,
                userId: params.userId ?? deps.userId,
              }),
            ),
          );
          return { ...item, embedding };
        }).pipe(Effect.result),
      { concurrency: "unbounded" },
    );
    return results.flatMap((result, index) => {
      if (Result.isSuccess(result)) return [result.success];
      logEmbeddingError({
        errorLabel: params.errorLabel,
        error: result.failure,
        logger: deps.services.logger,
      });
      params.onEmbeddingError?.(result.failure, batch[index]?.searchChunkId);
      return [];
    });
  });
}

export function storeEmbeddings(
  params: EmbeddingWriteOptions & {
    deps: EmbeddingWriteDeps;
    rows: ResolvedEmbedding[];
  },
): Effect.Effect<boolean, unknown> {
  const { deps, entityId } = params;
  const rows = params.rows.flatMap((row) =>
    row.searchChunkId ? [{ ...row, searchChunkId: row.searchChunkId }] : [],
  );
  const store = (row: (typeof rows)[number]) =>
    attempt(() =>
      params.mode === "pending"
        ? deps.storage.search.updateSearchChunkEmbedding({
            searchChunkId: row.searchChunkId,
            modelVersion: EMBED_MODEL,
            sourceText: row.sourceText ?? "",
          })
        : deps.storage.search.writeMissingSearchChunkEmbedding({
            searchChunkId: row.searchChunkId,
            contentEntityId: entityId,
            embedding: "qdrant",
            modelVersion: EMBED_MODEL,
            updatedAt: new Date().toISOString(),
            sourceText: row.sourceText,
          }),
    ).pipe(
      Effect.tap(() =>
        Effect.sync(() => params.onChunkPersisted?.(row.searchChunkId)),
      ),
    );
  return Effect.gen(function* () {
    if (rows.length === 0) return false;
    const qdrant = yield* attemptSync(() => requireQdrantSearchStorage(params));
    const missingIds = yield* qdrant.updateDenseVectors(
      rows.map((row) => ({ id: row.searchChunkId, dense: row.embedding })),
    );

    let updated = false;
    const errors: unknown[] = [];
    for (const row of rows) {
      // Without its vector, a chunk that still exists must stay pending.
      if (missingIds.includes(row.searchChunkId)) continue;
      const stored = yield* Effect.result(store(row));
      if (Result.isSuccess(stored)) {
        updated = stored.success || updated;
        continue;
      }
      if (params.mode !== "pending") return yield* Effect.fail(stored.failure);
      errors.push(stored.failure);
      deps.services.backendSentry.captureException(stored.failure, {
        context: "content-embedding-chunk-persistence",
        extras: { entityId, searchChunkId: row.searchChunkId },
      });
    }
    if (missingIds.length > 0) {
      const existing = yield* attempt(() =>
        deps.storage.search.getSearchChunks({
          contentEntityId: entityId,
          searchChunkIds: missingIds,
        }),
      );
      // The indexing must not end as complete, or no later run embeds these.
      if (existing.length > 0)
        errors.push(
          new Error("A passage lost its search point during the embedding"),
        );
    }
    return errors.length > 0 ? yield* Effect.fail(errors[0]) : updated;
  });
}

function selectMissingItems(
  params: InsertPendingEmbeddingsParams,
): Effect.Effect<EmbeddingInput[], unknown> {
  const uniqueItems = new Map<string, EmbeddingInput>();
  for (const item of params.items) {
    const text = cleanText(item.text).slice(0, EMBEDDING_TEXT_LIMIT);
    if (text.length === 0) continue;
    if (!item.searchChunkId) {
      return Effect.fail(
        new Error("Embedding generation requires a persisted search chunk ID"),
      );
    }
    if (!uniqueItems.has(item.searchChunkId)) {
      uniqueItems.set(item.searchChunkId, {
        ...item,
        sourceText: item.text,
        text,
      });
    }
  }
  if (uniqueItems.size === 0) return Effect.succeed([]);
  return attempt(() =>
    fetchWithInFilter({
      ids: [...uniqueItems.keys()],
      batchSize: DEFAULT_IN_FILTER_BATCH_SIZE,
      fetchByIds: (ids) =>
        params.deps.storage.search.getSearchChunkIdsMissingEmbeddings(ids),
    }),
  ).pipe(
    Effect.map((ids) => {
      const missing = new Set(ids);
      return [...uniqueItems].flatMap(([id, item]) =>
        missing.has(id) ? [item] : [],
      );
    }),
  );
}

/**
 * Reads the passages in batches, because a request with some hundred IDs is
 * refused. A stop starts no further batch.
 */
export function prepareSearchChunks(params: {
  deps: Pick<InsertPendingEmbeddingsParams["deps"], "searchWorkflow"> & {
    storage: {
      search: Pick<FunctionHandlerDeps["storage"]["search"], "getSearchChunks">;
    };
  };
  entityId: string;
  searchChunkIds: string[];
}): Effect.Effect<number | null, unknown> {
  const { deps, entityId } = params;
  return Effect.gen(function* () {
    const batches = yield* Effect.forEach(
      chunkArray(
        [...new Set(params.searchChunkIds)],
        DEFAULT_IN_FILTER_BATCH_SIZE,
      ),
      (searchChunkIds) =>
        attempt(() =>
          deps.storage.search.getSearchChunks({
            contentEntityId: entityId,
            searchChunkIds,
          }),
        ),
    );
    const chunks = batches.flat();
    return yield* deps.searchWorkflow.prepareSearchContentChunks({
      entityId,
      chunks,
    });
  });
}

/**
 * Embeds the chunks that have no embedding yet. An embedding costs credits, so
 * a batch is stored before its place is free, and a stop waits for it. The
 * next run embeds only the rest.
 */
export function insertPendingEmbeddings(
  params: InsertPendingEmbeddingsParams,
): Effect.Effect<boolean, unknown> {
  const { deps, entityId } = params;
  return Effect.gen(function* () {
    if (areContentEmbeddingsDisabled()) {
      logContentEmbeddingsDisabledOnce({
        context: params.errorLabel,
        logger: deps.services.logger,
      });
      return false;
    }

    const searchChunkIds = params.items.flatMap((item) =>
      item.searchChunkId ? [item.searchChunkId] : [],
    );
    if (!params.skipPrepare && searchChunkIds.length > 0) {
      const revision = yield* prepareSearchChunks({
        deps,
        entityId,
        searchChunkIds,
      });
      if (params.checkpoints && params.checkpoints.revision !== revision)
        params.checkpoints.recovered.clear();
    }

    const items = yield* selectMissingItems(params);
    if (items.length === 0) return false;
    const limiter = yield* attemptSync(() =>
      getContentEmbeddingConcurrencyLimiter(
        deps.services.contentEmbeddingConcurrency,
      ),
    );
    const stored = yield* Effect.forEach(
      chunkArray(items, params.batchSize ?? DEFAULT_BATCH_SIZE),
      (batch) =>
        limiter.withPermit(
          generateBatch(params, batch).pipe(
            Effect.flatMap((rows) =>
              Effect.gen(function* () {
                const release =
                  params.checkpoints && rows.length
                    ? yield* params.checkpoints.save(rows)
                    : undefined;
                const updated = yield* storeEmbeddings({ ...params, rows });
                release?.();
                return updated;
              }),
            ),
            Effect.uninterruptible,
          ),
        ),
      { concurrency: params.concurrency ?? DEFAULT_CONCURRENCY },
    );
    return stored.includes(true);
  });
}
