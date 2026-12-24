import { Effect } from "effect";
import type {
  IndexingContext,
  IndexingHandlerResult,
  PendingEmbedding,
} from "./types";
import { triggerRegisteredFunctionBestEffort } from "../../../core/utils/internal-function-invocation";
import {
  buildEmbeddingGenerationIssue,
  insertPendingEmbeddings,
} from "./embeddings";
import { syncAndEmbedContentEntityEffect } from "../../logic/content-entity-embedding-logic";
import { attempt, attemptWrite } from "../../../core/utils/attempt";
import {
  buildCanonicalChunkSpecsForIndexing,
  canonicalChunksToPendingEmbeddings,
} from "./canonical-chunks";
import {
  persistSelectorChunks,
  type PersistSelectorChunksResult,
} from "./selector-chunks";
import type { CanonicalChunkSpec, SelectorChunkSpec } from "../../types";
import {
  recordNamedEntityIndexing,
  startNamedEntityIndexing,
  type RecordedNamedEntityIndexing,
} from "./named-entity-indexing";

const DEFAULT_ASYNC_EMBEDDING_BATCH_SIZE = 25;
const DEFAULT_PDF_EMBEDDING_MAX_ATTEMPTS = 5;

async function enqueuePdfEmbeddingJobs(params: {
  context: IndexingContext;
  asyncBatchSize: number;
  selectorBackedPendingEmbeddings: PendingEmbedding[];
}): Promise<void> {
  await params.context.deps.storage.search.deletePdfEmbeddingJobs(
    params.context.row.id,
  );

  if (params.selectorBackedPendingEmbeddings.length === 0) {
    return;
  }

  const rows: Array<{
    entity_id: string;
    user_id: string | null;
    chunk_index_start: number;
    batch_limit: number;
    status: "pending";
    attempts: number;
    max_attempts: number;
  }> = [];

  for (
    let chunkIndexStart = 0;
    chunkIndexStart < params.selectorBackedPendingEmbeddings.length;
    chunkIndexStart += params.asyncBatchSize
  ) {
    rows.push({
      entity_id: params.context.row.id,
      user_id:
        params.context.processingUserId ??
        params.context.deps.userId ??
        params.context.effectiveUserId,
      chunk_index_start: chunkIndexStart,
      batch_limit: Math.min(
        params.asyncBatchSize,
        params.selectorBackedPendingEmbeddings.length - chunkIndexStart,
      ),
      status: "pending",
      attempts: 0,
      max_attempts: DEFAULT_PDF_EMBEDDING_MAX_ATTEMPTS,
    });
  }

  const insertedJobs =
    await params.context.deps.storage.search.createPdfEmbeddingJobs(rows);

  for (const job of insertedJobs ?? []) {
    void triggerRegisteredFunctionBestEffort({
      deps: params.context.deps,
      functionName: "process-pdf-embeddings",
      payload: { job_id: job.id },
      contextLabel: `indexing:process-pdf-embeddings:${job.id}`,
    });
  }
}

type StandardIndexingParams = {
  pendingEmbeddings?: PendingEmbedding[];
  fallbackEmbedText?: string;
  embeddingErrorLabel: string;
  batchSize?: number;
  concurrency?: number;
  asyncEmbeddingsFunctionName?:
    "process-pdf-embeddings" | "process-content-embeddings";
  asyncEmbeddingsBatchSize?: number;
  selectorChunks?: SelectorChunkSpec[];
};

export function buildCanonicalChunks(
  context: IndexingContext,
  row = context.contentRow,
): Effect.Effect<CanonicalChunkSpec[], unknown> {
  return attempt(() =>
    buildCanonicalChunkSpecsForIndexing({
      deps: context.deps,
      contentEntityId: context.row.id,
      contentType: context.effectiveType,
      externalId: context.row.external_id,
      row,
      userId: context.effectiveUserId,
    }),
  );
}

/** Splits the content into its canonical chunks and indexes them. */
export function indexCanonicalContent(
  context: IndexingContext,
  params: Omit<
    StandardIndexingParams,
    "pendingEmbeddings" | "selectorChunks"
  > & {
    row?: Record<string, unknown>;
    /** The chunks that get an embedding. All chunks get a place in the index. */
    selectEmbeddings?: (embeddings: PendingEmbedding[]) => PendingEmbedding[];
  },
): Effect.Effect<IndexingHandlerResult, unknown> {
  const { row, selectEmbeddings = (all) => all, ...rest } = params;
  return buildCanonicalChunks(context, row).pipe(
    Effect.flatMap((selectorChunks) =>
      indexSelectorChunks(context, {
        ...rest,
        selectorChunks,
        pendingEmbeddings: selectEmbeddings(
          canonicalChunksToPendingEmbeddings(selectorChunks),
        ),
      }),
    ),
  );
}

