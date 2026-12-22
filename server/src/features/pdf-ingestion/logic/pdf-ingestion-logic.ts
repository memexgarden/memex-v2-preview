import { Logic } from "@app/common/features/core/logic/logic";
import type {
  PdfIngestionRunnerConfig,
  PdfIngestionRunPayload,
  PdfIngestionRunResult,
  PdfIngestionRunner,
} from "../types";
import {
  DEFAULT_PDF_SOURCE_STORAGE_BUCKET,
  DEFAULT_PAGE_JOB_MAX_ATTEMPTS,
  mapPdfContentIdDeterministicForWorker,
  normalizeError,
  getCanonicalPdfSourceStoragePath,
  isUniqueConstraintError,
  contentEntityRowToPdfEntity,
  parsePdfMetadataExtractionResponse,
  buildPdfPageProcessingPlan,
} from "../utils";
import {
  triggerIndexContentBestEffort,
  triggerAutoTagContentBestEffort,
} from "../utils/pdf-content-dispatch";
import {
  loadContentEntityMetadata,
  patchContentEntityMetadata,
  patchPdfFileMetadataBestEffort,
  patchPdfSourceFingerprintBestEffort,
  findPdfContentEntityByFingerprint,
  loadPdfContentEntityForInitialize,
  insertCanonicalPdfContentEntity,
} from "../utils/pdf-content-entity-operations";
import {
  uploadPdfCoverImage,
  savePdfCoverImage,
  savePdfCoverImageBestEffort,
  saveRenderedPdfCoverImageBestEffort,
} from "../utils/pdf-cover-saving";
import {
  linkUserToFinalPdfEntity,
  resolvePdfContentIdentity,
} from "../utils/pdf-identity-resolution";
import { saveExtractedPdfImageSelector } from "../utils/pdf-image-selector";
import type {
  PdfAutoTagContentDispatch,
  PdfIndexContentDispatch,
  PdfIngestionLogicDeps,
  PdfUploadCoverOptions,
  PdfSaveCoverOptions,
  PdfSaveRenderedCoverOptions,
  PdfSinglePageOptions,
  PdfOpenJobOptions,
  PdfInitializeJobOptions,
  PdfPageBatchOptions,
  PdfFinalizeJobOptions,
  PdfInitializeSourceOptions,
  PdfInitializeSourceResult,
  PdfIngestionOperationContext,
} from "../utils/pdf-ingestion-logic-types";
import { PdfInsufficientCreditsError } from "../utils/pdf-insufficient-credits-error";
import {
  fetchPdfIngestionJob,
  fetchPendingPdfAutoTaggingRequests,
  finalizePdfIngestionJob,
} from "../utils/pdf-job-finalization";
import {
  markPdfIngestionJobFailed,
  initializePdfIngestionJob,
  processPdfIngestionJob,
  createPdfIngestionJobForInitialize,
} from "../utils/pdf-job-initialization";
import {
  enrichPdfMetadataFromFirstPages,
  enrichPdfMetadataFromFirstPagesBestEffort,
} from "../utils/pdf-metadata-enrichment";
import { openRouterChat } from "../utils/pdf-open-router-chat";
import {
  applyPdfPageOutcome,
  processPdfIngestionPageBatch,
} from "../utils/pdf-page-batch";
import {
  createPageFailureOutcome,
  processPageLane,
  processPdfPagesWithLaneScheduler,
} from "../utils/pdf-page-lanes";
import { processSinglePdfPage } from "../utils/pdf-page-transcription";
import {
  uploadPdfSourceBytes,
  downloadPdfSourceStorageBytes,
  removePdfSourceObjectBestEffort,
  canonicalizePdfSourceObjectBestEffort,
} from "../utils/pdf-source-objects";
import {
  loadInitializePdfSourceBytes,
  openPdfSourceDocumentBytes,
  openPdfIngestionJobDocument,
} from "../utils/pdf-source-opening";

export {
  parsePdfMetadataExtractionResponse,
  splitEvenly,
  buildPdfPageProcessingPlan,
  getCanonicalPdfContentEntityIdFromSourcePath,
} from "../utils";

type InputOf<Operation extends (...args: never[]) => unknown> =
  Parameters<Operation>[1];

