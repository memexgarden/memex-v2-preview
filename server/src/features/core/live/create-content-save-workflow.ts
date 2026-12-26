import type { Effect } from "effect";
import { transcribeMediaUrlCandidates } from "~/features/content-enrichment/utils/transcribe-media-url-candidates-with-billing";
import { MemexV1WebHtmlFallbackLogic } from "~/features/page-interactions/logic/memex-v1-web-html-fallback-logic";
import { ReferencedContentSaveLogic } from "~/features/page-interactions/logic/referenced-content-save-logic";
import { SaveEnrichmentLogic } from "~/features/page-interactions/logic/save-enrichment-logic";
import { invokeEnrichContentFunction } from "~/features/page-interactions/utils/invoke-enrich-content-function";
import { listClosedSegmentPages } from "~/features/page-interactions/utils/list-closed-segment-pages";
import { SaveContentBatchLogic } from "~/features/page-interactions/logic/save-content-batch-logic";
import { AnnotationSaveLogic } from "~/features/page-interactions/logic/annotation-save-logic";
import { UrlSaveLogic } from "~/features/page-interactions/logic/url-save-logic";
import { SavedContentMediaLogic } from "~/features/page-interactions/logic/saved-content-media-logic";
import { MEMEX_V1_FIREBASE_PROJECT_ID } from "~/features/memex-v1-migration/types";
import { holdContentProcessingEffect } from "~/features/core/utils/content-processing-ownership";
import { findReusableSavedPage } from "~/features/page-interactions/utils/find-reusable-saved-page";
import { fetchPublicUrlContent } from "~/features/page-interactions/utils/fetch-public-url-content";
import { runBoundaryEffect } from "../utils/boundary-effect";
import type { BackendLogicProps, FunctionHandlerDeps } from "../handlers/types";
import type { PageInteractionsRuntimeWorkflow } from "../handlers/page-interactions-workflow-types";
import type { SaveBatchProcessingOperations } from "../../page-interactions/logic/types";

type ContentSaveWorkflow = Pick<
  PageInteractionsRuntimeWorkflow,
  | "transcribeAndPersistContentMedia"
  | "saveAnnotationContentEntity"
  | "saveContentUrl"
  | "processQueuedSaveContentBulkImportItem"
  | "refreshSaveContentBulkImportParent"
  | "saveContentEntityBatch"
  | "saveContentEntityReceipt"
  | "scheduleDirectIndexContentInvocation"
  | "scheduleEnrichContentInvocation"
  | "resolveUnsavedReferencesForSave"
  | "saveQuotedLinkedInPostViaSaveFlow"
  | "saveQuotedTweetViaSaveFlow"
  | "readMemexV1HtmlFallback"
>;

type ContentSaveProps = BackendLogicProps<
  "contentBodies" | "contentProcessing" | "pageInteractions",
  | "backendSentry"
  | "edgeRuntime"
  | "logger"
  | "memexV1Source"
  | "pageInteractions"
  | "reddit"
  | "saveContentBulkImportRunner"
  | "workOwnership"
>;

