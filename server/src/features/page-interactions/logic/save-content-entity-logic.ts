import { assertUserCanWrite } from "@app/common/features/core/utils/read-only-demo-error";
import { needsRequiredMediaEnrichment } from "@app/common/features/core/utils/content/required-media-ready";
import { ContentProcessingPendingError } from "~/features/content-processing/types";
import { holdContentProcessing } from "~/features/core/utils/content-processing-ownership";
import { getErrorMessage } from "../../core/utils/error-message";
import { assertAuthenticatedSaveContentRequest } from "../utils/assert-authenticated-save-content-request";
import { assertNoNestedUnsavedReferences } from "../utils/assert-no-nested-unsaved-references";
import { assertSaveContentItemReplayPayload } from "../utils/assert-save-content-item-replay-payload";
import {
  fetchPublicUrlContent,
  fetchPublicWebPageContent,
} from "../utils/fetch-public-url-content";
import { getFailureFallbackEntity } from "../utils/get-failure-fallback-entity";
import { getFailureTrackingEntityId } from "../utils/get-failure-tracking-entity-id";
import { getReturnedContentEntityId } from "~/features/core/utils/get-returned-content-entity-id";
import { getSaveContentProcessingRequestSource } from "../utils/get-save-content-processing-request-source";
import { hasRequestedSaveTags } from "../utils/has-requested-save-tags";
import { hydrateSaveOutputTranscripts } from "../utils/hydrate-save-output-transcripts";
import { isContentEntityIndexingDone } from "../utils/is-content-entity-indexing-done";
import { isForcedRetryProcessingPayload } from "../utils/is-forced-retry-processing-payload";
import { isIndexedYoutubeEntityForSave } from "../utils/is-indexed-youtube-entity-for-save";
import { isProcessQueuedSaveContentBulkImportItemInput } from "../utils/is-process-queued-save-content-bulk-import-item-input";
import { isSaveContentBatchInput } from "../utils/is-save-content-batch-input";
import { isSaveContentUrlInput } from "~/features/core/utils/is-save-content-url-input";
import { needsYoutubeTranscriptEnrichment } from "../utils/needs-youtube-transcript-enrichment";
import {
  normalizeUserSaveContentInput,
  withoutBillingExemption,
  withoutServiceOnlySaveData,
} from "../utils/normalize-user-save-content-input";
import { processQueuedSaveContentBulkImportItemCommand } from "../utils/process-queued-save-content-bulk-import-item-command";
import { saveContentEntityCore } from "../utils/save-content-entity-core";
import {
  type ContentEntity,
  type FunctionHandlerDeps,
  type ProcessQueuedSaveContentBulkImportItemInput,
  type ProcessQueuedSaveContentBulkImportItemOutput,
  type RetryFailedSaveContentProcessingRequestInput,
  type SaveContentBatchInput,
  type SaveContentBatchOutput,
  type SaveContentFunctionInput,
  type SaveContentFunctionOutput,
  type SaveContentInput,
  type SaveContentItemInput,
  type SaveContentOutput,
  type SaveContentReceiptOutput,
  type SaveContentUrlInput,
  type SaveContentUrlOutput,
  type SavedContentEntity,
  getContentIdForUrl,
  mapSharedContentIdDeterministic,
} from "../utils/save-content-entity-shared";
import { withForcedRetryProcessing } from "~/features/core/utils/with-forced-retry-processing";
import type {
  SaveContentInputInternal,
  SaveContentWorkflowPorts,
  SaveContentEntityOptions,
} from "./types";
import { SaveInsufficientCreditsError } from "@app/common/features/entitlements/types";

export async function saveContentEntity(
  payload: SaveContentUrlInput,
  deps: FunctionHandlerDeps,
  options?: SaveContentEntityOptions,
): Promise<SaveContentUrlOutput>;

export async function saveContentEntity(
  payload: SaveContentInputInternal,
  deps: FunctionHandlerDeps,
  options?: SaveContentEntityOptions,
): Promise<SaveContentOutput>;

