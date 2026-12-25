import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import { getContentMediaForTranscriptionProcessing } from "./media-transcription-processing-queue";
import { MediaTranscriptionQueueError } from "./media-transcription-queue-error";
import type {
  FunctionHandlerDeps,
  SavedContentEntity,
} from "./save-content-entity-shared";
import { scheduleAutoTagContentInvocation } from "./schedule-auto-tag-content-invocation";
import { triggerMediaTranscriptionWorker } from "./trigger-media-transcription-worker";
import { withProcessingFailureRecord } from "./with-processing-failure-record";

type TranscriptionWait = { timeoutMs: number; pollIntervalMs: number };

export type QueuedMediaTranscription = {
  requestIds: string[];
  createdRequestIds: string[];
  /** Starts the worker once. Later calls get the same result. */
  trigger: () => Effect.Effect<void, unknown>;
  /** Waits for the transcriptions and completes the enrichment of the save. */
  completeParentEnrichment: (
    wait?: TranscriptionWait,
  ) => Effect.Effect<void, unknown>;
};

/**
 * Starts the requests that were queued before another one failed, because
 * nothing else does. The save still fails with the first error, and a retry
 * uses the same requests.
 */
function startQueuedRequests(params: {
  deps: FunctionHandlerDeps;
  contentEntityId: string;
  error: unknown;
}): Effect.Effect<never, unknown> {
  const { deps, contentEntityId, error } = params;
  if (!(error instanceof MediaTranscriptionQueueError)) {
    return Effect.fail(error);
  }
  return attempt(() =>
    triggerMediaTranscriptionWorker({
      deps,
      contentEntityId,
      requestIds: error.requestIds,
    }),
  ).pipe(
    // The trigger reports its own failure.
    Effect.ignore,
    Effect.andThen(Effect.fail(error.cause)),
  );
}

/** Creates the transcription requests for the media of the saved content. */
export function queueSaveContentMediaTranscription(params: {
  entity: SavedContentEntity;
  contentType: string;
  contentEntityId: string;
  processingRequestId?: string;
  reason: "insert" | "update";
  skipBilling: boolean | undefined;
  authUserId: string;
  deps: FunctionHandlerDeps;
}): Effect.Effect<QueuedMediaTranscription, unknown> {
  const { contentType, contentEntityId, processingRequestId, deps } = params;
  const workflow = deps.pageInteractionsRuntimeWorkflow;
  const { contentProcessing } = workflow;
  return Effect.gen(function* () {
    const media = getContentMediaForTranscriptionProcessing({
      contentType,
      entity: params.entity,
    });
    const requests =
      media.length > 0
        ? yield* workflow.mediaTranscriptionQueue
            .ensureMediaTranscriptionProcessingRequests({
              userId: deps.userId,
              parentRequestId: processingRequestId,
              contentEntityId,
              contentType,
              media,
              reason: params.reason,
              skipBilling: params.skipBilling,
            })
            .pipe(
              Effect.catch((error) =>
                startQueuedRequests({ deps, contentEntityId, error }),
              ),
            )
        : null;
    const requestIds = requests?.requestIds ?? [];
    const createdRequestIds = requests?.createdRequestIds ?? [];

    const triggerOnce = yield* Effect.cached(
      attempt(() =>
        triggerMediaTranscriptionWorker({ deps, contentEntityId, requestIds }),
      ),
    );
    const complete = (wait?: TranscriptionWait) =>
      Effect.gen(function* () {
        yield* triggerOnce;
        yield* Effect.forEach(
          requestIds,
          (requestId) =>
            // The first failure ends the other waits.
            attempt((signal) =>
              contentProcessing.waitForContentProcessingStage({
                ...wait,
                deps,
                requestId,
                stage: "enrichment",
                signal,
              }),
            ),
          { concurrency: "unbounded", discard: true },
        );
        yield* attempt(() =>
          contentProcessing.markContentProcessingStageCompleted({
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
          }),
        );
        scheduleAutoTagContentInvocation({
          deps,
          userId: params.authUserId,
          contentEntityId,
          contentType,
          processingRequestId,
        });
        workflow.scheduleDirectIndexContentInvocation({
          deps,
          contentEntityId,
          contentType,
          force: true,
          processingRequestId,
        });
      });
    return {
      requestIds,
      createdRequestIds,
      trigger: () => (requestIds.length > 0 ? triggerOnce : Effect.void),
      completeParentEnrichment: (wait) =>
        withProcessingFailureRecord({
          deps,
          processingRequestId,
          work: complete(wait),
        }),
    };
  });
}
