import { Effect, Result, Schedule } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { Json } from "@app/common/features/core/database/database.types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt, attemptWrite } from "../../core/utils/attempt";
import {
  areContentEmbeddingsDisabled,
  insertPendingEmbeddings,
  logContentEmbeddingsDisabledOnce,
  storeEmbeddings,
} from "../indexing/shared/embeddings";
import type {
  ContentEmbeddingLogicDeps,
  ContentEmbeddingType,
  PendingEmbedding,
  ResolvedEmbedding,
} from "../indexing/shared/types";
import type {
  ProcessPdfEmbeddingsInput,
  ProcessPdfEmbeddingsLogicInterface,
  PdfEmbeddingRequest,
} from "./types";

const DEFAULT_PDF_EMBEDDING_BATCH_SIZE = 25;
const RETRY_BASE_DELAY_MS = 1_000;
const DATABASE_RETRY = {
  times: 2,
  schedule: Schedule.exponential("500 millis"),
};

export type ProcessPdfEmbeddingsLogicDeps = ContentEmbeddingLogicDeps & {
  storage: Pick<
    FunctionHandlerDeps["storage"],
    "contentProcessing" | "pageInteractions"
  >;
  contentProcessingWorkflow: Pick<
    FunctionHandlerDeps["contentProcessingWorkflow"],
    "markContentProcessingStageFailed"
  >;
};

type ProcessPdfEmbeddingsOperationDeps = ProcessPdfEmbeddingsLogicDeps &
  PdfEmbeddingRequest;

type PdfEmbeddingBatch = {
  entityId: string;
  jobUserId: string | null;
  chunkIndexStart: number;
  limit: number;
};

type PdfEmbeddingJobRow = {
  id: string;
  entity_id: string;
  user_id: string | null;
  chunk_index_start: number;
  batch_limit: number;
  status: string;
  attempts: number;
  max_attempts: number;
};

type ProcessPdfEmbeddingsResult = {
  success: boolean;
  embeddingUpdated: boolean;
  message?: string;
};

type SearchChunkRow = {
  id: string;
  chunk_type: string;
  ordinal: number;
  text: string;
  metadata: Json | null;
};

type PdfEmbeddingItem = PendingEmbedding & {
  chunkIndex: number;
  searchChunkId: string;
};

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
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

function getImageDescriptionSource(item: PdfEmbeddingItem): string | null {
  return getRecordString(
    isObjectRecord(item.metadata) ? item.metadata : {},
    "image_description_source",
  );
}

function isImageBackedDescription(item: PdfEmbeddingItem): boolean {
  const source = getImageDescriptionSource(item);
  return (
    source === "extracted_pdf_image" || source === "referenced_image_asset"
  );
}

