import { Effect } from "effect";
import {
  getCachedSaveContentBulkImportProgressJobs,
  isSaveContentBulkImportItemCloudBacked,
  isSaveContentBulkImportItemTerminal,
  isSaveContentBulkImportJobTerminal,
  normalizeCachedSaveContentBulkImportProgressState,
  normalizeImportProgressErrorMessage,
  SAVE_CONTENT_BULK_IMPORT_PROGRESS_CACHE_VERSION,
} from "./bulk-import-progress-cache";
import type { TaskName } from "@app/common/features/core/logic/logic";
import type { ExtGlobalUIState } from "../types";
import type { SaveContentBulkImportProgressItem } from "@app/common/features/page-interactions/cloud-functions/types";
import type { SaveContentBulkImportProgressJob } from "./global-ui-logic-types";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUIBulkImportCacheControllerDeps = Pick<
  GlobalUIPartDeps,
  | "applySaveContentBulkImportProgressItems"
  | "bgModules"
  | "ensureSaveContentBulkImportPolling"
  | "executeTask"
  | "getSignal"
  | "getState"
  | "reportContentProcessingError"
  | "services"
  | "setSaveContentBulkImportPollState"
  | "setSharedState"
  | "stopSaveContentBulkImportPolling"
>;

/**
 * Keeps the bulk import progress in the background cache for
 * BaseGlobalUILogic, so that a new page restores it, and lets the user
 * expand or hide the progress. The Logic owns the state; this part changes
 * it through its host.
 */
export class GlobalUIBulkImportCacheController {
  constructor(private readonly deps: GlobalUIBulkImportCacheControllerDeps) {}

  private get state() {
    return this.deps.getState();
  }

  private get signal() {
    return this.deps.getSignal();
  }

  private async writeSaveContentBulkImportProgressCache(): Promise<void> {
    const jobs = getCachedSaveContentBulkImportProgressJobs(
      this.state.saveContentBulkImportProgress,
    );
    if (jobs.length === 0) {
      await this.deps.bgModules.globalUI.clearSaveContentBulkImportProgressCache();
    } else {
      await this.deps.bgModules.globalUI.setSaveContentBulkImportProgressCache({
        version: SAVE_CONTENT_BULK_IMPORT_PROGRESS_CACHE_VERSION,
        jobs,
      });
    }
  }

  persistSaveContentBulkImportProgressCache(): void {
    void this.writeSaveContentBulkImportProgressCache().catch((error) => {
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the progress cache write runs to the end after cleanup, so its failure is still logged.
      this.deps.services.logger.error(
        "Failed to persist save-content bulk import progress",
        { error },
      );
    });
  }

