import { needsRequiredMediaEnrichment } from "@app/common/features/core/utils/content/required-media-ready";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type {
  ContentEntity,
  FunctionHandlerDeps,
} from "./save-content-entity-shared";
import { scheduleAutoTagContentInvocation } from "./schedule-auto-tag-content-invocation";

export type SaveContentAutoTagging = {
  persistedEntity: Partial<ContentEntity> | null;
  mustWaitForMedia: boolean;
  handledAfterFetch: boolean;
};

/** Tags the content after the fetch when its stored text is already usable. */
export async function startSaveContentAutoTagging(params: {
  contentType: string;
  contentEntityId: string;
  processingRequestId?: string;
  isPdfContent: boolean;
  hasQueuedMediaTranscription: boolean;
  shouldSkipAsyncProcessing: boolean;
  skipEnrichmentScheduling: boolean | undefined;
  authUserId: string;
  deps: FunctionHandlerDeps;
}): Promise<SaveContentAutoTagging> {
  const {
    contentType,
    contentEntityId,
    processingRequestId,
    authUserId,
    deps,
  } = params;
  const persistedAutoTaggingRow = await runBoundaryEffect(
    deps.storage.autoTagging.getContentEntityRow(contentEntityId),
  );
  const persistedAutoTaggingEntity = persistedAutoTaggingRow
    ? ({
        ...persistedAutoTaggingRow.metadata,
        type: persistedAutoTaggingRow.type,
      } as Partial<ContentEntity>)
    : null;
  const mustWaitForAutoTaggingMedia =
    params.isPdfContent ||
    params.hasQueuedMediaTranscription ||
    (contentType === "image" &&
      !params.shouldSkipAsyncProcessing &&
      !params.skipEnrichmentScheduling) ||
    (persistedAutoTaggingEntity != null &&
      needsRequiredMediaEnrichment(persistedAutoTaggingEntity));
  const hasUsableFetchedAutoTagging =
    persistedAutoTaggingEntity != null &&
    (await deps.pageInteractionsRuntimeWorkflow.preparation.hasUsableFetchedAutoTaggingContent(
      persistedAutoTaggingEntity,
    ));
  let autoTaggingHandledAfterFetch = false;
  if (
    !mustWaitForAutoTaggingMedia &&
    hasUsableFetchedAutoTagging &&
    contentType !== "selector"
  ) {
    autoTaggingHandledAfterFetch = true;
    await autoTagSavedContent({
      contentEntityId,
      contentType,
      processingRequestId,
      authUserId,
      deps,
    });
  }
  return {
    persistedEntity: persistedAutoTaggingEntity,
    mustWaitForMedia: mustWaitForAutoTaggingMedia,
    handledAfterFetch: autoTaggingHandledAfterFetch,
  };
}

/** Schedules auto tagging, or completes the stage when the user has no rules. */
export async function autoTagSavedContent(params: {
  contentType: string;
  contentEntityId: string;
  processingRequestId?: string;
  authUserId: string;
  deps: FunctionHandlerDeps;
}): Promise<void> {
  const {
    contentType,
    contentEntityId,
    processingRequestId,
    authUserId,
    deps,
  } = params;
  const skippedAutoTagging =
    await deps.pageInteractionsRuntimeWorkflow.preparation.completeAutoTaggingSkippedIfNoActiveRules(
      {
        userId: authUserId,
        processingRequestId,
      },
    );
  if (!skippedAutoTagging) {
    scheduleAutoTagContentInvocation({
      deps,
      userId: authUserId,
      contentEntityId,
      contentType,
      processingRequestId,
    });
  }
}