function getImageSelectorId(item: PdfEmbeddingItem): string | null {
  return (
    item.sourceContentEntityId?.trim() ??
    getRecordString(
      isObjectRecord(item.metadata) ? item.metadata : {},
      "anchor_selector_content_id",
    )
  );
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
  item: PdfEmbeddingItem;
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

/**
 * Embeds the chunks of a batch that have no embedding yet. Embeddings that
 * worked are stored before one that failed ends the batch, so a retry repeats
 * only that.
 */
function embedBatch(
  { entityId, jobUserId, chunkIndexStart, limit }: PdfEmbeddingBatch,
  deps: ProcessPdfEmbeddingsOperationDeps,
): Effect.Effect<{ embeddingUpdated: boolean; message?: string }, unknown> {
  return Effect.gen(function* () {
    const entityRow = yield* attempt(() =>
      deps.storage.search.getContentEntityIdentity(entityId),
    );
    if (!entityRow || entityRow.type !== "pdf") {
      return yield* Effect.fail(
        new Error("No-op: entity is missing or not a PDF"),
      );
    }
    const assetUserId =
      typeof entityRow.user_id === "string" ? entityRow.user_id : null;
    const billingUserId = jobUserId ?? deps.userId ?? assetUserId;

    const chunks = ((yield* attempt(() =>
      deps.storage.search.getSearchChunks({
        contentEntityId: entityId,
        onlyMissingEmbeddings: true,
        ordinalStart: chunkIndexStart,
        ordinalEnd: chunkIndexStart + limit,
      }),
    )) ?? []) as SearchChunkRow[];
    const items = getEmbeddingItems(chunks, { chunkIndexStart, limit });
    if (items.length === 0) {
      return {
        embeddingUpdated: false,
        message: "No-op: no PDF chunks in requested batch",
      };
    }

    if (areContentEmbeddingsDisabled()) {
      logContentEmbeddingsDisabledOnce({
        context: "process-pdf-embeddings",
        logger: deps.services.logger,
      });
      return {
        embeddingUpdated: false,
        message: "No-op: content embeddings are disabled",
      };
    }

    yield* attemptWrite(() =>
      deps.searchWorkflow.prepareSearchContentChunks({ entityId, chunks }),
    );
    const embeddingErrors: unknown[] = [];
    const isImage = (item: PdfEmbeddingItem) =>
      item.type === "imageDescription" && isImageBackedDescription(item);
    const textUpdated = yield* insertPendingEmbeddings({
      deps,
      userId: billingUserId,
      entityId,
      items: items.filter((item) => !isImage(item)),
      errorLabel: "PDF async embedding error:",
      skipPrepare: true,
      onEmbeddingError: (error) => embeddingErrors.push(error),
    });
    const imagesUpdated = yield* Effect.forEach(
      items.filter(isImage),
      (item) =>
        Effect.gen(function* () {
          const generated = yield* Effect.result(
            attempt(() =>
              generateImageDescriptionEmbedding({
                deps,
                item,
                entityId,
                assetUserId,
                billingUserId,
              }),
            ),
          );
          if (Result.isSuccess(generated)) {
            return yield* storeEmbeddings({
              deps,
              entityId,
              rows: [generated.success],
            });
          }
          embeddingErrors.push(generated.failure);
          return false;
          // A paid embedding is stored before a stop ends the batch.
        }).pipe(Effect.uninterruptible),
      { concurrency: "unbounded" },
    );
    if (embeddingErrors.length > 0) {
      return yield* Effect.fail(embeddingErrors[0]);
    }
    return { embeddingUpdated: textUpdated || imagesUpdated.includes(true) };
  });
}

function getEmbeddingItems(
  chunks: SearchChunkRow[],
  range: Pick<PdfEmbeddingBatch, "chunkIndexStart" | "limit">,
): PdfEmbeddingItem[] {
  return chunks
    .map((chunk) => {
      const metadata = isObjectRecord(chunk.metadata) ? chunk.metadata : {};
      const chunkRole =
        typeof metadata.chunk_role === "string"
          ? metadata.chunk_role
          : chunk.chunk_type === "transcript_chunk"
            ? "video_transcript"
            : chunk.chunk_type === "title"
              ? "title"
              : chunk.chunk_type === "summary"
                ? "summary"
                : chunk.chunk_type === "image_description"
                  ? "imageDescription"
                  : "chunk";

      return {
        type: chunkRole as ContentEmbeddingType,
        text: chunk.text,
        metadata,
        sourceContentEntityId:
          getRecordString(metadata, "anchor_selector_content_id") ?? undefined,
        chunkIndex: chunk.ordinal,
        searchChunkId: chunk.id,
      };
    })
    .filter(
      (chunk) =>
        chunk.text.trim().length > 0 &&
        chunk.chunkIndex >= range.chunkIndexStart &&
        chunk.chunkIndex < range.chunkIndexStart + range.limit,
    )
    .sort((a, b) => a.chunkIndex - b.chunkIndex);
}

function updateJob(
  deps: ProcessPdfEmbeddingsOperationDeps,
  ...[params]: Parameters<
    ProcessPdfEmbeddingsOperationDeps["storage"]["search"]["updatePdfEmbeddingJob"]
  >
): Effect.Effect<void, unknown> {
  return attemptWrite(() =>
    deps.storage.search.updatePdfEmbeddingJob(params),
  ).pipe(Effect.retry(DATABASE_RETRY));
}

/**
 * Shows the failure on the PDF and on its saves. The next save of a failed PDF
 * indexes it again and embeds only the chunks without an embedding.
 */
function showFailure(
  deps: ProcessPdfEmbeddingsOperationDeps,
  entityId: string,
  error: unknown,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const requestIds = yield* deps.storage.search
      .listPdfProcessingRequestIds(entityId)
      .pipe(Effect.retry(DATABASE_RETRY));
    yield* Effect.forEach(
      requestIds,
      (requestId) =>
        attemptWrite(() =>
          deps.contentProcessingWorkflow.markContentProcessingStageFailed({
            deps,
            requestId,
            stage: "indexing",
            error,
          }),
        ).pipe(Effect.retry(DATABASE_RETRY)),
      { discard: true },
    );
    yield* attemptWrite(() =>
      deps.storage.pageInteractions.setContentEntityMetadataStatus({
        contentEntityId: entityId,
        status: "failed",
      }),
    ).pipe(Effect.retry(DATABASE_RETRY));
  });
}

