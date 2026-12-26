import { resolvePdfSourceStorageBucket } from "~/features/page-interactions/utils/resolve-pdf-source-storage-bucket";
import { memoizeSyncFactory } from "~/features/core/utils/lazy";
import type { createJevBoundary } from "./create-jev-evaluator";
import { getEnv } from "~/features/core/utils/env";
import { listAvailableTags } from "~/features/agent-actions/utils/tags";
import {
  saveContentBatch,
  saveContentEntity,
  saveContentEntityFunction,
} from "~/features/page-interactions/logic/save-content-entity-logic";
import { materializeCanonicalChunks } from "~/features/search/indexing/shared/canonical-chunks";
import { buildCanonicalChunkReferenceEntity } from "~/features/search/indexing/shared/selector-chunks";
import {
  buildRequiredSocialIdentitySearchChunks,
  hasRequiredSocialIdentitySearchChunks,
} from "~/features/search/indexing/shared/social-identity-chunk-completeness";
import { indexContent } from "~/features/search/handlers/index-content";
import {
  failCurrentContentProcessingStage,
  findActiveContentProcessingRequestForContentEntity,
  loadContentProcessingRequest,
  markContentProcessingPipelineCompleted,
  markContentProcessingStageCompleted,
  markContentProcessingStageFailed,
  markContentProcessingStageFailedAndContinue,
  markContentProcessingStageRunning,
  markContentProcessingStageSkipped,
  patchContentProcessingResult,
} from "~/features/content-processing/utils/processing-requests";
import { endOldContentProcessingRequests } from "~/features/content-processing/utils/end-old-requests";
import { waitForContentProcessingStage } from "~/features/content-processing/utils/wait-for-content-processing-stage";
import {
  createContentProcessingRequest,
  createQueuedContentProcessingChild,
  restartFailedContentProcessingRequestById,
} from "~/features/content-processing/utils/create-content-processing-request";
import { getBaseSaveUsageListPriceMicros } from "~/features/entitlements/utils/content-billing";
import { JevEvaluationLogic } from "~/features/typesafe/logic/jev-evaluation-logic";
import { ContentProcessingPendingError } from "~/features/content-processing/types";
import type { ContentBillingLogic } from "~/features/entitlements/logic/content-billing-logic";
import { SaveContentByUrlLogic } from "~/features/page-interactions/logic/save-content-by-url-logic";
import { transcribeMediaUrlCandidatesWithBilling } from "~/features/content-enrichment/utils/transcribe-media-url-candidates-with-billing";
import { PdfSaveLogic } from "~/features/page-interactions/logic/pdf-save-logic";
import { SaveTagsLogic } from "~/features/page-interactions/logic/save-tags-logic";
import { SaveContentPreparationLogic } from "~/features/page-interactions/logic/save-content-preparation-logic";
import { SaveContentSharingLogic } from "~/features/page-interactions/logic/save-content-sharing-logic";
import { AsyncFailureInboxLogic } from "~/features/page-interactions/logic/async-failure-inbox-logic";
import { BuildSavePayloadFromUrlInputLogic } from "~/features/page-interactions/logic/build-save-payload-from-url-input-logic";
import { MediaTranscriptionQueueLogic } from "~/features/page-interactions/logic/media-transcription-queue-logic";
import { SaveContentEnrichmentLogic } from "~/features/page-interactions/logic/save-content-enrichment-logic";
import { needsRequiredMediaEnrichment } from "@app/common/features/core/utils/content/required-media-ready";
import { PageContentRetrievalLogic } from "~/features/page-interactions/logic/page-content-retrieval-logic";
import {
  fetchPublicUrlContent,
  fetchPublicWebPageContent,
} from "~/features/page-interactions/utils/fetch-public-url-content";
import type { BackendLogicProps } from "../handlers/types";
import type { PageInteractionsRuntimeWorkflow } from "../handlers/page-interactions-workflow-types";
import { createContentAccessWorkflow } from "./create-content-access-workflow";
import { createContentSaveWorkflow } from "./create-content-save-workflow";

function resolveEnvValue(key: string): string | null {
  const nodeValue = (
    globalThis as {
      process?: {
        env?: Record<string, string | undefined>;
      };
    }
  ).process?.env?.[key]?.trim();
  if (nodeValue) {
    return nodeValue;
  }

  return null;
}

export const getPdfSourceStorageBucket = memoizeSyncFactory(
  resolvePdfSourceStorageBucket,
);

type PageInteractionsProps = Parameters<typeof createContentAccessWorkflow>[0] &
  Parameters<typeof createContentSaveWorkflow>[0] &
  BackendLogicProps<never, "pdfIngestionRunner" | "runtimeConfig"> & {
    contentBilling: Pick<
      ContentBillingLogic,
      | "assertCanStartSaveStep"
      | "chargeUsageBalance"
      | "getMaxBillablePdfPages"
      | "resolveLibrarySaveChargeMicros"
    >;
    searchIndexing: Pick<
      PageInteractionsRuntimeWorkflow,
      "deleteSearchContentPoints" | "syncSearchContentUserIds"
    >;
    evaluateJev: ReturnType<typeof createJevBoundary>;
  };

