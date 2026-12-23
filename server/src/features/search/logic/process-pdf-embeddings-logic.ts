import { Effect, Result, Schedule } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { Json } from "@app/common/features/core/database/database.types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import {
  areContentEmbeddingsDisabled,
  generateEmbeddingsInBatches,
  insertPendingEmbeddings,
  insertResolvedEmbeddings,
  logContentEmbeddingsDisabledOnce,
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

function attempt<A>(work: () => Promise<A>): Effect.Effect<A, unknown> {
  return Effect.tryPromise({ try: work, catch: (error) => error });
}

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

async function generateResolvedEmbeddingsForPdfJob(params: {
  deps: ProcessPdfEmbeddingsOperationDeps;
  items: PdfEmbeddingItem[];
  entityId: string;
  assetUserId: string | null;
  billingUserId: string | null;
  onEmbeddingError: (error: unknown) => void;
}): Promise<ResolvedEmbedding[]> {
  const imageItems = params.items.filter(
    (item) =>
      item.type === "imageDescription" && isImageBackedDescription(item),
  );
  const textItems = params.items.filter(
    (item) =>
      item.type !== "imageDescription" || !isImageBackedDescription(item),
  );
  const textEmbeddings =
    textItems.length > 0
      ? await generateEmbeddingsInBatches({
          deps: params.deps,
          userId: params.billingUserId,
          items: textItems,
          errorLabel: "PDF async embedding error:",
          onEmbeddingError: params.onEmbeddingError,
        })
      : [];
  const imageEmbeddings = await Promise.allSettled(
    imageItems.map((item) =>
      generateImageDescriptionEmbedding({
        deps: params.deps,
        item,
        entityId: params.entityId,
        assetUserId: params.assetUserId,
        billingUserId: params.billingUserId,
      }),
    ),
  );

  return [
    ...textEmbeddings,
    ...imageEmbeddings.flatMap((result) => {
      if (result.status === "fulfilled") return [result.value];
      params.onEmbeddingError(result.reason);
      return [];
    }),
  ];
}

/**
 * Embeds the chunks of a batch that have no embedding yet. Embeddings that
 * worked are stored before one that failed throws, so a retry repeats only that.
 */
async function embedBatch(
  { entityId, jobUserId, chunkIndexStart, limit }: PdfEmbeddingBatch,
  deps: ProcessPdfEmbeddingsOperationDeps,
): Promise<{ embeddingUpdated: boolean; message?: string }> {
  const entityRow =
    await deps.storage.search.getContentEntityIdentity(entityId);

  if (!entityRow || entityRow.type !== "pdf") {
    throw new Error("No-op: entity is missing or not a PDF");
  }
  const entityUserId =
    typeof entityRow.user_id === "string" ? entityRow.user_id : null;
  const billingUserId = jobUserId ?? deps.userId ?? entityUserId;

  const searchChunkRows = await deps.storage.search.getSearchChunks({
    contentEntityId: entityId,
    onlyMissingEmbeddings: true,
    ordinalStart: chunkIndexStart,
    ordinalEnd: chunkIndexStart + limit,
  });

  if ((searchChunkRows ?? []).length === 0) {
    return {
      embeddingUpdated: false,
      message: "No-op: no PDF chunks in requested batch",
    };
  }

  const items = ((searchChunkRows ?? []) as SearchChunkRow[])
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
    .filter((chunk) => chunk.text.trim().length > 0)
    .filter(
      (chunk) =>
        chunk.chunkIndex >= chunkIndexStart &&
        chunk.chunkIndex < chunkIndexStart + limit,
    )
    .sort((a, b) => a.chunkIndex - b.chunkIndex);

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

  const embeddingErrors: unknown[] = [];
  const onEmbeddingError = (error: unknown) => {
    embeddingErrors.push(error);
  };
  const hasImageDescriptionItems = items.some(
    (item) => item.type === "imageDescription",
  );
  if (hasImageDescriptionItems) {
    await deps.searchWorkflow.prepareSearchContentChunks({
      entityId,
      chunks: searchChunkRows,
    });
  }
  const embeddingUpdated = hasImageDescriptionItems
    ? await insertResolvedEmbeddings({
        deps,
        entityId,
        rows: await generateResolvedEmbeddingsForPdfJob({
          deps,
          items,
          entityId,
          assetUserId: entityUserId,
          billingUserId,
          onEmbeddingError,
        }),
      })
    : await insertPendingEmbeddings({
        deps,
        userId: billingUserId,
        entityId,
        items,
        errorLabel: "PDF async embedding error:",
        onEmbeddingError,
      });
  if (embeddingErrors.length > 0) throw embeddingErrors[0];
  return { embeddingUpdated };
}

function updateJob(
  deps: ProcessPdfEmbeddingsOperationDeps,
  ...[params]: Parameters<
    ProcessPdfEmbeddingsOperationDeps["storage"]["search"]["updatePdfEmbeddingJob"]
  >
): Effect.Effect<void, unknown> {
  return attempt(() => deps.storage.search.updatePdfEmbeddingJob(params)).pipe(
    Effect.retry(DATABASE_RETRY),
  );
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
    const requestIds = yield* attempt(() =>
      deps.storage.search.listPdfProcessingRequestIds(entityId),
    ).pipe(Effect.retry(DATABASE_RETRY));
    yield* Effect.forEach(
      requestIds,
      (requestId) =>
        attempt(() =>
          deps.contentProcessingWorkflow.markContentProcessingStageFailed({
            deps,
            requestId,
            stage: "indexing",
            error,
          }),
        ).pipe(Effect.retry(DATABASE_RETRY)),
      { discard: true },
    );
    yield* attempt(() =>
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
      const embedded = yield* Effect.result(
        attempt(() => embedBatch(batch, deps)),
      );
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
    const embedded = yield* attempt(() =>
      embedBatch(
        {
          entityId,
          jobUserId: null,
          chunkIndexStart: Math.max(0, input.chunk_index_start ?? 0),
          limit: Math.max(1, input.limit ?? DEFAULT_PDF_EMBEDDING_BATCH_SIZE),
        },
        deps,
      ),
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
