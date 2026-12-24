import { ContentProcessingPendingError } from "~/features/content-processing/types";
import { getContentMediaForTranscriptionProcessing } from "./media-transcription-processing-queue";
import type {
  FunctionHandlerDeps,
  SavedContentEntity,
} from "./save-content-entity-shared";
import { scheduleAutoTagContentInvocation } from "./schedule-auto-tag-content-invocation";
import { triggerMediaTranscriptionWorker } from "./trigger-media-transcription-worker";

type TranscriptionWait = { timeoutMs: number; pollIntervalMs: number };

export type QueuedMediaTranscription = {
  requestIds: string[];
  createdRequestIds: string[];
  /** Starts the worker once. Later calls get the same result. */
  trigger: () => Promise<void>;
  /** Waits for the transcriptions and completes the enrichment of the save. */
  completeParentEnrichment: (wait?: TranscriptionWait) => Promise<void>;
};

/** Creates the transcription requests for the media of the saved content. */
export async function queueSaveContentMediaTranscription(params: {
  entity: SavedContentEntity;
  contentType: string;
  contentEntityId: string;
  processingRequestId?: string;
  reason: "insert" | "update";
  skipBilling: boolean | undefined;
  authUserId: string;
  deps: FunctionHandlerDeps;
}): Promise<QueuedMediaTranscription> {
  const {
    contentType,
    contentEntityId,
    processingRequestId,
    authUserId,
    deps,
  } = params;
  const { contentProcessing } = deps.pageInteractionsRuntimeWorkflow;
  const media = getContentMediaForTranscriptionProcessing({
    contentType,
    entity: params.entity,
  });
  const requests =
    media.length > 0
      ? await deps.pageInteractionsRuntimeWorkflow.mediaTranscriptionQueue.ensureMediaTranscriptionProcessingRequests(
          {
            userId: deps.userId,
            parentRequestId: processingRequestId,
            contentEntityId,
            contentType,
            media,
            reason: params.reason,
            skipBilling: params.skipBilling,
          },
        )
      : null;
  const requestIds = requests?.requestIds ?? [];
  const createdRequestIds = requests?.createdRequestIds ?? [];

  let triggerPromise: Promise<void> | null = null;
  const trigger = (): Promise<void> => {
    if (requestIds.length === 0) {
      return Promise.resolve();
    }
    triggerPromise ??= triggerMediaTranscriptionWorker({
      deps,
      contentEntityId,
      requestIds,
    });
    return triggerPromise;
  };
  const completeParentEnrichment = async (
    wait?: TranscriptionWait,
  ): Promise<void> => {
    try {
      await trigger();
      await Promise.all(
        requestIds.map((requestId) =>
          contentProcessing.waitForContentProcessingStage({
            ...wait,
            deps,
            requestId,
            stage: "enrichment",
          }),
        ),
      );
      await contentProcessing.markContentProcessingStageCompleted({
        deps,
        requestId: processingRequestId,
        stage: "enrichment",
        contentEntityId,
        contentType,
        resultPatch: {
          mediaTranscription: {
            requestIds,
            createdRequestIds,
            completed: true,
          },
        },
      });
      scheduleAutoTagContentInvocation({
        deps,
        userId: authUserId,
        contentEntityId,
        contentType,
        processingRequestId,
      });
      deps.pageInteractionsRuntimeWorkflow.scheduleDirectIndexContentInvocation(
        {
          deps,
          contentEntityId,
          contentType,
          force: true,
          processingRequestId,
        },
      );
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
  };
  return { requestIds, createdRequestIds, trigger, completeParentEnrichment };
}
