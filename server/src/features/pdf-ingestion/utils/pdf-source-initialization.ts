import { Effect } from "effect";
import {
  attempt,
  attemptWrite,
  DATABASE_RETRY,
  databaseStep,
} from "../../core/utils/attempt";
import type { PdfOpenedJobDocument } from "../types";
import {
  findPdfContentEntityByFingerprint,
  loadPdfContentEntityForInitialize,
  insertCanonicalPdfContentEntity,
  patchContentEntityMetadata,
} from "./pdf-content-entity-operations";
import { finishPdfIngestionJobEnd } from "./pdf-ingestion-completion";
import { savePdfCoverImageBestEffort } from "./pdf-cover-saving";
import type { PdfLoadedSource } from "./pdf-ingestion-helpers";
import { isUniqueConstraintError } from "./pdf-ingestion-errors";
import type {
  PdfIngestionOperationContext,
  PdfInitializeSourceOptions,
  PdfInitializeSourceResult,
} from "./pdf-ingestion-logic-types";
import { contentEntityRowToPdfEntity } from "./pdf-initialize-mapping";
import { PdfInsufficientCreditsError } from "./pdf-insufficient-credits-error";
import {
  createPdfIngestionJobForInitialize,
  initializePdfIngestionJob,
} from "./pdf-job-initialization";
import {
  getPdfIngestionJobEndMessage,
  getPdfIngestionJobUpload,
  type PdfJobUpload,
} from "./pdf-job-options";
import { DEFAULT_PAGE_JOB_MAX_ATTEMPTS } from "./pdf-page-scheduling";
import { mapPdfContentIdDeterministicForWorker } from "./pdf-source-identity";
import {
  canonicalizePdfSourceObjectBestEffort,
  uploadPdfSourceBytes,
  removePdfSourceObjectBestEffort,
} from "./pdf-source-objects";
import {
  loadInitializePdfSourceBytes,
  openPdfSourceDocumentBytes,
} from "./pdf-source-opening";
import { getCanonicalPdfSourceStoragePath } from "./pdf-storage-locations";

type PdfSourceInitializationDeps = Pick<
  PdfIngestionOperationContext,
  | "storage"
  | "logger"
  | "pdfIngestion"
  | "pdfDocumentRenderer"
  | "safeOutboundRequests"
  | "openRouter"
  | "openRouterHeaders"
  | "sourceFetchTimeoutMs"
  | "sourceStorageBucket"
  | "saveContentEntityDeps"
  | "workOwnership"
>;

/** One start for one PDF whose source is loaded and open. */
type PdfSourceRun = Required<PdfInitializeSourceOptions> & {
  userId: string;
  loadedSource: PdfLoadedSource;
  openedDocument: PdfOpenedJobDocument;
};

function storePdfSource(
  deps: PdfSourceInitializationDeps,
  { userId, loadedSource, openedDocument }: PdfSourceRun,
  contentEntityId: string,
): Effect.Effect<string, unknown> {
  const { sourceBytes } = openedDocument;
  const sourceStoragePath = getCanonicalPdfSourceStoragePath({
    contentEntityId,
  });
  return attemptWrite(async () => {
    if (loadedSource.sourceKind === "storage") {
      return canonicalizePdfSourceObjectBestEffort(deps, {
        userId,
        fromPath: loadedSource.sourceStorage.storagePath,
        toPath: sourceStoragePath,
        bytes: sourceBytes,
        bucket: loadedSource.sourceStorage.bucket,
        jobId: "initialize",
      });
    }
    await uploadPdfSourceBytes(deps, {
      userId,
      sourceStoragePath,
      bytes: sourceBytes,
    });
    return sourceStoragePath;
  });
}

function removeUpload(
  deps: PdfSourceInitializationDeps,
  { loadedSource }: PdfSourceRun,
  context: string,
): Effect.Effect<void, unknown> {
  if (loadedSource.sourceKind !== "storage" || loadedSource.belongsToJob) {
    return Effect.void;
  }
  const { bucket, storagePath } = loadedSource.sourceStorage;
  return attemptWrite(() =>
    removePdfSourceObjectBestEffort(deps, { bucket, storagePath, context }),
  );
}