export async function saveContentEntity(
  payload: SaveContentInputInternal,
  deps: FunctionHandlerDeps,
  options: SaveContentEntityOptions = {},
): Promise<SaveContentOutput | SaveContentUrlOutput> {
  const canReuseSavedYoutubeEntity =
    deps.userId &&
    (payload.data.type === "youtube" ||
      payload.data.type === "youtubeShorts") &&
    Object.keys(payload.data).every((key) =>
      ["id", "type", "external_id", "url"].includes(key),
    ) &&
    !payload.skipUserLibrary &&
    !payload.skipFetchHydration &&
    !payload.sourceContentId &&
    !payload.sourceContentExternalId &&
    !payload.sharedResourceId &&
    !payload.publicToken &&
    !payload.relatedContentIds?.length &&
    !payload.unsavedReferences?.length &&
    !hasRequestedSaveTags(payload) &&
    !isForcedRetryProcessingPayload(payload);

  if (canReuseSavedYoutubeEntity && deps.userId) {
    const externalId =
      payload.data.external_id ??
      (typeof payload.data.url === "string"
        ? getContentIdForUrl(payload.data.url)
        : undefined);
    if (externalId) {
      const contentEntityId = await mapSharedContentIdDeterministic({
        type: "youtube",
        externalId,
      });
      if (!payload.data.id || payload.data.id === contentEntityId) {
        const [libraryEntryId, [existingEntity]] = await Promise.all([
          deps.storage.pageInteractions.getUserLibraryEntryIdForContentId({
            userId: deps.userId,
            contentEntityId,
          }),
          deps.storage.pageInteractions.getDirectContentEntitiesByIds(
            [contentEntityId],
            { user_id: deps.userId, includeTags: true },
          ),
        ]);
        if (
          libraryEntryId &&
          existingEntity != null &&
          existingEntity.type === payload.data.type &&
          (existingEntity.type === "youtube" ||
            existingEntity.type === "youtubeShorts") &&
          !needsYoutubeTranscriptEnrichment(existingEntity) &&
          (!payload.waitForEnrichment ||
            isIndexedYoutubeEntityForSave(existingEntity)) &&
          (!payload.waitForIndexing ||
            isContentEntityIndexingDone(existingEntity)) &&
          (!payload.waitForRequiredMediaEnrichment ||
            !needsRequiredMediaEnrichment(existingEntity, {
              allowUnavailableTranscripts: false,
            }))
        ) {
          const entity: SavedContentEntity = {
            ...existingEntity,
            contentEntityId,
            isNew: false,
            isUpdate: false,
          };
          return hydrateSaveOutputTranscripts(
            { entity, entities: [entity], isNew: false },
            deps,
          );
        }
      }
    }
  }

  const processingRequest =
    await deps.pageInteractionsRuntimeWorkflow.contentProcessing.createContentProcessingRequest(
      {
        deps,
        payload,
        retryFailedMatchingPayload: true,
        source:
          options.source ?? getSaveContentProcessingRequestSource(payload),
      },
    );
  const retryPayload = processingRequest.retried
    ? withForcedRetryProcessing(payload)
    : payload;

  return hydrateSaveOutputTranscripts(
    await saveContentEntityWithProcessingRequest({
      payload: retryPayload,
      deps,
      processingRequestId: processingRequest.id,
    }),
    deps,
  );
}

export async function saveContentEntityWithProcessingRequest(params: {
  payload: SaveContentItemInput;
  deps: FunctionHandlerDeps;
  processingRequestId: string;
}): Promise<SaveContentOutput | SaveContentUrlOutput> {
  return holdContentProcessing({
    deps: params.deps,
    requestId: params.processingRequestId,
    work: () => saveOwnedContentEntity(params),
  });
}

