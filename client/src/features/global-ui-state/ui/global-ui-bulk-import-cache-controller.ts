import { Effect } from "effect";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import {
  getCachedSaveContentBulkImportProgressJobs,
  isSaveContentBulkImportItemCloudBacked,
  isSaveContentBulkImportItemTerminal,
  isSaveContentBulkImportJobTerminal,
  normalizeCachedSaveContentBulkImportProgressState,
  normalizeImportProgressErrorMessage,
  SAVE_CONTENT_BULK_IMPORT_PROGRESS_CACHE_VERSION,
} from "./bulk-import-progress-cache";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { tryAsync } from "./content-script-save-helpers";
import type { SaveContentBulkImportProgressJob } from "../types";
import type { SaveContentBulkImportProgressItem } from "@app/common/features/page-interactions/handlers/types";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUIBulkImportCacheControllerDeps = Pick<
  GlobalUIPartDeps,
  | "applySaveContentBulkImportProgressItems"
  | "bgModules"
  | "emitSharedEvent"
  | "ensureSaveContentBulkImportPolling"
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

  private readonly hydration = new LatestRequest(() => this.signal);
  private owner: string | null | undefined;
  private readonly writes = new Map<string | undefined, Promise<void>>();

  persistSaveContentBulkImportProgressCache(completion?: {
    userId: string | undefined;
    requestIds: Set<string>;
  }): void {
    const userId = completion ? completion.userId : this.state.user?.id;
    if (
      !completion &&
      this.owner !== undefined &&
      this.owner !== (userId ?? null)
    )
      return;
    const snapshot = getCachedSaveContentBulkImportProgressJobs(
      this.state.saveContentBulkImportProgress,
    );
    const { globalUI } = this.deps.bgModules;
    const previous = this.writes.get(userId);
    const write = Effect.gen(function* () {
      if (previous) yield* Effect.promise(() => previous);
      let jobs = snapshot;
      if (completion) {
        // A closed view cannot update live state. Patch only the saved requests it finished.
        const raw = yield* tryAsync(() =>
          globalUI.getSaveContentBulkImportProgressCache(userId),
        );
        const cached = normalizeCachedSaveContentBulkImportProgressState(raw);
        if (!cached || (cached.userId && cached.userId !== userId)) return;
        jobs = cached.jobs
          .map((job) => ({
            ...job,
            items: job.items.map((item) =>
              completion.requestIds.has(item.processingRequestId)
                ? { ...item, entityFetched: true }
                : item,
            ),
          }))
          .filter(
            (job) => !job.items.every(isSaveContentBulkImportItemTerminal),
          );
      }
      yield* tryAsync(() =>
        jobs.length
          ? globalUI.setSaveContentBulkImportProgressCache({
              version: SAVE_CONTENT_BULK_IMPORT_PROGRESS_CACHE_VERSION,
              userId,
              jobs,
            })
          : globalUI.clearSaveContentBulkImportProgressCache(userId),
      );
    });
    const pending = Effect.runPromise(write).catch((error) => {
      this.deps.reportContentProcessingError(
        error,
        "persist-bulk-import-progress",
      );
      this.deps.services.logger.error(
        "Failed to persist save-content bulk import progress",
        { error },
      );
      if (userId === this.state.user?.id)
        this.deps.emitSharedEvent({
          type: "showError",
          errorCategory: "red",
          message: "Import progress could not be saved.",
        });
    });
    this.writes.set(userId, pending);
  }

  hydrateSaveContentBulkImportProgressFromCache = async (
    view?: AbortSignal,
  ): Promise<void> => {
    const userId = this.state.user?.id;
    if (view?.aborted) return;
    const request = this.hydration.start();
    const signal = view ? combineSignals(request, view) : request;
    if (signal.aborted) return;
    if (this.owner !== undefined && this.owner !== (userId ?? null)) {
      this.deps.stopSaveContentBulkImportPolling();
      this.deps.setSharedState({ saveContentBulkImportProgress: null });
    }
    this.owner = userId ?? null;
    this.deps.setSharedState({
      restoreSaveContentBulkImportProgressState: "running",
      restoreSaveContentBulkImportProgressError: null,
    });
    const active = () => !signal.aborted && this.state.user?.id === userId;
    let processingRequestIds: string[] = [];
    const result = await runTask({
      name: "restoreSaveContentBulkImportProgress",
      deps: this.deps,
      signal,
      task: () =>
        Effect.gen({ self: this }, function* () {
          const { globalUI, pageInteractions } = this.deps.bgModules;
          const pending = this.writes.get(userId);
          if (pending) yield* Effect.promise(() => pending);
          if (!active()) return;
          const raw = yield* tryAsync(() =>
            globalUI.getSaveContentBulkImportProgressCache(userId),
          );
          if (!active() || pending !== this.writes.get(userId)) return;
          const cached = normalizeCachedSaveContentBulkImportProgressState(raw);
          if (!cached) {
            if (!userId)
              yield* tryAsync(() =>
                globalUI.clearSaveContentBulkImportProgressCache(userId),
              );
            return;
          }
          if (cached.userId && cached.userId !== userId) return;
          const jobs = this.state.saveContentBulkImportProgress?.jobs ?? [];
          const existing = new Set(jobs.map((job) => job.id));
          const restored: SaveContentBulkImportProgressJob[] = cached.jobs
            .filter((job) => !existing.has(job.id))
            .map((job) => ({ ...job, pollState: "running" }));
          if (restored.length) {
            this.deps.setSharedState({
              saveContentBulkImportProgress: { jobs: [...jobs, ...restored] },
            });
          }
          const items = new Map(
            cached.jobs.flatMap((job) =>
              job.items
                .filter(
                  (item) =>
                    !isSaveContentBulkImportItemTerminal(item) &&
                    isSaveContentBulkImportItemCloudBacked(item),
                )
                .map((item) => [item.processingRequestId, item] as const),
            ),
          );
          processingRequestIds = [...items.keys()];
          if (!processingRequestIds.length) {
            this.persistSaveContentBulkImportProgressCache();
            return;
          }
          this.deps.setSaveContentBulkImportPollState({
            requestIds: processingRequestIds,
            pollState: "running",
          });
          const progress = yield* tryAsync(() =>
            pageInteractions.getSaveContentBulkImportProgress({
              processingRequestIds,
            }),
          );
          if (!active() || pending !== this.writes.get(userId)) return;
          const returned = new Set(
            progress.items.map((item) => item.processingRequestId),
          );
          const missing: SaveContentBulkImportProgressItem[] = [];
          for (const [processingRequestId, item] of items) {
            if (!returned.has(processingRequestId))
              missing.push({
                processingRequestId,
                url: item.url,
                status: "failed",
                error: "Import status could not be found.",
              });
          }
          yield* this.deps.applySaveContentBulkImportProgressItems(
            [...progress.items, ...missing],
            signal,
          );
        }),
    });
    if (!active() || result.kind === "interrupted") return;
    const failed = result.kind !== "success";
    this.deps.setSharedState({
      restoreSaveContentBulkImportProgressState: failed ? "error" : "success",
      restoreSaveContentBulkImportProgressError: failed ? result.message : null,
    });
    if (failed) {
      const { error } = result;
      this.deps.reportContentProcessingError(
        error,
        "restore-bulk-import-progress",
      );
      this.deps.services.logger.error(
        "Failed to hydrate save-content bulk import progress",
        { error },
      );
      this.deps.setSaveContentBulkImportPollState({
        requestIds: processingRequestIds,
        pollState: "error",
        errorMessage: normalizeImportProgressErrorMessage(error),
      });
    }
    if (processingRequestIds.length)
      this.deps.ensureSaveContentBulkImportPolling();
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
