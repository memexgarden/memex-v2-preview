import { Effect } from "effect";
import { needsRequiredMediaEnrichment } from "@app/common/features/core/utils/content/required-media-ready";
import { attempt } from "../../core/utils/attempt";
import { assertNamedEntitiesCanBeSaved } from "./assert-named-entities-can-be-saved";
import { dedupeFetchedEntities } from "./dedupe-fetched-entities";
import { ensureRequestedSaveTags } from "./ensure-requested-save-tags";
import type { SavedPage } from "./find-reusable-saved-page";
import { finalizeSaveContentEntity } from "./finalize-save-content-entity";
import { findExistingSaveContentEntity } from "./find-existing-save-content-entity";
import { getContentEntityTagIds } from "./get-content-entity-tag-ids";
import { getSavedContentEntities } from "./get-saved-content-entities";
import { hasIndexingDoneStatus } from "./has-indexing-done-status";
import { hydrateSaveContentEntity } from "./hydrate-save-content-entity";
import { isDrawingSelectorSave } from "./is-drawing-selector-save";
import { isForcedRetryProcessingPayload } from "./is-forced-retry-processing-payload";
import { persistSaveContentEntity } from "./persist-save-content-entity";
import { planSaveContentProcessing } from "./plan-save-content-processing";
import { prepareSaveContentData } from "./prepare-save-content-data";
import { queueSaveContentMediaTranscription } from "./queue-save-content-media-transcription";
import { refreshSavedContentMetadata } from "./refresh-saved-content-metadata";
import { resolveLibrarySaveCharge } from "./resolve-library-save-charge";
import type {
  ContentEntity,
  FunctionHandlerDeps,
  SavedContentEntity,
  TweetContentEntity,
} from "./save-content-entity-shared";
import {
  ENRICHMENT_DONE_STATUS,
  isSharedContentType,
  normalizeTwitterMediaEntries,
} from "./save-content-entity-shared";
import { runInSaveTurn } from "./run-in-save-turn";
import { saveContentLibraryEntry } from "./save-content-library-entry";
import { saveUnsavedReferenceRelationships } from "./save-unsaved-reference-relationships";
import { scheduleBackgroundSaveTask } from "./schedule-background-save-task";
import { shouldRefreshTwitterMetadata } from "./should-refresh-twitter-metadata";
import { startSaveContentAutoTagging } from "./start-save-content-auto-tagging";
import { withProcessingFailureRecord } from "./with-processing-failure-record";
import type {
  SaveContentInputInternal,
  CoreSaveContentOutput,
  SaveContentEntityOperation,
} from "../logic/types";