export function createPageInteractionsWorkflow({
  storage,
  services,
  selfHosted,
  contentBilling,
  sharingAccessWorkflow,
  searchIndexing,
  pdfSourceStorageBucket,
  evaluateJev,
}: PageInteractionsProps): PageInteractionsRuntimeWorkflow {
  const deps = { storage, services };
  const pdfSave = new PdfSaveLogic({
    storage,
    sourceStorageBucket: resolvePdfSourceStorageBucket(),
  });
  const saveTags = new SaveTagsLogic({ storage });
  const saveContentByUrlLogic = new SaveContentByUrlLogic();

  return {
    ...createContentAccessWorkflow({
      storage,
      services,
      contentBilling,
      sharingAccessWorkflow,
      searchIndexing,
      pdfSourceStorageBucket,
    }),
    ...createContentSaveWorkflow({ storage, services, selfHosted }),
    contentProcessing: {
      createContentProcessingRequest,
      createQueuedContentProcessingChild,
      endOldContentProcessingRequests,
      failCurrentContentProcessingStage,
      findActiveContentProcessingRequestForContentEntity,
      loadContentProcessingRequest,
      markContentProcessingPipelineCompleted,
      markContentProcessingStageCompleted,
      markContentProcessingStageFailed,
      markContentProcessingStageFailedAndContinue,
      markContentProcessingStageRunning,
      markContentProcessingStageSkipped,
      patchContentProcessingResult,
      restartFailedContentProcessingRequestById,
      waitForContentProcessingStage,
    },
    saveBilling: {
      assertCanStartSaveStep:
        contentBilling.assertCanStartSaveStep.bind(contentBilling),
      chargeUsageBalance:
        contentBilling.chargeUsageBalance.bind(contentBilling),
      getBaseSaveUsageListPriceMicros,
      getMaxBillablePdfPages:
        contentBilling.getMaxBillablePdfPages.bind(contentBilling),
      resolveLibrarySaveChargeMicros:
        contentBilling.resolveLibrarySaveChargeMicros.bind(contentBilling),
    },
    createJevEvaluator: (deps) => new JevEvaluationLogic(deps),
    fetchPublicWebPageContent,
    transcribeMediaUrlCandidatesWithBilling,
    saveContentEntity,
    saveContentEntityFunction,
    normalizePdfViewerSelectorExternalIdForSave: (entity) =>
      pdfSave.normalizeSelectorExternalId(entity),
    uploadInlinePdfSourceForInitialization: (params) =>
      pdfSave.uploadInlineSource(params),
    resolveRequestedSaveTags: (params) =>
      saveTags.resolveRequestedSaveTags(params),
    pageRetrieval: new PageContentRetrievalLogic({
      service: services.pageInteractions,
      logger: services.logger,
      backendSentry: services.backendSentry,
      fetchPublicUrlContent,
      evaluate: evaluateJev,
      recordRetrievalSummary: async (requestId, webRetrieval) => {
        await patchContentProcessingResult({
          deps,
          requestId,
          resultPatch: { webRetrieval },
        });
      },
      isSelfHosted: Boolean(getEnv("MEMEX_INSTANCE_ID")),
    }),
    mediaTranscriptionQueue: new MediaTranscriptionQueueLogic({
      storage,
      createRequest: (input) =>
        createContentProcessingRequest({
          ...input,
          deps: { storage, userId: input.userId },
        }),
    }),
    enrichment: new SaveContentEnrichmentLogic({
      logger: services.logger,
      storage,
      needsRequiredMediaEnrichment,
      markStageRunning: (input) =>
        markContentProcessingStageRunning({
          ...input,
          deps,
          stage: "enrichment",
        }),
      markStageCompleted: (input) =>
        markContentProcessingStageCompleted({
          ...input,
          deps,
          stage: "enrichment",
        }),
      markStageFailedAndContinue: (input) =>
        markContentProcessingStageFailedAndContinue({
          ...input,
          deps,
          stage: "enrichment",
        }),
      patchResult: async (input) => {
        await patchContentProcessingResult({ ...input, deps });
      },
      failCurrentStage: (input) =>
        failCurrentContentProcessingStage({ ...input, deps }),
      hasFailedIndexing: async (requestId) =>
        (await loadContentProcessingRequest({ deps, requestId }))
          ?.indexing_status === "failed",
      isPendingError: (error) => error instanceof ContentProcessingPendingError,
    }),
    urlSave: new BuildSavePayloadFromUrlInputLogic(deps),
    failureInbox: new AsyncFailureInboxLogic(deps),
    sharing: new SaveContentSharingLogic({ storage }),
    preparation: new SaveContentPreparationLogic({
      storage,
      services,
      skipAutoTaggingStage: (input) =>
        markContentProcessingStageSkipped({
          ...input,
          deps,
          stage: "auto_tagging",
        }),
      resolveRequestedSaveTags: (params) =>
        saveTags.resolveRequestedSaveTags(params),
      uploadInlinePdfSourceForInitialization: (params) =>
        pdfSave.uploadInlineSource(params),
      buildRequiredSocialIdentitySearchChunks,
      hasRequiredSocialIdentitySearchChunks,
    }),
    saveContentByUrl: (params) => saveContentByUrlLogic.execute(params),
    buildCanonicalChunkReferenceEntity,
    buildRequiredSocialIdentitySearchChunks,
    hasRequiredSocialIdentitySearchChunks,
    indexContent,
    listAvailableTags,
    saveContentBatch,
    materializeCanonicalChunks,
    signedStorageUrlConfig: {
      instanceOrigin: resolveEnvValue("MEMEX_PUBLIC_ORIGIN"),
      configuredPublicUrl:
        resolveEnvValue("MEMEX_PUBLIC_API_URL") ?? resolveEnvValue("SITE_URL"),
    },
    deleteSearchContentPoints: searchIndexing.deleteSearchContentPoints,
    syncSearchContentUserIds: searchIndexing.syncSearchContentUserIds,
  };
}