function processJob(
  job: PdfEmbeddingJobRow,
  deps: ProcessPdfEmbeddingsOperationDeps,
): Effect.Effect<ProcessPdfEmbeddingsResult, unknown> {
  const batch: PdfEmbeddingBatch = {
    entityId: job.entity_id,
    jobUserId: job.user_id,
    chunkIndexStart: Math.max(0, job.chunk_index_start),
    limit: Math.max(1, job.batch_limit),
  };
  return Effect.gen(function* () {
    yield* updateJob(deps, {
      jobId: job.id,
      patch: {
        status: "running",
        started_at: new Date().toISOString(),
        finished_at: null,
        last_error: null,
      },
    });
    for (let attempts = job.attempts + 1; ; attempts += 1) {
      const embedded = yield* Effect.result(embedBatch(batch, deps));
      if (Result.isSuccess(embedded)) {
        yield* updateJob(deps, {
          jobId: job.id,
          patch: {
            status: "completed",
            finished_at: new Date().toISOString(),
            last_error: null,
          },
        });
        return { success: true, ...embedded.success };
      }
      const error = embedded.failure;
      const message = error instanceof Error ? error.message : String(error);
      const failed = attempts >= job.max_attempts;
      yield* updateJob(deps, {
        jobId: job.id,
        patch: {
          status: failed ? "failed" : "running",
          attempts,
          last_error: message,
          finished_at: failed ? new Date().toISOString() : null,
        },
      });
      if (failed) {
        deps.services.backendSentry.captureException(error, {
          context: "pdf-embedding-batch-failed",
          extras: { jobId: job.id, entityId: job.entity_id },
        });
        yield* showFailure(deps, job.entity_id, error);
        return { success: false, embeddingUpdated: false, message };
      }
      yield* Effect.sleep(RETRY_BASE_DELAY_MS * 2 ** (attempts - 1));
    }
  });
}

function processPdfEmbeddings(
  input: ProcessPdfEmbeddingsInput,
  deps: ProcessPdfEmbeddingsOperationDeps,
): Effect.Effect<ProcessPdfEmbeddingsResult, unknown> {
  return Effect.gen(function* () {
    const jobId = input.job_id?.trim();
    if (jobId) {
      const job = yield* attempt(() =>
        deps.storage.search.getPdfEmbeddingJob(jobId),
      ).pipe(Effect.retry(DATABASE_RETRY));
      if (!job) {
        return {
          success: true,
          embeddingUpdated: false,
          message: "No-op: embedding job not found",
        };
      }
      if (["completed", "failed", "cancelled"].includes(job.status)) {
        return {
          success: true,
          embeddingUpdated: false,
          message: `No-op: embedding job already finalized with status ${job.status}`,
        };
      }
      return yield* processJob(job, deps);
    }

    const entityId = input.entity_id?.trim();
    if (!entityId) {
      return {
        success: true,
        embeddingUpdated: false,
        message: "No entity_id provided",
      };
    }
    const embedded = yield* embedBatch(
      {
        entityId,
        jobUserId: null,
        chunkIndexStart: Math.max(0, input.chunk_index_start ?? 0),
        limit: Math.max(1, input.limit ?? DEFAULT_PDF_EMBEDDING_BATCH_SIZE),
      },
      deps,
    );
    return { success: true, ...embedded };
  });
}

export class ProcessPdfEmbeddingsLogic
  extends Logic<ProcessPdfEmbeddingsLogicDeps, Record<string, never>>
  implements ProcessPdfEmbeddingsLogicInterface
{
  constructor(deps: ProcessPdfEmbeddingsLogicDeps) {
    super({
      deps,
      initialState: {},
    });
  }

  execute(input: ProcessPdfEmbeddingsInput, request: PdfEmbeddingRequest) {
    return processPdfEmbeddings(input, { ...this.deps, ...request });
  }
}