/** Fetches, stores and starts the processing of one content item. */
export function saveContentEntityCore(params: {
  payload: SaveContentInputInternal;
  deps: FunctionHandlerDeps;
  processingRequestId?: string;
  pageContentValidated?: boolean;
  /** The stored copy that the caller found for this save. */
  savedPage?: SavedPage | null;
  saveContentEntity: SaveContentEntityOperation;
}): Effect.Effect<CoreSaveContentOutput, unknown> {
  return Effect.gen(function* () {
    const { deps, processingRequestId, saveContentEntity } = params;
    const { storage, userId } = deps;
    const { contentProcessing } = deps.pageInteractionsRuntimeWorkflow;
    if (params.payload.data.type === "annotation") {
      return yield* deps.pageInteractionsRuntimeWorkflow.saveAnnotationContentEntity(
        {
          payload: params.payload,
          deps,
          saveContentEntity: (input) => saveContentEntity(input, deps),
          processingRequestId,
        },
      );
    }
    assertCanSaveWithoutUser(params.payload, userId);
    const authUserId = userId ?? "";
    if (userId) {
      yield* assertNamedEntitiesCanBeSaved({
        payload: params.payload,
        userId,
        storage,
      });
    }
    const unsavedReferenceResult = yield* attempt(() =>
      deps.pageInteractionsRuntimeWorkflow.resolveUnsavedReferencesForSave({
        payload: params.payload,
        userId: authUserId,
        saveContentEntity: (input) => saveContentEntity(input, deps),
      }),
    );
    const prepared = yield* prepareSaveContentData({
      payload: unsavedReferenceResult.payload,
      deps,
      authUserId,
      processingRequestId,
      pageContentValidated: params.pageContentValidated ?? false,
      savedPage: params.savedPage ?? null,
    });
    const {
      externalId,
      bookAliasKeys,
      initializedPdfSave,
      pageContentValidated,
      savedPage,
    } = prepared;
    let { contentType } = prepared;
    const isPdfContent = contentType === "pdf";
    const incomingTwitterMedia =
      contentType === "twitter"
        ? normalizeTwitterMediaEntries(prepared.payload.data)
        : [];
    const {
      payload,
      existingEntity,
      existingBookContentId,
      isPersonalWebHtmlFallback,
      entityData: preparedEntityData,
    } = yield* findExistingSaveContentEntity({
      payload: prepared.payload,
      contentType,
      entityData: prepared.entityData,
      externalId,
      bookAliasKeys,
      savedPage,
      userId,
      authUserId,
      storage,
    });
    // The charge and the write must use the same row.
    const storedRowId =
      existingBookContentId ??
      (!initializedPdfSave && userId && externalId
        ? yield* deps.pageInteractionsRuntimeWorkflow.preparation.findRowOfItemStoredTwice(
            {
              type: contentType as ContentEntity["type"],
              externalId,
              userId,
            },
          )
        : null);
    const librarySaveChargeMicros = yield* resolveLibrarySaveCharge({
      payload,
      contentType,
      initializedPdfSave,
      storedRowId,
      contentEntityId:
        initializedPdfSave?.contentEntityId ??
        existingEntity?.id ??
        payload.data.id,
      externalId,
      authUserId,
      deps,
    });
    const shouldReturnExistingEntityImmediately =
      payload.waitForEnrichment === true &&
      !(contentType === "twitter" && isForcedRetryProcessingPayload(payload)) &&
      !(
        pageContentValidated &&
        (contentType === "web" || contentType === "substack")
      ) &&
      existingEntity != null &&
      !(
        existingEntity.type === "facebook" &&
        (existingEntity.media?.length ?? 0) === 0
      ) &&
      (existingEntity as { status?: unknown }).status ===
        ENRICHMENT_DONE_STATUS &&
      !shouldRefreshTwitterMetadata(existingEntity);
    const existingSharedTwitterEntity =
      contentType === "twitter" && externalId && !existingEntity
        ? yield* attempt(() =>
            storage.pageInteractions.loadSharedTwitterContentEntity(
              externalId as string,
            ),
          )
        : null;
    const persistedExistingTwitterEntity =
      contentType === "twitter"
        ? existingEntity?.type === "twitter"
          ? existingEntity
          : existingSharedTwitterEntity
        : null;
    const shouldRefreshPersistedTwitterMetadata = shouldRefreshTwitterMetadata(
      persistedExistingTwitterEntity,
    );
    // A stored post whose enrichment never ran still needs its media
    // transcribed and described, so it is not short-circuited.
    const shouldShortCircuitExistingTwitterSave =
      persistedExistingTwitterEntity != null &&
      !isForcedRetryProcessingPayload(payload) &&
      !shouldRefreshPersistedTwitterMetadata &&
      ((persistedExistingTwitterEntity as { status?: unknown }).status ===
        ENRICHMENT_DONE_STATUS ||
        hasIndexingDoneStatus(persistedExistingTwitterEntity));

    const hydration = yield* hydrateSaveContentEntity({
      payload,
      contentType,
      entityData: preparedEntityData,
      externalId,
      existingEntity,
      authUserId,
      saveReferencedContent: (input) =>
        saveContentEntity(input, { ...deps, userId: deps.userId ?? null }),
      twitter: {
        storedEntity:
          persistedExistingTwitterEntity as TweetContentEntity | null,
        shouldRefreshMetadata: shouldRefreshPersistedTwitterMetadata,
        incomingTwitterMedia,
      },
      pageContentValidated,
      shouldReturnExistingEntityImmediately,
      deps,
    });
    const { entityData } = hydration;
    contentType = hydration.contentType ?? contentType;
    const fetchedEntities = hydration.fetchedEntities ?? [
      ...unsavedReferenceResult.savedReferenceEntities,
    ];
    const needsAwaitedRequiredMediaEnrichment =
      payload.waitForRequiredMediaEnrichment === true &&
      needsRequiredMediaEnrichment(entityData, {
        allowUnavailableTranscripts: false,
      });
    const shouldWaitForEnrichment =
      !isPdfContent &&
      !isDrawingSelectorSave(entityData) &&
      (payload.waitForEnrichment === true ||
        payload.waitForIndexing === true ||
        needsAwaitedRequiredMediaEnrichment);

    const {
      contentEntityId,
      insertedNewContentEntity,
      libraryEntry,
      isNewLibraryEntry,
      plan,
      entity,
      tags,
    } = yield* runInSaveTurn({
      entityData,
      userId,
      services: deps.services,
      // The turn lasts until the request names its content. The next copy then
      // sees that the processing of this content already runs.
      work: Effect.gen(function* () {
        const {
          contentEntityId,
          insertedNewContentEntity,
          deterministicSharedSelectorLibraryId,
          missingWebMetadataToRefresh,
        } = yield* persistSaveContentEntity({
          payload,
          contentType,
          entityData,
          initializedPdfSave,
          storedRowId,
          isPersonalWebHtmlFallback,
          savedPage,
          userId,
          authUserId,
          storage,
        });
        yield* refreshSavedContentMetadata({
          contentEntityId,
          contentType,
          entityData,
          existingEntity,
          bookAliasKeys,
          metadataToRefresh: hydration.metadataToRefresh,
          missingWebMetadataToRefresh,
          storedTwitterEntity: existingEntity ?? existingSharedTwitterEntity,
          incomingTwitterMedia,
          shouldShortCircuitExistingTwitterSave,
          skipUserLibrary: payload.skipUserLibrary,
          authUserId,
          storage,
        });

        const libraryEntry = payload.skipUserLibrary
          ? null
          : yield* saveContentLibraryEntry({
              payload,
              contentType,
              contentEntityId,
              entityData,
              externalId,
              requestedCreatedAt: prepared.requestedCreatedAt,
              librarySaveChargeMicros,
              deterministicSharedSelectorLibraryId,
              authUserId,
              deps,
            });
        yield* saveUnsavedReferenceRelationships({
          unsavedReferences: payload.unsavedReferences,
          contentEntityId,
          deps,
        });

        const isNewLibraryEntry = libraryEntry?.isNewLibraryEntry ?? false;
        const appliedRequestedTags = libraryEntry?.appliedRequestedTags ?? [];
        const isUpdateType = [
          "annotation",
          "chatThread",
          "selector",
          "image",
          "transcribedMedia",
        ].includes(contentType);
        const isUpdate = !isNewLibraryEntry && isUpdateType;
        const savedEntity = {
          ...entityData,
          ...(appliedRequestedTags.length > 0
            ? {
                tag_ids: [
                  ...new Set([
                    ...getContentEntityTagIds(entityData),
                    ...appliedRequestedTags.map((tag) => tag.id),
                  ]),
                ],
              }
            : {}),
          id: userId ? contentEntityId : undefined,
          contentEntityId,
          isNew: isNewLibraryEntry,
          isUpdate,
        } as SavedContentEntity;
        const plan = yield* planSaveContentProcessing({
          payload,
          contentType,
          contentEntityId,
          entity: savedEntity,
          processingRequestId,
          authUserId,
          insertedNewContentEntity,
          isPdfContent,
          isUpdateType,
          needsAwaitedRequiredMediaEnrichment,
          shouldReturnExistingEntityImmediately,
          shouldShortCircuitExistingTwitterSave,
          shouldWaitForEnrichment,
          deps,
        });
        const { entity, tags } = yield* ensureRequestedSaveTags({
          payload,
          contentEntityId,
          entity: savedEntity,
          appliedRequestedTags,
          authUserId,
          deps,
        });

        yield* attempt(() =>
          contentProcessing.markContentProcessingStageCompleted({
            deps,
            requestId: processingRequestId,
            stage: "fetch",
            contentEntityId,
            contentType,
            resultPatch: {
              entity: {
                contentEntityId,
                type: contentType,
                isNew: isNewLibraryEntry,
                isUpdate,
              },
              ...(savedPage ? { reusedSavedPage: true } : {}),
            },
          }),
        );
        return {
          contentEntityId,
          insertedNewContentEntity,
          libraryEntry,
          isNewLibraryEntry,
          plan,
          entity,
          tags,
        };
      }),
    });
    const enrichReason = insertedNewContentEntity ? "insert" : "update";
    const mediaTranscription = yield* queueSaveContentMediaTranscription({
      entity,
      contentType,
      contentEntityId,
      processingRequestId,
      reason: enrichReason,
      skipBilling: payload.skipBilling,
      authUserId,
      deps,
    });
    const hasQueuedMediaTranscription =
      mediaTranscription.requestIds.length > 0;
    const autoTagging = yield* startSaveContentAutoTagging({
      contentType,
      contentEntityId,
      processingRequestId,
      isPdfContent,
      hasQueuedMediaTranscription,
      shouldSkipAsyncProcessing: plan.shouldSkipAsyncProcessing,
      skipEnrichmentScheduling: payload.skipEnrichmentScheduling,
      authUserId,
      deps,
    });
    if (hasQueuedMediaTranscription && processingRequestId) {
      yield* attempt(() =>
        contentProcessing.patchContentProcessingResult({
          deps,
          requestId: processingRequestId,
          resultPatch: {
            asyncProcessing: {
              delegated: true,
              reason: "media-transcription-processing-requests",
              requestIds: mediaTranscription.requestIds,
              createdRequestIds: mediaTranscription.createdRequestIds,
            },
          },
        }),
      );
    }

    const finalized = finalizeSaveContentEntity({
      payload,
      contentType,
      contentEntityId,
      entityData,
      entity,
      processingRequestId,
      authUserId,
      savedLibraryId: libraryEntry?.savedLibraryId,
      persistedExistingTwitterEntity,
      enrichReason,
      isPdfContent,
      pdfJobId: initializedPdfSave?.jobId,
      needsAwaitedRequiredMediaEnrichment,
      shouldWaitForEnrichment,
      plan,
      mediaTranscription,
      autoTagging,
      deps,
    });
    let responseEntity = entity;
    if (payload.waitForFetch && !shouldWaitForEnrichment && !isPdfContent) {
      scheduleBackgroundSaveTask({
        deps,
        work: withProcessingFailureRecord({
          deps,
          processingRequestId,
          work: finalized,
        }),
        processingRequestId,
        contentEntityId,
        contentType,
      });
    } else {
      responseEntity = yield* finalized;
    }
    const { pendingQuotedTweetSave } = hydration;
    const quotedEntities = pendingQuotedTweetSave
      ? getSavedContentEntities(yield* attempt(() => pendingQuotedTweetSave))
      : [];

    return {
      entity: responseEntity,
      entities: dedupeFetchedEntities([
        responseEntity,
        ...fetchedEntities,
        ...quotedEntities,
      ]) ?? [responseEntity],
      isNew: isNewLibraryEntry,
      tags,
      jobId: processingRequestId,
    };
  });
}

function assertCanSaveWithoutUser(
  payload: SaveContentInputInternal,
  userId: string | null | undefined,
): void {
  const contentType = (payload.data.type as string) || "";
  const canRunWithoutUser =
    !userId &&
    (isSharedContentType(contentType) ||
      contentType === "selector" ||
      contentType === "web" ||
      contentType === "substack") &&
    payload.skipUserLibrary === true &&
    payload.skipBilling === true;
  if (!userId && !canRunWithoutUser) {
    throw new Error("Authentication required");
  }
}