/** The upload that has to move before the job can read its source path. */
function getUploadToMove(
  deps: PdfSourceInitializationDeps,
  { loadedSource }: PdfSourceRun,
  jobSourcePath: string,
): PdfJobUpload | null {
  if (loadedSource.sourceKind !== "storage") return null;
  const { bucket, storagePath } = loadedSource.sourceStorage;
  return storagePath === jobSourcePath
    ? null
    : { bucket: bucket || deps.sourceStorageBucket, storagePath };
}

/** Stores the job of a PDF, gives it the source, and starts its page work. */
function startPdfJob(
  deps: PdfSourceInitializationDeps,
  run: PdfSourceRun,
  params: {
    contentEntityId: string;
    isNew: boolean;
    hasFailed?: boolean;
  },
): Effect.Effect<PdfInitializeSourceResult, unknown> {
  const { payload, openedDocument, pageJobMaxAttempts } = run;
  const { contentEntityId, isNew } = params;
  const jobSourcePath = getCanonicalPdfSourceStoragePath({ contentEntityId });
  return Effect.gen(function* () {
    const jobId = yield* createPdfIngestionJobForInitialize(deps, {
      contentEntityId,
      userId: run.userId,
      sourceStoragePath: jobSourcePath,
      sourceUrl: run.loadedSource.sourceUrl,
      sourceFileName: `${contentEntityId}.pdf`,
      processingRequestId:
        typeof payload.processingRequestId === "string"
          ? payload.processingRequestId
          : undefined,
      upload: getUploadToMove(deps, run, jobSourcePath),
    });
    // The job names the upload, so its worker can also do this move.
    const sourceStoragePath =
      run.loadedSource.sourceKind === "storage"
        ? yield* storePdfSource(deps, run, contentEntityId)
        : jobSourcePath;
    if (params.hasFailed) {
      yield* patchContentEntityMetadata(deps, {
        contentEntityId,
        metadataPatch: { status: "indexing-started", ingestion_error: null },
      });
    }
    const initialization = yield* initializePdfIngestionJob(deps, {
      jobId,
      pageJobMaxAttempts,
      openedDocument,
    });
    if (!initialization.success) {
      return yield* Effect.fail(new Error(initialization.message));
    }
    run.startIngestion(jobId);
    const entity = yield* databaseStep(() =>
      loadPdfContentEntityForInitialize(deps, { contentEntityId }),
    );
    return {
      entity,
      contentEntityId,
      fingerprint: openedDocument.sourceFingerprint,
      isNew,
      jobId,
      sourceStoragePath,
    };
  });
}

function findStoredPdf(
  deps: PdfSourceInitializationDeps,
  { openedDocument: { sourceFingerprint } }: PdfSourceRun,
) {
  return databaseStep(() =>
    findPdfContentEntityByFingerprint(deps, {
      finalContentEntityId: mapPdfContentIdDeterministicForWorker({
        fingerprint: sourceFingerprint,
      }),
      fingerprint: sourceFingerprint,
    }),
  );
}

type StoredPdf = NonNullable<
  Awaited<ReturnType<typeof findPdfContentEntityByFingerprint>>
>;

function describeStoredPdf(
  run: PdfSourceRun,
  entity: StoredPdf,
): PdfInitializeSourceResult {
  return {
    entity: contentEntityRowToPdfEntity(entity),
    contentEntityId: entity.id,
    fingerprint: run.openedDocument.sourceFingerprint,
    isNew: false,
  };
}

function initializeStoredPdf(
  deps: PdfSourceInitializationDeps,
  run: PdfSourceRun,
  entity: StoredPdf,
): Effect.Effect<PdfInitializeSourceResult, unknown> {
  const { loadedSource } = run;
  return Effect.gen(function* () {
    const isIndexed = entity.lifecycle_status === "indexing-done";
    // The status is set before the last indexing, so a job can remain.
    const findActiveJob = deps.storage
      .findActiveIngestionJob(entity.id)
      .pipe(Effect.retry(DATABASE_RETRY));
    let activeJob = yield* findActiveJob;
    // A run of this job only fails it, and a PDF can have one open job.
    const hasEndedJob =
      activeJob !== null &&
      getPdfIngestionJobEndMessage(activeJob) !== undefined;
    if (activeJob && hasEndedJob) {
      yield* finishPdfIngestionJobEnd(deps, activeJob.id);
      activeJob = yield* findActiveJob;
    }
    if (!isIndexed && !activeJob) {
      if (loadedSource.sourceKind === "url") {
        yield* storePdfSource(deps, run, entity.id);
      }
      return yield* startPdfJob(deps, run, {
        contentEntityId: entity.id,
        isNew: false,
        hasFailed: hasEndedJob || entity.lifecycle_status === "failed",
      });
    }
    const isJobSource =
      activeJob &&
      loadedSource.sourceKind === "storage" &&
      [
        activeJob.source_storage_path,
        getPdfIngestionJobUpload(activeJob)?.storagePath,
      ].includes(loadedSource.sourceStorage.storagePath);
    if (!isJobSource) {
      yield* removeUpload(deps, run, "existing-pdf-initialize");
    }
    // The job can be left over from a worker that stopped long ago.
    if (activeJob) run.startIngestion(activeJob.id);
    return describeStoredPdf(run, entity);
  });
}