async function saveOwnedContentEntity(params: {
  payload: SaveContentItemInput;
  deps: FunctionHandlerDeps;
  processingRequestId: string;
}): Promise<SaveContentOutput | SaveContentUrlOutput> {
  const { payload, deps, processingRequestId } = params;
  const { contentProcessing } = deps.pageInteractionsRuntimeWorkflow;

  try {
    if (isForcedRetryProcessingPayload(payload)) {
      await contentProcessing.patchContentProcessingResult({
        deps,
        requestId: processingRequestId,
        resultPatch: {
          asyncProcessing: {
            forced: true,
            reason: "retry",
          },
        },
      });
    }

    await deps.pageInteractionsRuntimeWorkflow.sharing.ensurePublicSharedGrantForSaveRequest(
      {
        payload,
        userId: deps.userId,
        ensureGrantForToken: async (publicToken) => {
          await deps.sharingAccessWorkflow.ensurePublicSharedGrantForToken({
            deps,
            publicToken,
          });
        },
      },
    );

    if (isSaveContentUrlInput(payload)) {
      const result = await deps.pageInteractionsRuntimeWorkflow.saveContentUrl({
        payload,
        deps,
        processingRequestId,
        save: (input) =>
          saveContentEntityCore({
            payload: input,
            deps,
            processingRequestId,
            pageContentValidated: true,
            saveContentEntity,
          }),
        fetchPublicUrlContent:
          createSaveContentWorkflowPorts().fetchPublicUrlContent,
      });
      return {
        ...result,
        jobId: processingRequestId,
      };
    }

    assertNoNestedUnsavedReferences(payload);
    const result = await saveContentEntityCore({
      payload,
      deps,
      processingRequestId,
      saveContentEntity,
    });
    return {
      ...result,
      jobId: processingRequestId,
    };
  } catch (error) {
    if (!(error instanceof ContentProcessingPendingError)) {
      await contentProcessing.failCurrentContentProcessingStage({
        deps,
        requestId: processingRequestId,
        error,
      });
    }
    throw error;
  }
}

function createSaveContentWorkflowPorts(): SaveContentWorkflowPorts {
  return {
    saveContentEntity,
    saveContentEntityWithProcessingRequest,
    fetchPublicUrlContent,
    fetchPublicWebPageContent,
  };
}

async function retryFailedSaveContentProcessingRequest(
  input: RetryFailedSaveContentProcessingRequestInput,
  deps: FunctionHandlerDeps,
): Promise<SaveContentOutput> {
  const { contentProcessing } = deps.pageInteractionsRuntimeWorkflow;
  const request = await contentProcessing.loadContentProcessingRequest({
    deps,
    requestId: input.processingRequestId,
  });
  if (!deps.userId || !request || request.user_id !== deps.userId) {
    throw new Error("Failed save request is no longer retryable");
  }

  assertSaveContentItemReplayPayload(request.original_payload);
  const payload = request.original_payload;
  await contentProcessing.restartFailedContentProcessingRequestById({
    deps,
    request,
    userId: deps.userId,
  });

  return hydrateSaveOutputTranscripts(
    await saveContentEntityWithProcessingRequest({
      payload: withForcedRetryProcessing(payload),
      deps,
      processingRequestId: request.id,
    }),
    deps,
  );
}

function assertCanSaveContent(deps: FunctionHandlerDeps): void {
  assertAuthenticatedSaveContentRequest(deps);
  assertUserCanWrite(deps.userId);
}

function normalizeSaveContentItem(params: {
  item: SaveContentItemInput;
  deps: FunctionHandlerDeps;
}) {
  // Only another backend service may exempt a save from billing.
  return normalizeUserSaveContentInput(
    params.deps.isServiceRequest
      ? params.item
      : withoutServiceOnlySaveData(withoutBillingExemption(params.item)),
  );
}

function saveAuthorizedContentBatch(params: {
  payload: SaveContentBatchInput;
  deps: FunctionHandlerDeps;
}): Promise<SaveContentBatchOutput> {
  return params.deps.pageInteractionsRuntimeWorkflow.saveContentEntityBatch(
    {
      ...params.payload,
      items: params.payload.items.map((item) =>
        normalizeSaveContentItem({ item, deps: params.deps }),
      ),
    },
    params.deps,
    createSaveContentWorkflowPorts().saveContentEntity,
  );
}

