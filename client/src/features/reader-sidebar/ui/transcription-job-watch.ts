import { toastManager } from "@/features/core/ui/coss/toast";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { PageInteractionsEvent } from "@/features/page-interactions/logic/types";
import type { RpcEvent } from "@/features/web-extension-rpc/types";
import { getTranscriptionProgressState } from "../utils/transcription-progress-state";
import type { ReaderSidebarLogicState } from "./reader-sidebar-types";

export class TranscriptionWatchCancelledError extends Error {}

/** The cancel function of the running job watch. The Logic owns the one handle. */
export type TranscriptionWatchHandle = { cancel: (() => void) | null };

export interface TranscriptionWatchDeps {
  pageInteractions: Pick<
    BackgroundModuleRemoteInterfaces["pageInteractions"],
    | "events"
    | "subscribeToContentProcessingRealtime"
    | "unsubscribeFromContentProcessingRealtime"
    | "getContentProcessingJobStatus"
    | "getContentProcessingTranscriptionProgress"
  >;
  handle: TranscriptionWatchHandle;
  getState: () => Pick<ReaderSidebarLogicState, "contentKey">;
  setState: (patch: Partial<ReaderSidebarLogicState>) => void;
}

export function stopTranscriptionWatch(handle: TranscriptionWatchHandle) {
  handle.cancel?.();
  handle.cancel = null;
}

/**
 * Resolves once the job's enrichment (which includes transcription) has
 * finished. Meanwhile shows the reported progress and, as chunks arrive,
 * the transcript so far.
 */
export function watchTranscriptionJob(
  { pageInteractions, handle, getState, setState }: TranscriptionWatchDeps,
  params: {
    jobId: string;
    contentKey: string | null;
  },
): Promise<void> {
  const subscriptionId = generateUUID();
  stopTranscriptionWatch(handle);
  setState({
    transcription: {
      stage: null,
      completedChunks: 0,
      totalChunks: null,
    },
  });

  return new Promise<void>((resolve, reject) => {
    let isSettled = false;
    let isRefreshing = false;
    let isRefreshQueued = false;

    const settle = (error?: Error) => {
      if (isSettled) {
        return;
      }
      isSettled = true;
      unsubscribeEvents();
      void pageInteractions
        .unsubscribeFromContentProcessingRealtime({
          subscriptionId,
        })
        .catch(() => undefined);
      if (handle.cancel === cancel) {
        handle.cancel = null;
      }
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    };
    const cancel = () => settle(new TranscriptionWatchCancelledError());

    // Refreshes run one at a time so an older read can't overwrite a
    // newer one; pings that arrive meanwhile trigger one more read.
    const refresh = async () => {
      if (isSettled || getState().contentKey !== params.contentKey) {
        return;
      }
      if (isRefreshing) {
        isRefreshQueued = true;
        return;
      }
      isRefreshing = true;
      try {
        do {
          isRefreshQueued = false;
          const [status, progress] = await Promise.all([
            pageInteractions.getContentProcessingJobStatus({
              jobId: params.jobId,
            }),
            pageInteractions.getContentProcessingTranscriptionProgress({
              jobId: params.jobId,
            }),
          ]);
          if (isSettled || getState().contentKey !== params.contentKey) {
            return;
          }
          if (progress) {
            setState(getTranscriptionProgressState(progress));
          }
          if (!status) {
            settle(new Error("The transcription job was not found"));
            return;
          }
          if (
            status.enrichmentStatus === "completed" ||
            status.enrichmentStatus === "skipped"
          ) {
            settle();
            return;
          }
          if (
            status.enrichmentStatus === "failed" ||
            status.overallStatus === "failed"
          ) {
            settle(new Error(status.error ?? "Transcribing this video failed"));
            return;
          }
        } while (isRefreshQueued);
      } catch (error) {
        settle(error instanceof Error ? error : new Error(String(error)));
      } finally {
        isRefreshing = false;
      }
    };

    const unsubscribeEvents = pageInteractions.events.listen(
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
          void refresh();
        }
      },
    );
    handle.cancel = cancel;

    pageInteractions
      .subscribeToContentProcessingRealtime({
        subscriptionId,
        jobId: params.jobId,
      })
      .then(() => refresh())
      .catch((error: unknown) =>
        settle(error instanceof Error ? error : new Error(String(error))),
      );
  });
}
