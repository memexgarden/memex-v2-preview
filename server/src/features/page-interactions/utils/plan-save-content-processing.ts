import type { PageInteractionsRuntimeWorkflow } from "../../core/handlers/types";
import { isContentEntityIndexingDone } from "./is-content-entity-indexing-done";
import { isForcedRetryProcessingPayload } from "./is-forced-retry-processing-payload";
import { isStoredContentEntityIndexingDone } from "./is-stored-content-entity-indexing-done";
import type {
  FunctionHandlerDeps,
  LinkedInProfileContentEntity,
  SavedContentEntity,
  TwitterProfileContentEntity,
} from "./save-content-entity-shared";
import type { SaveContentInputInternal } from "../logic/types";

export type SaveContentProcessingPlan = {
  hasExistingContentEntityIndexingDone: boolean;
  shouldSkipIndexedExistingContentEntityProcessing: boolean;
  shouldSkipAsyncProcessing: boolean;
  activeProcessingRequest: Awaited<
    ReturnType<
      PageInteractionsRuntimeWorkflow["contentProcessing"]["findActiveContentProcessingRequestForContentEntity"]
    >
  >;
};

/** Finds out which processing the stored content still needs. */
export async function planSaveContentProcessing(params: {
  payload: SaveContentInputInternal;
  contentType: string;
  contentEntityId: string;
  entity: SavedContentEntity;
  processingRequestId?: string;
  authUserId: string;
  insertedNewContentEntity: boolean;
  isPdfContent: boolean;
  isUpdateType: boolean;
  needsAwaitedRequiredMediaEnrichment: boolean;
  shouldReturnExistingEntityImmediately: boolean;
  shouldShortCircuitExistingTwitterSave: boolean;
  shouldWaitForEnrichment: boolean;
  deps: FunctionHandlerDeps;
}): Promise<SaveContentProcessingPlan> {
  const {
    payload,
    contentType,
    contentEntityId,
    entity,
    processingRequestId,
    authUserId,
    deps,
  } = params;
  const shouldCheckExistingContentEntityIndexingDone =
    !isForcedRetryProcessingPayload(payload) &&
    !params.insertedNewContentEntity &&
    !params.isUpdateType;
  const hasExistingContentEntityIndexingDone =
    shouldCheckExistingContentEntityIndexingDone &&
    (isContentEntityIndexingDone(entity) ||
      (await isStoredContentEntityIndexingDone({
        deps,
        contentEntityId,
      })));
  const hasCompleteTwitterProfileIndex =
    !hasExistingContentEntityIndexingDone ||
    contentType !== "twitterProfile" ||
    (await deps.pageInteractionsRuntimeWorkflow.preparation.hasCompleteTwitterProfileSearchChunks(
      {
        contentEntityId,
        entity: entity as Partial<TwitterProfileContentEntity>,
      },
    ));
  const hasCompleteLinkedInProfileIndex =
    !hasExistingContentEntityIndexingDone ||
    contentType !== "linkedinProfile" ||
    (await deps.pageInteractionsRuntimeWorkflow.preparation.hasCompleteSocialIdentitySearchChunks(
      {
        contentEntityId,
        contentType: "linkedinProfile",
        entity: entity as Partial<LinkedInProfileContentEntity>,
      },
    ));
  const [storedFacebookEntity] =
    hasExistingContentEntityIndexingDone && contentType === "facebook"
      ? await deps.storage.pageInteractions.getDirectContentEntitiesByIds(
          [contentEntityId],
          { user_id: authUserId },
        )
      : [];
  const requiresStoredFacebookMediaHydration =
    storedFacebookEntity?.type === "facebook" &&
    (storedFacebookEntity.media?.length ?? 0) === 0;
  const shouldSkipIndexedExistingContentEntityProcessing =
    hasExistingContentEntityIndexingDone &&
    !requiresStoredFacebookMediaHydration &&
    hasCompleteTwitterProfileIndex &&
    hasCompleteLinkedInProfileIndex;
  const activeProcessingRequest =
    !shouldSkipIndexedExistingContentEntityProcessing &&
    !params.shouldWaitForEnrichment &&
    !payload.waitForIndexing
      ? await deps.pageInteractionsRuntimeWorkflow.contentProcessing.findActiveContentProcessingRequestForContentEntity(
          {
            deps,
            contentEntityId,
            excludeRequestId: processingRequestId,
          },
        )
      : null;
  const shouldSkipAsyncProcessing =
    (shouldSkipIndexedExistingContentEntityProcessing &&
      !params.needsAwaitedRequiredMediaEnrichment) ||
    (params.shouldReturnExistingEntityImmediately &&
      !params.needsAwaitedRequiredMediaEnrichment) ||
    (params.shouldShortCircuitExistingTwitterSave &&
      !params.needsAwaitedRequiredMediaEnrichment) ||
    activeProcessingRequest != null ||
    params.isPdfContent;
  return {
    hasExistingContentEntityIndexingDone,
    shouldSkipIndexedExistingContentEntityProcessing,
    shouldSkipAsyncProcessing,
    activeProcessingRequest,
  };
}
