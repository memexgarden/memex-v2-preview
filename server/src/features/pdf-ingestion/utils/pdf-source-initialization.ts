import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import {
  findPdfContentEntityByFingerprint,
  loadPdfContentEntityForInitialize,
  insertCanonicalPdfContentEntity,
  patchContentEntityMetadata,
} from "./pdf-content-entity-operations";
import { savePdfCoverImageBestEffort } from "./pdf-cover-saving";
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
>;

export async function initializePdfSource(
  deps: PdfSourceInitializationDeps,
  {
    payload,
    startIngestion,
    pageJobMaxAttempts = DEFAULT_PAGE_JOB_MAX_ATTEMPTS,
  }: PdfInitializeSourceOptions,
): Promise<PdfInitializeSourceResult> {
  const userId =
    typeof payload?.userId === "string" ? payload.userId.trim() : "";
  if (!userId) {
    throw new Error("PDF initialization requires a userId");
  }

  const loadedSource = await loadInitializePdfSourceBytes(deps, {
    payload,
  });
  const openedDocument = await openPdfSourceDocumentBytes(deps, {
    sourceBytes: loadedSource.sourceBytes,
  });
  try {
    const { sourceFingerprint, pdfMetadataPatch, sourceBytes } = openedDocument;
    const contentEntityId = mapPdfContentIdDeterministicForWorker({
      fingerprint: sourceFingerprint,
    });
    const existingEntity = await findPdfContentEntityByFingerprint(deps, {
      finalContentEntityId: contentEntityId,
      fingerprint: sourceFingerprint,
    });

    if (existingEntity?.id) {
      const existingIsIndexed =
        existingEntity.lifecycle_status === "indexing-done";
      const existingActiveJob = existingIsIndexed
        ? null
        : await deps.storage.findActiveIngestionJob(existingEntity.id);
      if (!existingIsIndexed && !existingActiveJob?.id) {
        let sourceStoragePath = getCanonicalPdfSourceStoragePath({
          contentEntityId: existingEntity.id,
        });
        const sourceFileName = `${existingEntity.id}.pdf`;
        if (loadedSource.sourceKind === "storage") {
          sourceStoragePath = await canonicalizePdfSourceObjectBestEffort(
            deps,
            {
              userId,
              fromPath: loadedSource.sourceStorage.storagePath,
              toPath: sourceStoragePath,
              bytes: sourceBytes,
              bucket: loadedSource.sourceStorage.bucket,
              jobId: "initialize",
            },
          );
        } else {
          await uploadPdfSourceBytes(deps, {
            userId,
            sourceStoragePath,
            bytes: sourceBytes,
          });
        }
        const jobId = await createPdfIngestionJobForInitialize(deps, {
          contentEntityId: existingEntity.id,
          userId,
          sourceStoragePath,
          sourceUrl: loadedSource.sourceUrl,
          sourceFileName,
          processingRequestId:
            typeof payload?.processingRequestId === "string"
              ? payload.processingRequestId
              : undefined,
        });
        if (existingEntity.lifecycle_status === "failed") {
          await patchContentEntityMetadata(deps, {
            contentEntityId: existingEntity.id,
            metadataPatch: {
              status: "indexing-started",
              ingestion_error: null,
            },
          });
        }
        const initialization = await runBoundaryEffect(
          initializePdfIngestionJob(deps, {
            jobId,
            pageJobMaxAttempts,
            openedDocument,
          }),
        );
        if (!initialization.success) {
          throw new Error(initialization.message);
        }
        startIngestion(jobId);
        const refreshedEntity = await loadPdfContentEntityForInitialize(deps, {
          contentEntityId: existingEntity.id,
        });
        return {
          entity: refreshedEntity,
          contentEntityId: existingEntity.id,
          fingerprint: sourceFingerprint,
          isNew: false,
          jobId,
          sourceStoragePath,
        };
      }
      // The job can be left over from a worker that stopped long ago.
      if (existingActiveJob?.id) startIngestion(existingActiveJob.id);
      if (loadedSource.sourceKind === "storage") {
        await removePdfSourceObjectBestEffort(deps, {
          bucket: loadedSource.sourceStorage.bucket,
          storagePath: loadedSource.sourceStorage.storagePath,
          context: "existing-pdf-initialize",
        });
      }
      return {
        entity: contentEntityRowToPdfEntity(existingEntity),
        contentEntityId: existingEntity.id,
        fingerprint: sourceFingerprint,
        isNew: false,
      };
    }

    const maxBillablePages = Number(payload?.maxBillablePages);
    if (
      payload?.maxBillablePages != null &&
      Number.isFinite(maxBillablePages) &&
      Number(pdfMetadataPatch?.page_count ?? 0) > maxBillablePages
    ) {
      if (loadedSource.sourceKind === "storage") {
        await removePdfSourceObjectBestEffort(deps, {
          bucket: loadedSource.sourceStorage.bucket,
          storagePath: loadedSource.sourceStorage.storagePath,
          context: "insufficient-credits-pdf-initialize",
        });
      }
      throw new PdfInsufficientCreditsError();
    }

    let sourceStoragePath = getCanonicalPdfSourceStoragePath({
      contentEntityId,
    });
    const sourceFileName = `${contentEntityId}.pdf`;
    if (loadedSource.sourceKind === "storage") {
      sourceStoragePath = await canonicalizePdfSourceObjectBestEffort(deps, {
        userId,
        fromPath: loadedSource.sourceStorage.storagePath,
        toPath: sourceStoragePath,
        bytes: sourceBytes,
        bucket: loadedSource.sourceStorage.bucket,
        jobId: "initialize",
      });
    } else {
      await uploadPdfSourceBytes(deps, {
        userId,
        sourceStoragePath,
        bytes: sourceBytes,
      });
    }

    try {
      await insertCanonicalPdfContentEntity(deps, {
        contentEntityId,
        fingerprint: sourceFingerprint,
        payload,
        pdfMetadataPatch,
        sourceUrl: loadedSource.sourceUrl,
      });
      await savePdfCoverImageBestEffort(deps, {
        contentEntityId,
        renderCoverImage: () => openedDocument.renderer.renderCover(),
        jobId: "initialize",
        patchMetadata: false,
      });
    } catch (error) {
      if (!isUniqueConstraintError(error)) {
        throw error;
      }
      const racedEntity = await findPdfContentEntityByFingerprint(deps, {
        finalContentEntityId: contentEntityId,
        fingerprint: sourceFingerprint,
      });
      if (!racedEntity?.id) {
        throw error;
      }
      return {
        entity: contentEntityRowToPdfEntity(racedEntity),
        contentEntityId: racedEntity.id,
        fingerprint: sourceFingerprint,
        isNew: false,
      };
    }

    const jobId = await createPdfIngestionJobForInitialize(deps, {
      contentEntityId,
      userId,
      sourceStoragePath,
      sourceUrl: loadedSource.sourceUrl,
      sourceFileName,
      processingRequestId:
        typeof payload?.processingRequestId === "string"
          ? payload.processingRequestId
          : undefined,
    });
    const initialization = await runBoundaryEffect(
      initializePdfIngestionJob(deps, {
        jobId,
        pageJobMaxAttempts,
        openedDocument,
      }),
    );
    if (!initialization.success) {
      throw new Error(initialization.message);
    }
    startIngestion(jobId);

    const entity = await loadPdfContentEntityForInitialize(deps, {
      contentEntityId,
    });

    return {
      entity,
      contentEntityId,
      fingerprint: sourceFingerprint,
      isNew: true,
      jobId,
      sourceStoragePath,
    };
  } finally {
    await openedDocument.renderer.destroy();
  }
}