/** The save operations. Each one runs its follow-up work through the dependencies of its request. */
export function createContentSaveWorkflow({
  storage,
  services,
  selfHosted,
}: ContentSaveProps & {
  selfHosted: boolean;
}): ContentSaveWorkflow {
  const referencedContentSave = new ReferencedContentSaveLogic({ storage });
  const saveEnrichment = new SaveEnrichmentLogic({
    storage,
    services,
    getWaitUntil: () => services.edgeRuntime.getWaitUntil(),
  });
  const indexSavedContent = (deps: FunctionHandlerDeps) => ({
    userId: deps.userId,
    backgroundTaskTracker: deps.backgroundTaskTracker,
    holdRequest: <A, E>(
      requestId: string | undefined,
      work: Effect.Effect<A, E>,
    ) => holdContentProcessingEffect({ deps, requestId, work }),
    indexContent: (
      payload: Parameters<
        FunctionHandlerDeps["pageInteractionsRuntimeWorkflow"]["indexContent"]
      >[0],
    ) =>
      deps.pageInteractionsRuntimeWorkflow.indexContent(payload, {
        ...deps,
        isServiceRequest: true,
      }),
  });
  const saveBatch = new SaveContentBatchLogic({ storage, services });
  const processingOperations = (
    deps: FunctionHandlerDeps,
  ): SaveBatchProcessingOperations => ({
    createRequest: (params) =>
      deps.pageInteractionsRuntimeWorkflow.contentProcessing.createContentProcessingRequest(
        { ...params, deps },
      ),
    createQueuedChild: (params) =>
      deps.pageInteractionsRuntimeWorkflow.contentProcessing.createQueuedContentProcessingChild(
        { ...params, deps },
      ),
    completePipeline: (params) =>
      deps.pageInteractionsRuntimeWorkflow.contentProcessing.markContentProcessingPipelineCompleted(
        { ...params, deps },
      ),
    patchResult: (params) =>
      deps.pageInteractionsRuntimeWorkflow.contentProcessing.patchContentProcessingResult(
        { ...params, deps },
      ),
    failStage: (params) =>
      deps.pageInteractionsRuntimeWorkflow.contentProcessing.failCurrentContentProcessingStage(
        { ...params, deps },
      ),
  });
  const annotationSave = new AnnotationSaveLogic({ storage });
  const urlSave = new UrlSaveLogic({
    storage,
    services,
    hydrateBodies: (target, options) =>
      storage.contentBodies.hydrateBodiesEffect(target, options),
  });
  const savedContentMedia = new SavedContentMediaLogic({
    storage,
    hydrateBodies: (target, options) =>
      storage.contentBodies.hydrateBodiesEffect(target, options),
    selfHosted,
  });
  const fallback = new MemexV1WebHtmlFallbackLogic({
    loadRequest: (id) => storage.contentProcessing.loadRequest(id),
    loadMigrationSourceUserId: (params) =>
      storage.contentProcessing.loadMigrationSourceUserId(params),
    services,
    projectId: MEMEX_V1_FIREBASE_PROJECT_ID,
  });

  return {
    transcribeAndPersistContentMedia: ({ deps, ...params }) =>
      savedContentMedia.transcribeAndPersistContentMedia({
        ...params,
        userId: deps.userId,
        transcribe: (input) =>
          transcribeMediaUrlCandidates({
            ...input,
            deps,
            transcriptionWorkflow: deps.mediaEnrichmentWorkflow,
          }),
      }),
    saveAnnotationContentEntity: ({
      payload,
      deps,
      saveContentEntity: save,
      processingRequestId,
    }) =>
      annotationSave.saveAnnotationContentEntity({
        payload,
        userId: deps.userId,
        processingRequestId,
        saveContentEntity: save,
        operations: {
          resolveReferences:
            deps.pageInteractionsRuntimeWorkflow
              .resolveUnsavedReferencesForSave,
          listClosedSegmentPages: (params) =>
            listClosedSegmentPages({ ...params, deps }),
          completeStage: (params) =>
            deps.pageInteractionsRuntimeWorkflow.contentProcessing.markContentProcessingStageCompleted(
              {
                ...params,
                deps,
              },
            ),
          completePipeline: (params) =>
            deps.pageInteractionsRuntimeWorkflow.contentProcessing.markContentProcessingPipelineCompleted(
              {
                ...params,
                deps,
              },
            ),
          waitForStage: (params) =>
            deps.pageInteractionsRuntimeWorkflow.contentProcessing.waitForContentProcessingStage(
              { ...params, deps },
            ),
          invokeEnrichment: (params) =>
            invokeEnrichContentFunction({ ...params, deps }),
          scheduleEnrichment: (params) =>
            deps.pageInteractionsRuntimeWorkflow.scheduleEnrichContentInvocation(
              { ...params, deps },
            ),
        },
      }),
    saveContentUrl: ({
      payload,
      deps,
      processingRequestId,
      save,
      fetchPublicUrlContent,
    }) =>
      urlSave.saveContentUrl({
        payload,
        userId: deps.userId,
        processingRequestId,
        operations: {
          findReusableSavedPage: (params) =>
            findReusableSavedPage({ ...params, deps }),
          retrievePage: (params) =>
            deps.pageInteractionsRuntimeWorkflow.pageRetrieval.retrieve(
              params,
              fetchPublicUrlContent,
            ),
          buildSavePayloadFromUrlInput: (params) =>
            deps.pageInteractionsRuntimeWorkflow.urlSave.buildSavePayloadFromUrlInput(
              params,
            ),
          patchProcessingResult: (params) =>
            deps.pageInteractionsRuntimeWorkflow.contentProcessing.patchContentProcessingResult(
              { ...params, deps },
            ),
          readMemexV1HtmlFallback:
            deps.pageInteractionsRuntimeWorkflow.readMemexV1HtmlFallback,
          save,
        },
      }),
    processQueuedSaveContentBulkImportItem: ({
      deps,
      saveContentEntityWithProcessingRequest,
      ...params
    }) =>
      saveBatch.processQueuedSaveContentBulkImportItem({
        ...params,
        failStage: processingOperations(deps).failStage,
        saveContentEntityWithProcessingRequest: ({ userId, ...input }) =>
          saveContentEntityWithProcessingRequest({
            ...input,
            deps: { ...deps, userId },
          }),
      }),
    refreshSaveContentBulkImportParent: ({ deps, parentRequestId }) =>
      saveBatch.refreshSaveContentBulkImportParent({
        parentRequestId,
        operations: processingOperations(deps),
      }),
    saveContentEntityBatch: (payload, deps, save) =>
      saveBatch.saveContentEntityBatch(
        payload,
        { ...processingOperations(deps), userId: deps.userId },
        (item) => save(item, deps),
      ),
    saveContentEntityReceipt: (payload, deps, save) =>
      runBoundaryEffect(
        saveBatch.saveContentEntityReceipt(payload, {
          createRequest: processingOperations(deps).createRequest,
          backgroundTaskTracker: deps.backgroundTaskTracker,
          save: (input) => save({ ...input, deps }),
        }),
      ),
    scheduleDirectIndexContentInvocation: ({ deps, ...params }) =>
      saveEnrichment.scheduleDirectIndexContentInvocation({
        ...params,
        runtime: indexSavedContent(deps),
      }),
    scheduleEnrichContentInvocation: ({ deps, ...params }) =>
      saveEnrichment.scheduleEnrichContentInvocation({
        ...params,
        runtime: {
          ...indexSavedContent(deps),
          invokeEnrich: (input) =>
            invokeEnrichContentFunction({ ...input, deps }),
        },
      }),
    resolveUnsavedReferencesForSave: (params) =>
      referencedContentSave.resolveUnsavedReferencesForSave(params),
    saveQuotedLinkedInPostViaSaveFlow: (params) =>
      referencedContentSave.saveQuotedLinkedInPostViaSaveFlow(params),
    saveQuotedTweetViaSaveFlow: (params) =>
      referencedContentSave.saveQuotedTweetViaSaveFlow(params),
    readMemexV1HtmlFallback: (params) => fallback.readForFailedFetch(params),
  };
}