export class PdfIngestionLogic extends Logic<
  PdfIngestionLogicDeps,
  Record<string, never>
> {
  constructor(deps: PdfIngestionLogicDeps) {
    super({ deps, initialState: {} });
  }

  private get operationContext(): PdfIngestionOperationContext {
    const { storage, services } = this.deps;
    return {
      ...services,
      storage: storage.pdfIngestion,
      openRouterHeaders: this.deps.openRouterHeaders,
      sourceFetchTimeoutMs: this.deps.sourceFetchTimeoutMs,
      sourceStorageBucket: this.getPdfSourceStorageBucket(),
      saveContentEntityDeps: this.deps.saveContentEntityDeps,
      saveContentEntityFn: this.deps.saveContentEntityFn,
    };
  }

  createRunner(config: PdfIngestionRunnerConfig): PdfIngestionRunner {
    return this.createPdfIngestionRunner({ config });
  }
  initializeSource(
    payload: PdfInitializeSourceOptions["payload"],
  ): Promise<PdfInitializeSourceResult> {
    return this.initializePdfSource({ payload });
  }

  getPdfSourceStorageBucket() {
    return (
      this.deps.sourceStorageBucket?.trim() || DEFAULT_PDF_SOURCE_STORAGE_BUCKET
    );
  }

  triggerIndexContentBestEffort(
    input: InputOf<typeof triggerIndexContentBestEffort>,
  ) {
    return triggerIndexContentBestEffort(this.operationContext, input);
  }

  triggerAutoTagContentBestEffort(
    input: InputOf<typeof triggerAutoTagContentBestEffort>,
  ) {
    return triggerAutoTagContentBestEffort(this.operationContext, input);
  }

  uploadPdfCoverImage(input: PdfUploadCoverOptions) {
    return uploadPdfCoverImage(this.operationContext, input);
  }

  savePdfCoverImage(input: PdfSaveCoverOptions) {
    return savePdfCoverImage(this.operationContext, input);
  }

  savePdfCoverImageBestEffort(
    input: InputOf<typeof savePdfCoverImageBestEffort>,
  ) {
    return savePdfCoverImageBestEffort(this.operationContext, input);
  }

  saveRenderedPdfCoverImageBestEffort(input: PdfSaveRenderedCoverOptions) {
    return saveRenderedPdfCoverImageBestEffort(this.operationContext, input);
  }

  saveExtractedPdfImageSelector(
    input: InputOf<typeof saveExtractedPdfImageSelector>,
  ) {
    return saveExtractedPdfImageSelector(this.operationContext, input);
  }

  openRouterChat(input: InputOf<typeof openRouterChat>) {
    return openRouterChat(this.operationContext, input);
  }

  loadContentEntityMetadata(input: InputOf<typeof loadContentEntityMetadata>) {
    return loadContentEntityMetadata(this.operationContext, input);
  }

  patchContentEntityMetadata(
    input: InputOf<typeof patchContentEntityMetadata>,
  ) {
    return patchContentEntityMetadata(this.operationContext, input);
  }

  uploadPdfSourceBytes(input: InputOf<typeof uploadPdfSourceBytes>) {
    return uploadPdfSourceBytes(this.operationContext, input);
  }

  downloadPdfSourceStorageBytes(
    input: InputOf<typeof downloadPdfSourceStorageBytes>,
  ) {
    return downloadPdfSourceStorageBytes(this.operationContext, input);
  }

  removePdfSourceObjectBestEffort(
    input: InputOf<typeof removePdfSourceObjectBestEffort>,
  ) {
    return removePdfSourceObjectBestEffort(this.operationContext, input);
  }

  canonicalizePdfSourceObjectBestEffort(
    input: InputOf<typeof canonicalizePdfSourceObjectBestEffort>,
  ) {
    return canonicalizePdfSourceObjectBestEffort(this.operationContext, input);
  }

  patchPdfSourceFingerprintBestEffort(
    input: InputOf<typeof patchPdfSourceFingerprintBestEffort>,
  ) {
    return patchPdfSourceFingerprintBestEffort(this.operationContext, input);
  }

  findPdfContentEntityByFingerprint(
    input: InputOf<typeof findPdfContentEntityByFingerprint>,
  ) {
    return findPdfContentEntityByFingerprint(this.operationContext, input);
  }

  loadPdfContentEntityForInitialize(
    input: InputOf<typeof loadPdfContentEntityForInitialize>,
  ) {
    return loadPdfContentEntityForInitialize(this.operationContext, input);
  }

  loadInitializePdfSourceBytes(
    input: InputOf<typeof loadInitializePdfSourceBytes>,
  ) {
    return loadInitializePdfSourceBytes(this.operationContext, input);
  }

  insertCanonicalPdfContentEntity(
    input: InputOf<typeof insertCanonicalPdfContentEntity>,
  ) {
    return insertCanonicalPdfContentEntity(this.operationContext, input);
  }

  createPdfIngestionJobForInitialize(
    input: InputOf<typeof createPdfIngestionJobForInitialize>,
  ) {
    return createPdfIngestionJobForInitialize(this.operationContext, input);
  }

  async initializePdfSource({
    triggerIndexContent = (input) => this.triggerIndexContentBestEffort(input),
    triggerAutoTagContent = (input) =>
      this.triggerAutoTagContentBestEffort(input),
    payload,
    pageJobMaxAttempts = DEFAULT_PAGE_JOB_MAX_ATTEMPTS,
  }: PdfInitializeSourceOptions): Promise<PdfInitializeSourceResult> {
    const userId =
      typeof payload?.userId === "string" ? payload.userId.trim() : "";
    if (!userId) {
      throw new Error("PDF initialization requires a userId");
    }

    const loadedSource = await this.loadInitializePdfSourceBytes({
      payload,
    });
    const openedDocument = await this.openPdfSourceDocumentBytes({
      sourceBytes: loadedSource.sourceBytes,
    });
    try {
      const { sourceFingerprint, pdfMetadataPatch, sourceBytes } =
        openedDocument;
      const contentEntityId = mapPdfContentIdDeterministicForWorker({
        fingerprint: sourceFingerprint,
      });
      const existingEntity = await this.findPdfContentEntityByFingerprint({
        finalContentEntityId: contentEntityId,
        fingerprint: sourceFingerprint,
      });

      if (existingEntity?.id) {
        const existingIsIndexed =
          existingEntity.lifecycle_status === "indexing-done";
        const existingActiveJob = existingIsIndexed
          ? null
          : await this.deps.storage.pdfIngestion.findActiveIngestionJob(
              existingEntity.id,
            );
        if (!existingIsIndexed && !existingActiveJob?.id) {
          let sourceStoragePath = getCanonicalPdfSourceStoragePath({
            contentEntityId: existingEntity.id,
          });
          const sourceFileName = `${existingEntity.id}.pdf`;
          if (loadedSource.sourceKind === "storage") {
            sourceStoragePath =
              await this.canonicalizePdfSourceObjectBestEffort({
                userId,
                fromPath: loadedSource.sourceStorage.storagePath,
                toPath: sourceStoragePath,
                bytes: sourceBytes,
                bucket: loadedSource.sourceStorage.bucket,
                jobId: "initialize",
              });
          } else {
            await this.uploadPdfSourceBytes({
              userId,
              sourceStoragePath,
              bytes: sourceBytes,
            });
          }
          const jobId = await this.createPdfIngestionJobForInitialize({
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
          const initialization = await this.initializePdfIngestionJob({
            jobId,
            pageJobMaxAttempts,
            openJobDocument: async () => openedDocument,
            ownsJobDocument: false,
          });
          if (!initialization.success) {
            throw new Error(initialization.message);
          }
          const refreshedEntity = await this.loadPdfContentEntityForInitialize({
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
        if (loadedSource.sourceKind === "storage") {
          await this.removePdfSourceObjectBestEffort({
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
          await this.removePdfSourceObjectBestEffort({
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
        sourceStoragePath = await this.canonicalizePdfSourceObjectBestEffort({
          userId,
          fromPath: loadedSource.sourceStorage.storagePath,
          toPath: sourceStoragePath,
          bytes: sourceBytes,
          bucket: loadedSource.sourceStorage.bucket,
          jobId: "initialize",
        });
      } else {
        await this.uploadPdfSourceBytes({
          userId,
          sourceStoragePath,
          bytes: sourceBytes,
        });
      }

      try {
        await this.insertCanonicalPdfContentEntity({
          contentEntityId,
          fingerprint: sourceFingerprint,
          payload,
          pdfMetadataPatch,
          sourceUrl: loadedSource.sourceUrl,
        });
        await this.savePdfCoverImageBestEffort({
          contentEntityId,
          renderCoverImage: () => openedDocument.renderer.renderCover(),
          jobId: "initialize",
          patchMetadata: false,
        });
      } catch (error) {
        if (!isUniqueConstraintError(error)) {
          throw error;
        }
        const racedEntity = await this.findPdfContentEntityByFingerprint({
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

      const jobId = await this.createPdfIngestionJobForInitialize({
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
      const initialization = await this.initializePdfIngestionJob({
        jobId,
        pageJobMaxAttempts,
        openJobDocument: async () => openedDocument,
        ownsJobDocument: false,
      });
      if (!initialization.success) {
        throw new Error(initialization.message);
      }

      const entity = await this.loadPdfContentEntityForInitialize({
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

  linkUserToFinalPdfEntity(input: InputOf<typeof linkUserToFinalPdfEntity>) {
    return linkUserToFinalPdfEntity(this.operationContext, input);
  }

  resolvePdfContentIdentity(input: InputOf<typeof resolvePdfContentIdentity>) {
    return resolvePdfContentIdentity(this.operationContext, input);
  }

  enrichPdfMetadataFromFirstPages(
    input: InputOf<typeof enrichPdfMetadataFromFirstPages>,
  ) {
    return enrichPdfMetadataFromFirstPages(this.operationContext, input);
  }

  enrichPdfMetadataFromFirstPagesBestEffort(
    input: InputOf<typeof enrichPdfMetadataFromFirstPagesBestEffort>,
  ) {
    return enrichPdfMetadataFromFirstPagesBestEffort(
      this.operationContext,
      input,
    );
  }

  createPageFailureOutcome(
    input: Parameters<typeof createPageFailureOutcome>[0],
  ) {
    return createPageFailureOutcome(input);
  }

  processPageLane(input: InputOf<typeof processPageLane>) {
    return processPageLane(this.operationContext, input);
  }

  processPdfPagesWithLaneScheduler(
    input: InputOf<typeof processPdfPagesWithLaneScheduler>,
  ) {
    return processPdfPagesWithLaneScheduler(this.operationContext, input);
  }

  processSinglePdfPage(input: PdfSinglePageOptions) {
    return processSinglePdfPage(this.operationContext, input);
  }

  fetchPdfIngestionJob(input: InputOf<typeof fetchPdfIngestionJob>) {
    return fetchPdfIngestionJob(this.operationContext, input);
  }

  fetchPendingPdfAutoTaggingRequests(
    input: InputOf<typeof fetchPendingPdfAutoTaggingRequests>,
  ) {
    return fetchPendingPdfAutoTaggingRequests(this.operationContext, input);
  }

  openPdfIngestionJobDocument(input: PdfOpenJobOptions) {
    return openPdfIngestionJobDocument(this.operationContext, input);
  }

  openPdfSourceDocumentBytes(
    input: InputOf<typeof openPdfSourceDocumentBytes>,
  ) {
    return openPdfSourceDocumentBytes(this.operationContext, input);
  }

  patchPdfFileMetadataBestEffort(
    input: InputOf<typeof patchPdfFileMetadataBestEffort>,
  ) {
    return patchPdfFileMetadataBestEffort(this.operationContext, input);
  }

  markPdfIngestionJobFailed(input: InputOf<typeof markPdfIngestionJobFailed>) {
    return markPdfIngestionJobFailed(this.operationContext, input);
  }

  initializePdfIngestionJob(input: PdfInitializeJobOptions) {
    return initializePdfIngestionJob(this.operationContext, input);
  }

  applyPdfPageOutcome(input: InputOf<typeof applyPdfPageOutcome>) {
    return applyPdfPageOutcome(this.operationContext, input);
  }

  processPdfIngestionPageBatch(input: PdfPageBatchOptions) {
    return processPdfIngestionPageBatch(this.operationContext, input);
  }

  finalizePdfIngestionJob(input: PdfFinalizeJobOptions) {
    return finalizePdfIngestionJob(this.operationContext, input);
  }

  processPdfIngestionJob(input: InputOf<typeof processPdfIngestionJob>) {
    return processPdfIngestionJob(this.operationContext, input);
  }

  createPdfIngestionRunner({
    config,
  }: {
    config: PdfIngestionRunnerConfig;
  }): PdfIngestionRunner {
    const service = this.deps.services.pdfIngestion;
    let fallbackSweepTimer: ReturnType<typeof setInterval> | null = null;
    let stopNotifications: (() => Promise<void>) | null = null;
    let drainInFlight: Promise<PdfIngestionRunResult> | null = null;
    let drainingJobId: string | undefined;
    const runnerLogger = this.deps.services.logger;

    const {
      claimBatchSize,
      staleInterval,
      pageStaleInterval,
      pageJobMaxAttempts,
      pageClaimBatchSize,
      notifyChannel,
      listenEnabled,
      fallbackSweepMs,
    } = config;
    const triggerIndexContent: PdfIndexContentDispatch = (input) =>
      this.triggerIndexContentBestEffort(input);
    const triggerAutoTagContent: PdfAutoTagContentDispatch = (input) =>
      this.triggerAutoTagContentBestEffort(input);

    const runOnce = async (
      payload?: PdfIngestionRunPayload,
    ): Promise<PdfIngestionRunResult> => {
      const jobId = payload?.jobId?.trim();
      if (jobId) {
        this.deps.services.logger.info(
          "[pdf-ingestion-runner] Single run requested",
          { jobId },
        );
        const result = await this.processPdfIngestionJob({
          triggerIndexContent,
          triggerAutoTagContent,
          jobId,
          pageJobMaxAttempts,
        });
        const pageResult = await this.processPdfIngestionPageBatch({
          triggerIndexContent,
          triggerAutoTagContent,
          pageStaleInterval,
          pageJobMaxAttempts,
          pageClaimBatchSize,
          ingestionJobId: jobId,
        });
        return {
          mode: "single",
          jobId,
          result,
          pageResult,
        };
      }

      const claimedRows =
        await this.deps.storage.pdfIngestion.claimIngestionJobs({
          limit: Math.max(1, claimBatchSize),
          staleAfter: staleInterval,
        });

      this.deps.services.logger.info(
        "[pdf-ingestion-runner] Run claim requested",
        { claimed: claimedRows?.length ?? 0 },
      );
      const results = [];
      for (const row of claimedRows ?? []) {
        const result = await this.processPdfIngestionJob({
          triggerIndexContent,
          triggerAutoTagContent,
          jobId: row.job_id,
          pageJobMaxAttempts,
        });
        results.push({
          jobId: row.job_id,
          result,
        });
      }

      const pageResult = await this.processPdfIngestionPageBatch({
        triggerIndexContent,
        triggerAutoTagContent,
        pageStaleInterval,
        pageJobMaxAttempts,
        pageClaimBatchSize,
      });

      return {
        mode: "claim",
        claimed: claimedRows?.length ?? 0,
        results,
        pageResult,
      };
    };

    const drain = async (params: {
      reason: string;
      payload: PdfIngestionRunPayload;
    }): Promise<PdfIngestionRunResult> => {
      const reason = params?.reason || "unknown";
      const payload = params?.payload || {};

      // oxlint-disable-next-line eslint/no-unmodified-loop-condition -- drainInFlight is cleared asynchronously when the in-flight drain settles
      while (drainInFlight) {
        if (reason === "direct" && payload.jobId !== drainingJobId) {
          await Promise.allSettled([drainInFlight]);
          continue;
        }
        this.deps.services.logger.info(
          "[pdf-ingestion-runner] Drain skipped because it is already running",
          { reason },
        );
        return drainInFlight;
      }

      const startedAt = Date.now();
      drainingJobId = payload.jobId;
      drainInFlight = (async () => {
        try {
          this.deps.services.logger.info(
            "[pdf-ingestion-runner] Drain started",
            { reason },
          );
          const result = await runOnce(payload);
          this.deps.services.logger.info(
            "[pdf-ingestion-runner] Drain succeeded",
            { reason, durationMs: Date.now() - startedAt },
          );
          return result;
        } catch (error) {
          const normalizedError = normalizeError(error);
          this.deps.services.logger.error(
            "[pdf-ingestion-runner] Drain failed",
            {
              reason,
              durationMs: Date.now() - startedAt,
              error: normalizedError,
            },
          );
          throw normalizedError;
        } finally {
          drainInFlight = null;
          drainingJobId = undefined;
        }
      })();
      drainInFlight.catch(() => {
        // The same promise is returned to direct callers, but timer/listener
        // drains must never be able to crash the long-lived worker before
        // their caller-level catch is attached.
      });

      return drainInFlight;
    };

    const run = async (
      payload?: PdfIngestionRunPayload,
    ): Promise<PdfIngestionRunResult> => {
      const jobId = payload?.jobId?.trim();
      if (jobId) {
        return drain({
          reason: "direct",
          payload: {
            jobId,
          },
        });
      }

      return drain({
        reason: "direct-claim",
        payload: {},
      });
    };

    const initializeSource = async (
      payload: PdfInitializeSourceOptions["payload"],
    ) =>
      this.initializePdfSource({
        triggerIndexContent,
        triggerAutoTagContent,
        payload,
        pageJobMaxAttempts,
      });

    const scheduleDrain = ({
      reason,
      payload,
    }: {
      reason: string;
      payload: PdfIngestionRunPayload;
    }) => {
      void drain({
        reason,
        payload,
      }).catch((error) => {
        this.deps.services.logger.error(
          "[pdf-ingestion-runner] Background drain failed",
          { reason, error },
        );
      });
    };

    const startFallbackSweep = () => {
      if (!Number.isFinite(fallbackSweepMs) || fallbackSweepMs <= 0) {
        return;
      }
      fallbackSweepTimer = service.startInterval(() => {
        scheduleDrain({
          reason: "fallback-timer",
          payload: {},
        });
      }, fallbackSweepMs);
      this.deps.services.logger.info(
        "[pdf-ingestion-runner] Fallback sweep enabled",
        { intervalMs: fallbackSweepMs },
      );
    };

    const startListen = async () => {
      if (!listenEnabled) {
        this.deps.services.logger.info(
          "[pdf-ingestion-runner] LISTEN/NOTIFY disabled by environment",
        );
        return;
      }

      try {
        stopNotifications = await service.startNotifications({
          channel: notifyChannel,
          onError: (error) => {
            this.deps.services.logger.error(
              "[pdf-ingestion-runner] LISTEN client error",
              { error },
            );
          },
          onEnd: () => {
            this.deps.services.logger.warn(
              "[pdf-ingestion-runner] LISTEN client ended",
            );
          },
          onNotification: (payload) => {
            this.deps.services.logger.info(
              "[pdf-ingestion-runner] Notification received",
              { channel: notifyChannel, payload },
            );
            scheduleDrain({
              reason: "notify",
              payload: payload
                ? {
                    jobId: payload,
                  }
                : {},
            });
          },
        });
        this.deps.services.logger.info(
          "[pdf-ingestion-runner] LISTEN subscribed",
          { channel: notifyChannel },
        );
      } catch (error) {
        this.deps.services.logger.error(
          "[pdf-ingestion-runner] Failed to start LISTEN/NOTIFY; falling back to timer-only sweeps",
          { error },
        );
        if (stopNotifications) {
          try {
            await stopNotifications();
          } catch {
            // Ignore cleanup failure here.
          }
          stopNotifications = null;
        }
      }
    };

    return {
      async start() {
        startFallbackSweep();
        await startListen();
        scheduleDrain({
          reason: "startup",
          payload: {},
        });
      },
      async stop() {
        if (fallbackSweepTimer) {
          service.stopInterval(fallbackSweepTimer);
          fallbackSweepTimer = null;
        }
        if (stopNotifications) {
          try {
            await stopNotifications();
          } catch (error) {
            runnerLogger.error(
              "[pdf-ingestion-runner] Failed to close LISTEN client",
              { error },
            );
          }
          stopNotifications = null;
        }
      },
      run,
      initializeSource,
    };
  }
}
