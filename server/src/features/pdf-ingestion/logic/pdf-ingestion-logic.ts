import { Logic } from "@app/common/features/core/logic/logic";
import type { PdfIngestionRunnerConfig, PdfIngestionRunner } from "../types";
import { DEFAULT_PDF_SOURCE_STORAGE_BUCKET } from "../utils";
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
import { createPdfIngestionRunner } from "../utils/pdf-ingestion-runner";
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
import { initializePdfSource } from "../utils/pdf-source-initialization";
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

  initializePdfSource(input: PdfInitializeSourceOptions) {
    return initializePdfSource(this.operationContext, input);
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

  createPdfIngestionRunner(input: { config: PdfIngestionRunnerConfig }) {
    return createPdfIngestionRunner(this.operationContext, input);
  }
}