export function saveContentBatch(params: {
  payload: SaveContentBatchInput;
  deps: FunctionHandlerDeps;
}): Promise<SaveContentBatchOutput> {
  assertCanSaveContent(params.deps);
  return saveAuthorizedContentBatch(params);
}

export async function saveContentEntityFunction(
  payload: SaveContentItemInput & { responseMode: "receipt" },
  deps: FunctionHandlerDeps,
): Promise<SaveContentReceiptOutput>;

export async function saveContentEntityFunction(
  payload: SaveContentUrlInput,
  deps: FunctionHandlerDeps,
): Promise<SaveContentUrlOutput>;

export async function saveContentEntityFunction(
  payload: SaveContentInput,
  deps: FunctionHandlerDeps,
): Promise<SaveContentOutput>;

export async function saveContentEntityFunction(
  payload: ProcessQueuedSaveContentBulkImportItemInput,
  deps: FunctionHandlerDeps,
): Promise<ProcessQueuedSaveContentBulkImportItemOutput>;

export async function saveContentEntityFunction(
  payload: SaveContentBatchInput,
  deps: FunctionHandlerDeps,
): Promise<SaveContentBatchOutput>;

export async function saveContentEntityFunction(
  payload: RetryFailedSaveContentProcessingRequestInput,
  deps: FunctionHandlerDeps,
): Promise<SaveContentOutput>;

export async function saveContentEntityFunction(
  payload: SaveContentFunctionInput,
  deps: FunctionHandlerDeps,
): Promise<SaveContentFunctionOutput> {
  if (isProcessQueuedSaveContentBulkImportItemInput(payload)) {
    return processQueuedSaveContentBulkImportItemCommand(
      payload,
      deps,
      createSaveContentWorkflowPorts().saveContentEntityWithProcessingRequest,
    );
  }

  assertCanSaveContent(deps);

  if (
    "action" in payload &&
    payload.action === "retryFailedSaveContentProcessingRequest"
  ) {
    return retryFailedSaveContentProcessingRequest(payload, deps);
  }

  if (isSaveContentBatchInput(payload)) {
    return saveAuthorizedContentBatch({ payload, deps });
  }

  const normalizedPayload = normalizeSaveContentItem({ item: payload, deps });

  if (normalizedPayload.responseMode === "receipt") {
    return deps.pageInteractionsRuntimeWorkflow.saveContentEntityReceipt(
      normalizedPayload,
      deps,
      createSaveContentWorkflowPorts().saveContentEntityWithProcessingRequest,
    );
  }

  try {
    const result = await saveContentEntity(normalizedPayload, deps);
    const trackedEntityId = isSaveContentUrlInput(normalizedPayload)
      ? getReturnedContentEntityId(result.entity)
      : getFailureTrackingEntityId(normalizedPayload, result.entity);

    if (trackedEntityId) {
      await deps.pageInteractionsRuntimeWorkflow.failureInbox.clearAsyncIngestionFailure(
        {
          entityId: trackedEntityId,
          userId: deps.userId,
          fallbackEntity: isSaveContentUrlInput(normalizedPayload)
            ? (result.entity as Partial<ContentEntity> &
                Pick<ContentEntity, "type">)
            : getFailureFallbackEntity(normalizedPayload),
        },
      );
    }

    return result;
  } catch (error) {
    if (error instanceof ContentProcessingPendingError) {
      throw error;
    }

    const trackedEntityId = isSaveContentUrlInput(normalizedPayload)
      ? undefined
      : getFailureTrackingEntityId(normalizedPayload);

    if (deps.userId && trackedEntityId) {
      await deps.pageInteractionsRuntimeWorkflow.failureInbox.recordAsyncIngestionFailure(
        {
          entityId: trackedEntityId,
          userId: deps.userId,
          fallbackEntity: isSaveContentUrlInput(normalizedPayload)
            ? null
            : getFailureFallbackEntity(normalizedPayload),
          failureCode:
            error instanceof SaveInsufficientCreditsError
              ? error.errorCode
              : "save-content-entity-failed",
          failureMessage: await getErrorMessage(error),
        },
      );
    }

    throw error;
  }
}