function indexSelectorChunks(
  context: IndexingContext,
  params: StandardIndexingParams,
): Effect.Effect<IndexingHandlerResult, unknown> {
  return Effect.gen(function* () {
    let embeddingUpdated = false;
    const effectivePendingEmbeddings =
      (params.pendingEmbeddings?.length ?? 0) > 0
        ? (params.pendingEmbeddings ?? [])
        : params.fallbackEmbedText
          ? [{ type: "main" as const, text: params.fallbackEmbedText }]
          : [];
    const explicitPendingSearchChunkIds = new Set(
      (params.pendingEmbeddings ?? [])
        .map((embedding) => embedding.searchChunkId)
        .filter((id): id is string => typeof id === "string"),
    );

    let selectorBackedPendingEmbeddings = effectivePendingEmbeddings;
    let persistedSelectorChunks: PersistSelectorChunksResult | null = null;
    let namedEntityIndexing: RecordedNamedEntityIndexing | null = null;
    const shouldQueueContentEmbeddingJobs =
      params.asyncEmbeddingsFunctionName === "process-content-embeddings" &&
      !context.skipEmbeddingsRequested &&
      context.supportsEmbeddings &&
      !context.skipEmbedding;

    const { selectorChunks } = params;
    if (selectorChunks) {
      persistedSelectorChunks = yield* persistSelectorChunks({
        deps: context.deps,
        userId:
          context.processingUserId ??
          context.deps.userId ??
          context.effectiveUserId,
        parentContentEntityId: context.row.id,
        parentContentType: context.effectiveType,
        preserveStaleSelectorRows: context.preserveStaleSelectorRowsRequested,
        selectorChunks,
        queueEmbeddingJobs: shouldQueueContentEmbeddingJobs
          ? {
              batchSize:
                params.asyncEmbeddingsBatchSize ??
                DEFAULT_ASYNC_EMBEDDING_BATCH_SIZE,
            }
          : undefined,
      });
      selectorBackedPendingEmbeddings =
        explicitPendingSearchChunkIds.size > 0
          ? persistedSelectorChunks.chunks.filter((chunk) =>
              explicitPendingSearchChunkIds.has(chunk.searchChunkId),
            )
          : persistedSelectorChunks.chunks;

      namedEntityIndexing = yield* recordNamedEntityIndexing(context);
    }

    if (params.asyncEmbeddingsFunctionName) {
      if (params.asyncEmbeddingsFunctionName === "process-pdf-embeddings") {
        const asyncBatchSize =
          params.asyncEmbeddingsBatchSize ?? DEFAULT_ASYNC_EMBEDDING_BATCH_SIZE;

        if (!context.skipEmbeddingsRequested && context.supportsEmbeddings) {
          yield* attemptWrite(
            () =>
              enqueuePdfEmbeddingJobs({
                context,
                asyncBatchSize,
                selectorBackedPendingEmbeddings,
              }),
            // The old jobs are deleted before the new ones are stored.
          );
        } else if (
          !context.skipEmbeddingsRequested &&
          !context.supportsEmbeddings
        ) {
          context.deps.services.logger.warn(
            "Skipping async embeddings because OpenRouter embeddings are unavailable",
            { entityId: context.row.id },
          );
        }

        startNamedEntityIndexing(context, namedEntityIndexing);
        return {
          ftsUpdated: false,
          embeddingUpdated: false,
        };
      }

      if (params.asyncEmbeddingsFunctionName === "process-content-embeddings") {
        if (!context.skipEmbeddingsRequested && !context.supportsEmbeddings) {
          context.deps.services.logger.warn(
            "Skipping embeddings because OpenRouter embeddings are unavailable",
            { entityId: context.row.id },
          );
        }

        const { embeddingUpdated: entityEmbeddingUpdated } =
          yield* syncAndEmbedContentEntityEffect({
            deps: context.deps,
            entityId: context.row.id,
            billingUserId:
              context.processingUserId ??
              context.deps.userId ??
              context.effectiveUserId,
            embedPendingChunks: shouldQueueContentEmbeddingJobs,
            deleteStaleWhenEmpty: persistedSelectorChunks?.hadPriorIndexRows,
            batchSize: params.batchSize,
            concurrency: params.concurrency,
            errorLabel: params.embeddingErrorLabel,
          });

        startNamedEntityIndexing(context, namedEntityIndexing);
        return {
          ftsUpdated: false,
          embeddingUpdated: entityEmbeddingUpdated,
        };
      }
    }

    if (persistedSelectorChunks != null) {
      yield* syncAndEmbedContentEntityEffect({
        deps: context.deps,
        entityId: context.row.id,
        billingUserId:
          context.processingUserId ??
          context.deps.userId ??
          context.effectiveUserId,
        embedPendingChunks: false,
        deleteStaleWhenEmpty: persistedSelectorChunks.hadPriorIndexRows,
        errorLabel: params.embeddingErrorLabel,
      });
    }

    const skipEmbeddings = context.skipEmbedding;
    const embeddingErrors: unknown[] = [];

    if (!context.skipEmbeddingsRequested && context.supportsEmbeddings) {
      if (!skipEmbeddings && effectivePendingEmbeddings.length > 0) {
        embeddingUpdated = yield* insertPendingEmbeddings({
          deps: context.deps,
          userId:
            context.processingUserId ??
            context.deps.userId ??
            context.effectiveUserId,
          entityId: context.row.id,
          items: selectorBackedPendingEmbeddings,
          batchSize: params.batchSize,
          concurrency: params.concurrency,
          errorLabel: params.embeddingErrorLabel,
          skipPrepare: persistedSelectorChunks != null,
          onEmbeddingError: (error) => embeddingErrors.push(error),
        });
      }
    } else if (
      !skipEmbeddings &&
      !context.skipEmbeddingsRequested &&
      !context.supportsEmbeddings
    ) {
      context.deps.services.logger.warn(
        "Skipping embeddings because OpenRouter embeddings are unavailable",
        { entityId: context.row.id },
      );
    }

    startNamedEntityIndexing(context, namedEntityIndexing);
    return {
      ftsUpdated: false,
      embeddingUpdated,
      embeddingIssue: buildEmbeddingGenerationIssue({
        errors: embeddingErrors,
        itemCount: selectorBackedPendingEmbeddings.length,
        embeddingUpdated,
      }),
    };
  });
}
