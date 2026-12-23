import { Effect, Result } from "effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { mapMutationsWithConcurrencyEffect } from "../../core/utils/map-with-concurrency";
import type { Json } from "@app/common/features/core/database/database.types";
import {
  areContentEmbeddingsDisabled,
  cleanText,
  generateEmbeddingsInBatches,
  insertResolvedEmbeddings,
  logContentEmbeddingsDisabledOnce,
} from "../indexing/shared/embeddings";
import type {
  ContentEmbeddingLogicDeps,
  ContentEmbeddingType,
  PendingEmbedding,
  ResolvedEmbedding,
} from "../indexing/shared/types";
import { getContentEmbeddingConcurrencyLimiter } from "../utils/content-embedding-concurrency";

export type SyncAndEmbedContentEntityInput = {
  deps: FunctionHandlerDeps;
  entityId: string;
  billingUserId?: string | null;
  embedPendingChunks: boolean;
  deleteStaleWhenEmpty?: boolean;
  batchSize?: number;
  concurrency?: number;
  errorLabel?: string;
  signal?: AbortSignal;
};

type ContentEntityEmbeddingOperationDeps = ContentEmbeddingLogicDeps &
  Pick<FunctionHandlerDeps, "userId">;

export type SyncAndEmbedContentEntityResult = {
  embeddingUpdated: boolean;
};

type SearchChunkRow = {
  id: string;
  chunk_type: string;
  ordinal: number;
  text: string;
  metadata: Json | null;
  embedding_status: string | null;
  model_version: string | null;
  embedding_updated_at: string | null;
  selectorMetadata?: Json | null;
};

type ContentEmbeddingItem = PendingEmbedding & {
  chunkIndex: number;
  searchChunkId: string;
  selectorMetadata?: Json | null;
};

type EmbeddingItemFailure = {
  searchChunkId?: string;
  error: unknown;
};

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function getChunkRole(chunk: SearchChunkRow): ContentEmbeddingType {
  const metadata = isObjectRecord(chunk.metadata) ? chunk.metadata : {};
  if (typeof metadata.chunk_role === "string") {
    return metadata.chunk_role as ContentEmbeddingType;
  }

  if (chunk.chunk_type === "transcript_chunk") {
    return "video_transcript";
  }
  if (chunk.chunk_type === "title") {
    return "title";
  }
  if (chunk.chunk_type === "summary") {
    return "summary";
  }
  if (chunk.chunk_type === "image_description") {
    return "imageDescription";
  }
  return "chunk";
}

function getRecordString(
  record: Record<string, unknown>,
  key: string,
): string | null {
  const value = record[key];
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}

function getImageDescriptionSource(item: ContentEmbeddingItem): string | null {
  const chunkMetadata = isObjectRecord(item.metadata) ? item.metadata : {};
  const selectorMetadata = isObjectRecord(item.selectorMetadata)
    ? item.selectorMetadata
    : {};

  return (
    getRecordString(chunkMetadata, "image_description_source") ??
    getRecordString(selectorMetadata, "image_description_source")
  );
}

function isImageBackedDescription(item: ContentEmbeddingItem): boolean {
  const source = getImageDescriptionSource(item);
  return (
    source === "extracted_pdf_image" || source === "referenced_image_asset"
  );
}

function getImageSelectorId(item: ContentEmbeddingItem): string | null {
  const chunkMetadata = isObjectRecord(item.metadata) ? item.metadata : {};

  return (
    item.sourceContentEntityId?.trim() ??
    getRecordString(chunkMetadata, "anchor_selector_content_id")
  );
}

async function loadSelectorMetadataBySearchChunkId(params: {
  deps: ContentEmbeddingLogicDeps;
  searchChunkIds: string[];
}): Promise<Map<string, Json | null>> {
  if (params.searchChunkIds.length === 0) {
    return new Map();
  }

  const anchorRows =
    await params.deps.storage.search.getPrimarySearchChunkAnchors(
      params.searchChunkIds,
    );

  const selectorIds = [
    ...new Set(
      (anchorRows ?? [])
        .map((row) => row.selector_content_entity_id)
        .filter(
          (id): id is string => typeof id === "string" && id.trim().length > 0,
        ),
    ),
  ];
  if (selectorIds.length === 0) {
    return new Map();
  }

  const selectorRows =
    await params.deps.storage.search.getContentEntityMetadataByIds(selectorIds);

  const metadataBySelectorId = new Map(
    (selectorRows ?? []).map((row) => [row.id, row.metadata]),
  );

  return new Map(
    (anchorRows ?? []).flatMap((row) => {
      const metadata = metadataBySelectorId.get(row.selector_content_entity_id);
      return metadata === undefined ? [] : [[row.search_chunk_id, metadata]];
    }),
  );
}

