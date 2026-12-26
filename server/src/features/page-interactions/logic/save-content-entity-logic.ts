import { Effect } from "effect";
import { assertUserCanWrite } from "@app/common/features/core/utils/read-only-demo-error";
import { needsRequiredMediaEnrichment } from "@app/common/features/core/utils/content/required-media-ready";
import { ContentProcessingPendingError } from "~/features/content-processing/types";
import { holdContentProcessingEffect } from "~/features/core/utils/content-processing-ownership";
import { attempt, attemptSync } from "../../core/utils/attempt";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { getErrorMessage } from "../../core/utils/error-message";
import { assertAuthenticatedSaveContentRequest } from "../utils/assert-authenticated-save-content-request";
import { assertSaveTargetsAreAccessible } from "../utils/assert-save-targets-are-accessible";
import { assertNoNestedUnsavedReferences } from "../utils/assert-no-nested-unsaved-references";
import { assertSaveContentItemReplayPayload } from "../utils/assert-save-content-item-replay-payload";
import { fetchPublicUrlContent } from "../utils/fetch-public-url-content";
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
import { withProcessingFailureRecord } from "../utils/with-processing-failure-record";
import { withForcedRetryProcessing } from "~/features/core/utils/with-forced-retry-processing";
import type {
  SaveContentInputInternal,
  SaveContentEntityOperation,
  SaveContentEntityWithProcessingRequestOperation,
  SaveContentEntityOptions,
} from "./types";
import { SaveInsufficientCreditsError } from "@app/common/features/entitlements/types";
import { ContentEntityNotSavableError } from "../utils/content-entity-not-savable-error";

export function saveContentEntity(
  payload: SaveContentUrlInput,
  deps: FunctionHandlerDeps,
  options?: SaveContentEntityOptions,
): Promise<SaveContentUrlOutput>;

export function saveContentEntity(
  payload: SaveContentInputInternal,
  deps: FunctionHandlerDeps,
  options?: SaveContentEntityOptions,
): Promise<SaveContentOutput>;

export function saveContentEntity(
  payload: SaveContentInputInternal,
  deps: FunctionHandlerDeps,
  options?: SaveContentEntityOptions,
): Promise<SaveContentOutput | SaveContentUrlOutput> {
  return runBoundaryEffect(saveContentEntityEffect(payload, deps, options));
}

/** A complete video in the library of the user needs no new request. */
function reuseSavedYoutubeEntity(
  payload: SaveContentInputInternal,
  deps: FunctionHandlerDeps,
): Effect.Effect<SaveContentOutput | null, unknown> {
  const { userId } = deps;
  return Effect.gen(function* () {
    const canReuseSavedYoutubeEntity =
      userId &&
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

    if (canReuseSavedYoutubeEntity) {
      const externalId =
        payload.data.external_id ??
        (typeof payload.data.url === "string"
          ? getContentIdForUrl(payload.data.url)
          : undefined);
      if (externalId) {
        const contentEntityId = yield* attempt(() =>
          mapSharedContentIdDeterministic({
            type: "youtube",
            externalId,
          }),
        );
        if (!payload.data.id || payload.data.id === contentEntityId) {
          const [libraryEntryId, [existingEntity]] = yield* attempt(() =>
            Promise.all([
              deps.storage.pageInteractions.getUserLibraryEntryIdForContentId({
                userId,
                contentEntityId,
              }),
              deps.storage.pageInteractions.getDirectContentEntitiesByIds(
                [contentEntityId],
                { user_id: userId, includeTags: true },
              ),
            ]),
          );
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
            return yield* hydrateTranscripts(
              { entity, entities: [entity], isNew: false },
              deps,
            );
          }
        }
      }
    }
    return null;
  });
}

function saveContentEntityEffect(
  payload: SaveContentInputInternal,
  deps: FunctionHandlerDeps,
  options: SaveContentEntityOptions = {},
): Effect.Effect<SaveContentOutput | SaveContentUrlOutput, unknown> {
  return Effect.gen(function* () {
    const savedVideo = yield* reuseSavedYoutubeEntity(payload, deps);
    if (savedVideo) return savedVideo;
    // Before the request exists, so that a refusal stores nothing.
    if (!options.isAuthorized) yield* authorizeSave(payload, deps);

    const processingRequest = yield* attempt(() =>
      deps.pageInteractionsRuntimeWorkflow.contentProcessing.createContentProcessingRequest(
        {
          deps,
          payload,
          retryFailedMatchingPayload: true,
          source:
            options.source ?? getSaveContentProcessingRequestSource(payload),
        },
      ),
    );
    const retryPayload = processingRequest.retried
      ? withForcedRetryProcessing(payload)
      : payload;

    return yield* hydrateTranscripts(
      yield* runSaveRequest({
        payload: retryPayload,
        deps,
        processingRequestId: processingRequest.id,
        isAuthorized: true,
      }),
      deps,
    );
  });
}