function initializeNewPdf(
  deps: PdfSourceInitializationDeps,
  run: PdfSourceRun,
): Effect.Effect<PdfInitializeSourceResult, unknown> {
  const { payload, loadedSource, openedDocument } = run;
  const { sourceFingerprint, pdfMetadataPatch } = openedDocument;
  const contentEntityId = mapPdfContentIdDeterministicForWorker({
    fingerprint: sourceFingerprint,
  });
  return Effect.gen(function* () {
    const maxBillablePages = Number(payload.maxBillablePages);
    if (
      payload.maxBillablePages != null &&
      Number.isFinite(maxBillablePages) &&
      Number(pdfMetadataPatch?.page_count ?? 0) > maxBillablePages
    ) {
      yield* removeUpload(deps, run, "insufficient-credits-pdf-initialize");
      return yield* Effect.fail(new PdfInsufficientCreditsError());
    }

    const isUpload = loadedSource.sourceKind === "storage";
    if (!isUpload) yield* storePdfSource(deps, run, contentEntityId);
    const racedEntity = yield* attemptWrite(() =>
      insertCanonicalPdfContentEntity(deps, {
        contentEntityId,
        fingerprint: sourceFingerprint,
        payload,
        pdfMetadataPatch,
        sourceUrl: loadedSource.sourceUrl,
      }),
    ).pipe(
      Effect.as(null),
      Effect.catch((error) =>
        isUniqueConstraintError(error)
          ? findStoredPdf(deps, run).pipe(
              Effect.flatMap((entity) =>
                entity ? Effect.succeed(entity) : Effect.fail(error),
              ),
            )
          : Effect.fail(error),
      ),
    );
    if (!racedEntity) {
      yield* savePdfCoverImageBestEffort(deps, {
        contentEntityId,
        renderCoverImage: () => openedDocument.renderer.renderCover(),
        jobId: "initialize",
        patchMetadata: false,
      });
    }
    if (racedEntity) {
      if (isUpload) yield* storePdfSource(deps, run, contentEntityId);
      return describeStoredPdf(run, racedEntity);
    }
    return yield* startPdfJob(deps, run, { contentEntityId, isNew: true });
  });
}

/** A stop ends the load of the source, but not the store of its PDF. */
export function initializePdfSource(
  deps: PdfSourceInitializationDeps,
  {
    payload,
    startIngestion,
    pageJobMaxAttempts = DEFAULT_PAGE_JOB_MAX_ATTEMPTS,
  }: PdfInitializeSourceOptions,
): Effect.Effect<PdfInitializeSourceResult, unknown> {
  return Effect.gen(function* () {
    const userId =
      typeof payload?.userId === "string" ? payload.userId.trim() : "";
    if (!userId) {
      return yield* Effect.fail(
        new Error("PDF initialization requires a userId"),
      );
    }

    const loadedSource = yield* loadInitializePdfSourceBytes(deps, { payload });
    return yield* Effect.acquireUseRelease(
      attempt(() =>
        openPdfSourceDocumentBytes(deps, {
          sourceBytes: loadedSource.sourceBytes,
        }),
      ),
      (openedDocument) => {
        const run = {
          payload,
          startIngestion,
          pageJobMaxAttempts,
          userId,
          loadedSource,
          openedDocument,
        };
        return findStoredPdf(deps, run).pipe(
          Effect.flatMap((entity) =>
            entity
              ? initializeStoredPdf(deps, run, entity)
              : initializeNewPdf(deps, run),
          ),
          Effect.uninterruptible,
        );
      },
      ({ renderer }) => attempt(() => renderer.destroy()),
    );
  });
}