async function fetchContentEntityImageContext(params: {
  deps: ContentEmbeddingLogicDeps;
  entityId: string;
}): Promise<{ userId: string | null }> {
  return {
    userId: await params.deps.storage.search.getContentEntityUserId(
      params.entityId,
    ),
  };
}

function buildImageAssetCandidatePaths(params: {
  entityId: string;
  assetId: string;
  userId: string | null;
}): string[] {
  return [
    `images/global/${params.assetId}`,
    `pdf-assets/${params.entityId}/images/${params.assetId}`,
    ...(params.userId ? [`images/${params.userId}/${params.assetId}`] : []),
    `images/content-images/${params.assetId}`,
  ];
}

async function fetchImageDataUrlForEmbedding(params: {
  deps: ContentEmbeddingLogicDeps;
  entityId: string;
  userId: string | null;
  assetId: string;
}): Promise<string> {
  const errors: string[] = [];
  for (const path of buildImageAssetCandidatePaths(params)) {
    try {
      const image = await params.deps.downloadAnalysisImage(path);
      return `data:${image.mimeType};base64,${image.bytesBase64}`;
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }

  throw new Error(
    `Failed to fetch image asset for embedding: ${params.assetId}${
      errors.length > 0 ? ` (${errors.join("; ")})` : ""
    }`,
  );
}

async function generateImageDescriptionEmbedding(params: {
  deps: ContentEmbeddingLogicDeps;
  item: ContentEmbeddingItem;
  entityId: string;
  assetUserId: string | null;
  billingUserId: string | null;
}): Promise<ResolvedEmbedding> {
  const imageSelectorId = getImageSelectorId(params.item);
  if (!imageSelectorId) {
    throw new Error(
      `Missing image selector ID for image_description search chunk ${params.item.searchChunkId}`,
    );
  }

  const imageUrl = await fetchImageDataUrlForEmbedding({
    deps: params.deps,
    entityId: params.entityId,
    userId: params.assetUserId,
    assetId: imageSelectorId,
  });
  if (!params.deps.services.openRouter.generateImageEmbedding) {
    throw new Error("OpenRouter image embedding support is unavailable");
  }

  return {
    type: params.item.type,
    sourceContentEntityId: params.item.sourceContentEntityId,
    searchChunkId: params.item.searchChunkId,
    id: params.item.id,
    sourceText: params.item.text,
    embedding: await params.deps.services.openRouter.generateImageEmbedding(
      imageUrl,
      params.deps.aiBillingWorkflow.getContentProcessingBillingContext({
        processingJobId: params.entityId,
        userId: params.billingUserId,
      }),
    ),
  };
}

function generateResolvedEmbeddingsForEntityEffect(params: {
  deps: ContentEntityEmbeddingOperationDeps;
  items: ContentEmbeddingItem[];
  entityId: string;
  billingUserId: string | null;
  batchSize?: number;
  concurrency?: number;
  errorLabel: string;
  signal?: AbortSignal;
}): Effect.Effect<
  {
    resolvedEmbeddings: ResolvedEmbedding[];
    failures: EmbeddingItemFailure[];
  },
  unknown
> {
  return Effect.gen(function* () {
    const imageItems = params.items.filter(
      (item) =>
        item.type === "imageDescription" && isImageBackedDescription(item),
    );
    const textItems = params.items.filter(
      (item) =>
        item.type !== "imageDescription" || !isImageBackedDescription(item),
    );
    const entityContext = yield* Effect.tryPromise({
      try: () =>
        fetchContentEntityImageContext({
          deps: params.deps,
          entityId: params.entityId,
        }),
      catch: (error) => error,
    });
    const billingUserId = params.billingUserId ?? entityContext.userId;
    const failures: EmbeddingItemFailure[] = [];
    const textEmbeddings =
      textItems.length > 0
        ? yield* Effect.tryPromise({
            try: () =>
              generateEmbeddingsInBatches({
                deps: params.deps,
                userId: billingUserId,
                items: textItems,
                batchSize: params.batchSize,
                concurrency: params.concurrency,
                errorLabel: params.errorLabel,
                throwOnFailure: false,
                onEmbeddingError: (error, searchChunkId) =>
                  failures.push({ error, searchChunkId }),
                signal: params.signal,
              }),
            catch: (error) => error,
          })
        : [];

    if (imageItems.length === 0) {
      return { resolvedEmbeddings: textEmbeddings, failures };
    }

    const limiter = getContentEmbeddingConcurrencyLimiter(
      params.deps.services.contentEmbeddingConcurrency,
    );
    const imageResults = yield* mapMutationsWithConcurrencyEffect({
      items: imageItems,
      concurrency: params.concurrency ?? limiter.maxConcurrency,
      mapper: (item) =>
        Effect.result(
          limiter.runEffect(async () => {
            params.signal?.throwIfAborted();
            return generateImageDescriptionEmbedding({
              deps: params.deps,
              item,
              entityId: params.entityId,
              assetUserId: entityContext.userId,
              billingUserId,
            });
          }),
        ),
    });
    const imageEmbeddings: ResolvedEmbedding[] = [];
    for (let index = 0; index < imageResults.length; index += 1) {
      const result = imageResults[index];
      if (Result.isSuccess(result)) {
        imageEmbeddings.push(result.success);
      } else {
        failures.push({
          searchChunkId: imageItems[index]?.searchChunkId,
          error: result.failure,
        });
      }
    }

    return {
      resolvedEmbeddings: [...textEmbeddings, ...imageEmbeddings],
      failures,
    };
  });
}

function getFailureMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Syncs an entity's current search chunks to Qdrant (lexical points, payload
 * user_ids, stale-point deletion fenced by revision, indexed_revision update),
 * then embeds its pending chunks through the process-wide concurrency limiter.
 */