function hydrateTranscripts<
  Output extends SaveContentOutput | SaveContentUrlOutput,
>(output: Output, deps: FunctionHandlerDeps): Effect.Effect<Output, unknown> {
  return hydrateSaveOutputTranscripts(output, deps);
}

export function saveContentEntityWithProcessingRequest(
  params: SaveRequest,
): Promise<SaveContentOutput | SaveContentUrlOutput> {
  return runBoundaryEffect(runSaveRequest(params));
}

type SaveRequest =
  Parameters<SaveContentEntityWithProcessingRequestOperation>[0] & {
    isAuthorized?: boolean;
  };

/** Lets the user of a share link write, and refuses a target of others. */
function authorizeSave(
  payload: SaveContentItemInput | SaveContentInputInternal,
  deps: FunctionHandlerDeps,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    yield* deps.pageInteractionsRuntimeWorkflow.sharing
      .ensurePublicSharedGrantForSaveRequest({
        payload,
        userId: deps.userId,
        ensureGrantForToken: (publicToken) =>
          deps.sharingAccessWorkflow.ensurePublicSharedGrantForToken({
            deps,
            publicToken,
          }),
      })
      .pipe(Effect.uninterruptible);
    yield* assertSaveTargetsAreAccessible({ payload, deps });
  });
}

/** Saves an item that an authorized save contains. */
const saveContainedEntity = ((
  payload: SaveContentInputInternal,
  deps: FunctionHandlerDeps,
  options?: SaveContentEntityOptions,
) =>
  saveContentEntity(payload, deps, {
    ...options,
    isAuthorized: true,
  })) as SaveContentEntityOperation;

/** An accepted save runs to its end, so that its request shows the outcome. */
function runSaveRequest(
  params: SaveRequest,
): Effect.Effect<SaveContentOutput | SaveContentUrlOutput, unknown> {
  const { deps, processingRequestId } = params;
  return holdContentProcessingEffect({
    deps,
    requestId: processingRequestId,
    work: withProcessingFailureRecord({
      deps,
      processingRequestId,
      work: saveOwnedContentEntity(params),
    }),
  }).pipe(Effect.uninterruptible);
}

function saveOwnedContentEntity(
  params: SaveRequest,
): Effect.Effect<SaveContentOutput | SaveContentUrlOutput, unknown> {
  const { payload, deps, processingRequestId } = params;
  const workflow = deps.pageInteractionsRuntimeWorkflow;
  return Effect.gen(function* () {
    if (isForcedRetryProcessingPayload(payload)) {
      yield* attempt(() =>
        workflow.contentProcessing.patchContentProcessingResult({
          deps,
          requestId: processingRequestId,
          resultPatch: { asyncProcessing: { forced: true, reason: "retry" } },
        }),
      );
    }

    if (!params.isAuthorized) yield* authorizeSave(payload, deps);

    if (isSaveContentUrlInput(payload)) {
      const result = yield* workflow.saveContentUrl({
        payload,
        deps,
        processingRequestId,
        save: (input, savedPage) =>
          saveContentEntityCore({
            payload: input,
            deps,
            processingRequestId,
            pageContentValidated: true,
            savedPage,
            saveContentEntity: saveContainedEntity,
          }),
        fetchPublicUrlContent,
      });
      return { ...result, jobId: processingRequestId };
    }

    assertNoNestedUnsavedReferences(payload);
    const result = yield* saveContentEntityCore({
      payload,
      deps,
      processingRequestId,
      saveContentEntity: saveContainedEntity,
    });
    return { ...result, jobId: processingRequestId };
  });
}

function retryFailedSaveContentProcessingRequest(
  input: RetryFailedSaveContentProcessingRequestInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<SaveContentOutput, unknown> {
  const { userId } = deps;
  return Effect.gen(function* () {
    const { contentProcessing } = deps.pageInteractionsRuntimeWorkflow;
    const request = yield* attempt(() =>
      contentProcessing.loadContentProcessingRequest({
        deps,
        requestId: input.processingRequestId,
      }),
    );
    if (!userId || !request || request.user_id !== userId) {
      return yield* Effect.fail(
        new Error("Failed save request is no longer retryable"),
      );
    }

    const payload = yield* attemptSync(() => {
      const stored: unknown = request.original_payload;
      assertSaveContentItemReplayPayload(stored);
      return stored;
    });
    yield* attempt(() =>
      contentProcessing.restartFailedContentProcessingRequestById({
        deps,
        request,
        userId,
      }),
    );

    return yield* hydrateTranscripts(
      yield* runSaveRequest({
        payload: withForcedRetryProcessing(payload),
        deps,
        processingRequestId: request.id,
      }),
      deps,
    );
  });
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
}): Effect.Effect<SaveContentBatchOutput, unknown> {
  return params.deps.pageInteractionsRuntimeWorkflow.saveContentEntityBatch(
    {
      ...params.payload,
      items: params.payload.items.map((item) =>
        normalizeSaveContentItem({ item, deps: params.deps }),
      ),
    },
    params.deps,
    saveContentEntity,
  );
}