  hydrateSaveContentBulkImportProgressFromCache = async (): Promise<void> => {
    const signal = this.signal;
    await this.deps.executeTask(
      "restoreSaveContentBulkImportProgress" as TaskName<ExtGlobalUIState>,
      () =>
        Effect.tryPromise({
          try: async () => {
            let recoveredFailure: { error: unknown } | undefined;
            try {
              const cachedState =
                normalizeCachedSaveContentBulkImportProgressState(
                  await this.deps.bgModules.globalUI.getSaveContentBulkImportProgressCache(),
                );
              if (signal.aborted) return;
              if (!cachedState) {
                await this.deps.bgModules.globalUI.clearSaveContentBulkImportProgressCache();
                return;
              }

              const existingJobs =
                this.state.saveContentBulkImportProgress?.jobs ?? [];
              const existingJobIds = new Set(existingJobs.map((job) => job.id));
              const restoredJobs: SaveContentBulkImportProgressJob[] =
                cachedState.jobs
                  .filter((job) => !existingJobIds.has(job.id))
                  .map((job) => ({
                    id: job.id,
                    trigger: job.trigger,
                    items: job.items,
                    tagIds: job.tagIds,
                    isExpanded: job.isExpanded,
                    pollState: "running",
                    createdAt: job.createdAt,
                  }));

              if (restoredJobs.length > 0) {
                this.deps.setSharedState({
                  saveContentBulkImportProgress: {
                    jobs: [...existingJobs, ...restoredJobs],
                  },
                });
              }

              const cachedItemsById = new Map(
                cachedState.jobs.flatMap((job) =>
                  job.items
                    .filter(
                      (item) =>
                        !isSaveContentBulkImportItemTerminal(item) &&
                        isSaveContentBulkImportItemCloudBacked(item),
                    )
                    .map((item) => [item.processingRequestId, item]),
                ),
              );
              const processingRequestIds = [...cachedItemsById.keys()];
              if (processingRequestIds.length === 0) {
                if (signal.aborted) return;
                await this.deps.bgModules.globalUI.clearSaveContentBulkImportProgressCache();
                return;
              }

              this.deps.setSaveContentBulkImportPollState({
                requestIds: processingRequestIds,
                pollState: "running",
              });

              if (signal.aborted) return;
              try {
                const progress =
                  await this.deps.bgModules.pageInteractions.getSaveContentBulkImportProgress(
                    { processingRequestIds },
                  );
                if (signal.aborted) return;
                const returnedIds = new Set(
                  progress.items.map((item) => item.processingRequestId),
                );
                const missingItems: SaveContentBulkImportProgressItem[] =
                  processingRequestIds.flatMap((processingRequestId) => {
                    if (returnedIds.has(processingRequestId)) {
                      return [];
                    }

                    return [
                      {
                        processingRequestId,
                        url:
                          cachedItemsById.get(processingRequestId)?.url ?? "",
                        status: "failed",
                        error: "Import status could not be found.",
                      },
                    ];
                  });

                await this.deps.applySaveContentBulkImportProgressItems(
                  [...progress.items, ...missingItems],
                  signal,
                );
              } catch (error) {
                if (signal.aborted) return;
                this.deps.reportContentProcessingError(
                  error,
                  "restore-bulk-import-progress",
                );
                recoveredFailure = { error };
                this.deps.setSaveContentBulkImportPollState({
                  requestIds: processingRequestIds,
                  pollState: "error",
                  errorMessage: normalizeImportProgressErrorMessage(error),
                });
                this.deps.services.logger.error(
                  "Failed to hydrate save-content bulk import progress",
                  { error },
                );
              }

              if (!signal.aborted) {
                this.deps.ensureSaveContentBulkImportPolling();
              }
            } catch (error) {
              if (signal.aborted) return;
              this.deps.reportContentProcessingError(
                error,
                "restore-bulk-import-progress",
              );
              this.deps.services.logger.error(
                "Failed to hydrate save-content bulk import progress",
                { error },
              );
              throw error;
            }
            if (recoveredFailure) throw recoveredFailure.error;
          },
          catch: (error) => error,
        }),
    );
  };

  toggleSaveContentBulkImportFailures = (jobId?: string): void => {
    const progress = this.state.saveContentBulkImportProgress;
    if (!progress) {
      return;
    }

    const targetJobId = jobId ?? progress.jobs[0]?.id;
    if (!targetJobId) {
      return;
    }

    this.deps.setSharedState({
      saveContentBulkImportProgress: {
        jobs: progress.jobs.map((job) =>
          job.id === targetJobId
            ? { ...job, isExpanded: !job.isExpanded }
            : job,
        ),
      },
    });
    this.persistSaveContentBulkImportProgressCache();
  };

  hideSaveContentBulkImportProgress = (): void => {
    const progress = this.state.saveContentBulkImportProgress;
    const nextJobs =
      progress?.jobs.filter(
        (job) => !isSaveContentBulkImportJobTerminal(job),
      ) ?? [];

    if (nextJobs.length === 0) {
      this.deps.stopSaveContentBulkImportPolling();
    }

    this.deps.setSharedState({
      saveContentBulkImportProgress:
        nextJobs.length > 0
          ? {
              jobs: nextJobs,
            }
          : null,
    });
    this.persistSaveContentBulkImportProgressCache();
  };
}