function syncAndEmbedEffect(
  deps: ContentEmbeddingLogicDeps,
  input: Omit<SyncAndEmbedContentEntityInput, "deps"> & {
    userId: string | null;
  },
): Effect.Effect<SyncAndEmbedContentEntityResult, unknown> {
  return Effect.gen(function* () {
    const allSearchChunks = (yield* Effect.tryPromise({
      try: () =>
        deps.storage.search.getSearchChunks({
          contentEntityId: input.entityId,
        }),
      catch: (error) => error,
    })) as SearchChunkRow[];

    const pendingChunks = input.embedPendingChunks
      ? allSearchChunks.filter(
          (chunk) =>
            chunk.embedding_status === "pending" &&
            (chunk.model_version == null || chunk.embedding_updated_at == null),
        )
      : [];

    const persistedChunkIds = new Set<string>();
    const skippedChunkIds = new Set<string>();
    let failureHandled = false;

    return yield* Effect.gen(function* () {
      yield* Effect.tryPromise({
        try: () =>
          deps.searchWorkflow.syncSearchContentChunks({
            entityId: input.entityId,
            chunks: allSearchChunks,
            deleteStaleWhenEmpty: input.deleteStaleWhenEmpty,
          }),
        catch: (error) => error,
      });

      if (!input.embedPendingChunks || pendingChunks.length === 0) {
        return { embeddingUpdated: false };
      }

      if (areContentEmbeddingsDisabled()) {
        logContentEmbeddingsDisabledOnce({
          context: input.errorLabel ?? "index-content",
          logger: deps.services.logger,
        });
        return { embeddingUpdated: false };
      }

      const imageSearchChunkIds = pendingChunks
        .filter((chunk) => chunk.chunk_type === "image_description")
        .map((chunk) => chunk.id);
      const selectorMetadataBySearchChunkId = yield* Effect.tryPromise({
        try: () =>
          loadSelectorMetadataBySearchChunkId({
            deps,
            searchChunkIds: imageSearchChunkIds,
          }),
        catch: (error) => error,
      });

      const candidateItems = pendingChunks
        .map((chunk) => ({
          type: getChunkRole(chunk),
          text: chunk.text,
          metadata: isObjectRecord(chunk.metadata) ? chunk.metadata : undefined,
          selectorMetadata:
            selectorMetadataBySearchChunkId.get(chunk.id) ?? null,
          sourceContentEntityId: isObjectRecord(chunk.metadata)
            ? (getRecordString(chunk.metadata, "anchor_selector_content_id") ??
              undefined)
            : undefined,
          chunkIndex: chunk.ordinal,
          searchChunkId: chunk.id,
        }))
        .sort((a, b) => a.chunkIndex - b.chunkIndex);

      const items: ContentEmbeddingItem[] = [];
      const emptyChunkIds: string[] = [];
      for (const item of candidateItems) {
        const hasEmbeddingInput =
          item.text.trim().length > 0 &&
          ((item.type === "imageDescription" &&
            isImageBackedDescription(item)) ||
            cleanText(item.text).length > 0);
        if (hasEmbeddingInput) {
          items.push(item);
        } else {
          emptyChunkIds.push(item.searchChunkId);
        }
      }

      if (emptyChunkIds.length > 0) {
        yield* Effect.tryPromise({
          try: () =>
            deps.storage.search.skipSearchChunkEmbeddings({
              chunkIds: emptyChunkIds,
              reason: "empty_embedding_input",
            }),
          catch: (error) => error,
        });
        for (const id of emptyChunkIds) {
          skippedChunkIds.add(id);
        }
      }

      if (items.length === 0) {
        return { embeddingUpdated: false };
      }

      const { resolvedEmbeddings, failures } =
        yield* generateResolvedEmbeddingsForEntityEffect({
          deps: { ...deps, userId: input.userId },
          items,
          entityId: input.entityId,
          billingUserId: input.billingUserId ?? input.userId,
          batchSize: input.batchSize,
          concurrency: input.concurrency,
          errorLabel: input.errorLabel ?? "Content embedding error:",
          signal: input.signal,
        });

      const embeddingUpdated = yield* Effect.tryPromise({
        try: () =>
          insertResolvedEmbeddings({
            deps,
            entityId: input.entityId,
            rows: resolvedEmbeddings,
            mode: "pending",
            onChunkPersisted: (searchChunkId) =>
              persistedChunkIds.add(searchChunkId),
          }),
        catch: (error) => error,
      });

      const { signal } = input;
      if (
        signal?.aborted &&
        failures.some(({ error }) => error === signal.reason)
      ) {
        // The catch below fails every chunk without a vector, with one report.
        return yield* Effect.fail(signal.reason);
      }

      if (failures.length > 0) {
        const explicitFailedChunkIds = [
          ...new Set(
            failures
              .map((failure) => failure.searchChunkId)
              .filter(
                (id): id is string =>
                  typeof id === "string" && !persistedChunkIds.has(id),
              ),
          ),
        ];
        const failedChunkIds =
          explicitFailedChunkIds.length > 0
            ? explicitFailedChunkIds
            : items
                .map((item) => item.searchChunkId)
                .filter((id) => !persistedChunkIds.has(id));
        const message = getFailureMessage(failures[0].error);

        yield* Effect.tryPromise({
          try: () =>
            deps.storage.search.failSearchChunkEmbeddings({
              chunkIds: failedChunkIds,
              errorMessage: message,
            }),
          catch: (error) => error,
        });

        for (const failure of failures) {
          deps.services.backendSentry.captureException(failure.error, {
            context: "content-embedding-generation",
            extras: {
              entityId: input.entityId,
              searchChunkId: failure.searchChunkId,
            },
          });
        }

        failureHandled = true;
        return yield* Effect.fail(
          failures[0].error instanceof Error
            ? failures[0].error
            : new Error(message),
        );
      }

      return { embeddingUpdated };
    }).pipe(
      Effect.catch((error) =>
        Effect.gen(function* () {
          if (!failureHandled) {
            const unpersistedPendingIds = pendingChunks
              .map((chunk) => chunk.id)
              .filter(
                (id) => !persistedChunkIds.has(id) && !skippedChunkIds.has(id),
              );
            if (unpersistedPendingIds.length > 0) {
              yield* Effect.tryPromise({
                try: () =>
                  deps.storage.search.failSearchChunkEmbeddings({
                    chunkIds: unpersistedPendingIds,
                    errorMessage: getFailureMessage(error),
                  }),
                catch: (failRecordError) => failRecordError,
              }).pipe(
                Effect.catch((failRecordError) =>
                  Effect.sync(() => {
                    deps.services.backendSentry.captureException(
                      failRecordError,
                      {
                        context: "content-embedding-fail-record",
                        extras: { entityId: input.entityId },
                      },
                    );
                  }),
                ),
              );
            }
            deps.services.backendSentry.captureException(error, {
              context: "content-embedding-execution",
              extras: { entityId: input.entityId },
            });
          }
          return yield* Effect.fail(error);
        }),
      ),
    );
  });
}

export function syncAndEmbedContentEntityEffect(
  input: SyncAndEmbedContentEntityInput,
): Effect.Effect<SyncAndEmbedContentEntityResult, unknown> {
  const { deps, ...rest } = input;
  const { services, storage, aiBillingWorkflow, userId } = deps;
  return syncAndEmbedEffect(
    {
      services,
      storage,
      aiBillingWorkflow,
      searchWorkflow: deps.searchWorkflow,
      downloadAnalysisImage: (path) =>
        deps.imageAnalysisWorkflow.downloadTransformedStorageImage({
          path,
          profile: "analysis",
        }),
    },
    { ...rest, userId },
  );
}