export function saveContentBatch(params: {
  payload: SaveContentBatchInput;
  deps: FunctionHandlerDeps;
}): Promise<SaveContentBatchOutput> {
  assertCanSaveContent(params.deps);
  return runBoundaryEffect(saveAuthorizedContentBatch(params));
}

export function saveContentEntityFunction(
  payload: SaveContentItemInput & { responseMode: "receipt" },
  deps: FunctionHandlerDeps,
): Promise<SaveContentReceiptOutput>;

export function saveContentEntityFunction(
  payload: SaveContentUrlInput,
  deps: FunctionHandlerDeps,
): Promise<SaveContentUrlOutput>;

export function saveContentEntityFunction(
  payload: SaveContentInput,
  deps: FunctionHandlerDeps,
): Promise<SaveContentOutput>;

export function saveContentEntityFunction(
  payload: ProcessQueuedSaveContentBulkImportItemInput,
  deps: FunctionHandlerDeps,
): Promise<ProcessQueuedSaveContentBulkImportItemOutput>;

export function saveContentEntityFunction(
  payload: SaveContentBatchInput,
  deps: FunctionHandlerDeps,
): Promise<SaveContentBatchOutput>;

export function saveContentEntityFunction(
  payload: RetryFailedSaveContentProcessingRequestInput,
  deps: FunctionHandlerDeps,
): Promise<SaveContentOutput>;

export function saveContentEntityFunction(
  payload: SaveContentFunctionInput,
  deps: FunctionHandlerDeps,
): Promise<SaveContentFunctionOutput> {
  return runBoundaryEffect(runSaveFunction(payload, deps));
}

function runSaveFunction(
  payload: SaveContentFunctionInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<SaveContentFunctionOutput, unknown> {
  return Effect.gen(function* () {
    if (isProcessQueuedSaveContentBulkImportItemInput(payload)) {
      return yield* processQueuedSaveContentBulkImportItemCommand(
        payload,
        deps,
        saveContentEntityWithProcessingRequest,
      );
    }

    assertCanSaveContent(deps);

    if (
      "action" in payload &&
      payload.action === "retryFailedSaveContentProcessingRequest"
    ) {
      return yield* retryFailedSaveContentProcessingRequest(payload, deps);
    }

    if (isSaveContentBatchInput(payload)) {
      return yield* saveAuthorizedContentBatch({ payload, deps });
    }

    const item = normalizeSaveContentItem({ item: payload, deps });
    if (item.responseMode === "receipt") {
      yield* authorizeSave(item, deps);
      return yield* attempt(() =>
        deps.pageInteractionsRuntimeWorkflow.saveContentEntityReceipt(
          item,
          deps,
          saveContentEntityWithProcessingRequest,
        ),
      );
    }
    return yield* saveItem(item, deps);
  });
}

/** Saves one item and keeps the list of failed links of the user current. */
function saveItem(
  payload: SaveContentItemInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<SaveContentOutput | SaveContentUrlOutput, unknown> {
  const { failureInbox } = deps.pageInteractionsRuntimeWorkflow;
  const recordFailure = (error: unknown) => {
    const entityId = isSaveContentUrlInput(payload)
      ? undefined
      : getFailureTrackingEntityId(payload);
    if (
      error instanceof ContentProcessingPendingError ||
      // The list would show the address of the item of the other account.
      error instanceof ContentEntityNotSavableError ||
      !deps.userId ||
      !entityId
    ) {
      return Effect.void;
    }
    return attempt(async () =>
      failureInbox.recordAsyncIngestionFailure({
        entityId,
        userId: deps.userId,
        fallbackEntity: isSaveContentUrlInput(payload)
          ? null
          : getFailureFallbackEntity(payload),
        failureCode:
          error instanceof SaveInsufficientCreditsError
            ? error.errorCode
            : "save-content-entity-failed",
        failureMessage: await getErrorMessage(error),
      }),
    );
  };
  return Effect.gen(function* () {
    const result = yield* saveContentEntityEffect(payload, deps);
    const entityId = isSaveContentUrlInput(payload)
      ? getReturnedContentEntityId(result.entity)
      : getFailureTrackingEntityId(payload, result.entity);
    if (entityId) {
      yield* attempt(() =>
        failureInbox.clearAsyncIngestionFailure({
          entityId,
          userId: deps.userId,
          fallbackEntity: isSaveContentUrlInput(payload)
            ? (result.entity as Partial<ContentEntity> &
                Pick<ContentEntity, "type">)
            : getFailureFallbackEntity(payload),
        }),
      );
    }
    return result;
  }).pipe(
    Effect.catchDefect((defect) => Effect.fail(defect)),
    Effect.tapError(recordFailure),
  );
}
