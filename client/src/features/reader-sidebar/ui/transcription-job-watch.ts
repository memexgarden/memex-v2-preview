import { Effect, Queue } from "effect";
import { toastManager } from "@/features/core/ui/coss/toast";
import { isRealtimeEnabled } from "@/features/core/utils/api-url";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { PageInteractionsEvent } from "@/features/page-interactions/logic/types";
import type { RpcEvent } from "@/features/web-extension-rpc/types";
import { getTranscriptionProgressState } from "../utils/transcription-progress-state";
import type { ReaderSidebarLogicState } from "./reader-sidebar-types";

export interface TranscriptionWatchDeps {
  pageInteractions: Pick<
    BackgroundModuleRemoteInterfaces["pageInteractions"],
    | "events"
    | "subscribeToContentProcessingRealtime"
    | "unsubscribeFromContentProcessingRealtime"
    | "getContentProcessingJobStatus"
    | "getContentProcessingTranscriptionProgress"
  >;
  getState: () => Pick<ReaderSidebarLogicState, "contentKey">;
  setState: (patch: Partial<ReaderSidebarLogicState>) => void;
}

interface TranscriptionWatchParams {
  jobId: string;
  contentKey: string | null;
}

const toError = (error: unknown) =>
  error instanceof Error ? error : new Error(String(error));

/**
 * Ends once the job's enrichment (which includes transcription) has
 * finished. Meanwhile shows the reported progress and, as chunks arrive,
 * the transcript so far. Interrupting it closes the realtime subscription.
 */
export function watchTranscriptionJobEffect(
  deps: TranscriptionWatchDeps,
  params: TranscriptionWatchParams,
): Effect.Effect<void, Error> {
  const { pageInteractions, setState } = deps;
  return Effect.gen(function* () {
    const subscriptionId = generateUUID();
    setState({
      transcription: {
        stage: null,
        completedChunks: 0,
        totalChunks: null,
      },
    });
    // Reads run one at a time so an older read can't overwrite a newer
    // one; pings that arrive meanwhile trigger one more read.
    const pings = yield* Queue.sliding<void>(1);
    // An instance without Realtime sends no pings after the first one.
    const nextPing = isRealtimeEnabled()
      ? Queue.take(pings)
      : Effect.raceFirst(Queue.take(pings), Effect.sleep("2 seconds"));

    const subscribe = Effect.tryPromise({
      try: (signal) =>
        pageInteractions.subscribeToContentProcessingRealtime(
          { subscriptionId, jobId: params.jobId },
          { signal },
        ),
      catch: toError,
    }).pipe(
      Effect.andThen(Queue.offer(pings, undefined)),
      Effect.andThen(Effect.never),
    );

    yield* Effect.acquireUseRelease(
      Effect.sync(() =>
        listenToJobUpdates(pageInteractions, subscriptionId, () => {
          Queue.offerUnsafe(pings, undefined);
        }),
      ),
      () =>
        Effect.raceFirst(
          readJobUntilFinishedEffect(deps, params, nextPing),
          subscribe,
        ),
      (unsubscribeEvents) =>
        Effect.suspend(() => {
          unsubscribeEvents();
          return Effect.ignore(
            Effect.tryPromise(() =>
              pageInteractions.unsubscribeFromContentProcessingRealtime({
                subscriptionId,
              }),
            ),
          );
        }),
    );
  });
}

function readJobUntilFinishedEffect(
  { pageInteractions, getState, setState }: TranscriptionWatchDeps,
  { jobId, contentKey }: TranscriptionWatchParams,
  nextPing: Effect.Effect<void>,
): Effect.Effect<void, Error> {
  return Effect.gen(function* () {
    while (true) {
      yield* nextPing;
      if (getState().contentKey !== contentKey) {
        continue;
      }
      const [status, progress] = yield* Effect.all(
        [
          Effect.tryPromise({
            try: (signal) =>
              pageInteractions.getContentProcessingJobStatus(
                { jobId },
                { signal },
              ),
            catch: toError,
          }),
          Effect.tryPromise({
            try: () =>
              pageInteractions.getContentProcessingTranscriptionProgress({
                jobId,
              }),
            catch: toError,
          }),
        ],
        { concurrency: "unbounded" },
      );
      if (getState().contentKey !== contentKey) {
        continue;
      }
      if (progress) {
        setState(getTranscriptionProgressState(progress));
      }
      if (!status) {
        return yield* Effect.fail(
          new Error("The transcription job was not found"),
        );
      }
      if (
        status.enrichmentStatus === "completed" ||
        status.enrichmentStatus === "skipped"
      ) {
        return;
      }
      if (
        status.enrichmentStatus === "failed" ||
        status.overallStatus === "failed"
      ) {
        return yield* Effect.fail(
          new Error(status.error ?? "Transcribing this video failed"),
        );
      }
    }
  });
}

function listenToJobUpdates(
  pageInteractions: Pick<TranscriptionWatchDeps["pageInteractions"], "events">,
  subscriptionId: string,
  onUpdate: () => void,
): () => void {
  return pageInteractions.events.listen(
    (rawEvent: PageInteractionsEvent | RpcEvent) => {
      const event = (
        rawEvent.type === "RPC_EVENT" ? rawEvent.args[0] : rawEvent
      ) as PageInteractionsEvent;
      if (
        !("subscriptionId" in event) ||
        event.subscriptionId !== subscriptionId
      ) {
        return;
      }
      if (event.type === "contentProcessingRealtimeError") {
        toastManager.add({
          id: subscriptionId,
          type: "error",
          title: "Could not receive transcription updates",
        });
      } else if (
        event.type === "contentProcessingRealtimeReady" ||
        event.type === "contentProcessingRealtimeChanged" ||
        event.type === "contentProcessingTranscriptionProgressChanged"
      ) {
        onUpdate();
      }
    },
  );
}
