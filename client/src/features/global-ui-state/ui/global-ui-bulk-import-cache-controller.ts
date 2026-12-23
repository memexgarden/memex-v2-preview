import { Effect } from "effect";
import {
  getCachedSaveContentBulkImportProgressJobs,
  isSaveContentBulkImportItemCloudBacked,
  isSaveContentBulkImportItemTerminal,
  isSaveContentBulkImportJobTerminal,
  normalizeCachedSaveContentBulkImportProgressState,
  normalizeImportProgressErrorMessage,
  type CachedSaveContentBulkImportProgressJob,
  type StoredBulkImportProgressChange,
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
  | "ensureSaveContentBulkImportPolling"
  | "getDashboardUrlImportController"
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
  /** The account whose stored jobs are in the live state. */
  private restored: string | null | undefined;
  private readonly writes = new Map<string | undefined, Promise<void>>();

  private readStoredJobs(
    userId: string | undefined,
  ): Effect.Effect<CachedSaveContentBulkImportProgressJob[], unknown> {
    return tryAsync(() =>
      this.deps.bgModules.globalUI.getSaveContentBulkImportProgressCache(
        userId,
      ),
    ).pipe(
      Effect.map((raw) => {
        const cached = normalizeCachedSaveContentBulkImportProgressState(raw);
        return !cached || (cached.userId && cached.userId !== userId)
          ? []
          : cached.jobs;
      }),
    );
  }

  /** Stores the live jobs. A `change` updates only the stored jobs of its account. */
  persistSaveContentBulkImportProgressCache(
    change?: StoredBulkImportProgressChange,
  ): void {
    const userId = change ? change.userId : this.state.user?.id;
    if (!change && this.owner !== undefined && this.owner !== (userId ?? null))
      return;
    const progress = this.state.saveContentBulkImportProgress;
    const snapshot = getCachedSaveContentBulkImportProgressJobs(progress);
    const liveIds = new Set(progress?.jobs.map((job) => job.id));
    const { globalUI } = this.deps.bgModules;
    const isRestored = this.restored === (userId ?? null);
    const previous = this.writes.get(userId);
    const write = Effect.gen({ self: this }, function* () {
      if (previous) yield* Effect.promise(() => previous);
      let jobs = snapshot;
      if (change && "job" in change) {
        const { job } = change;
        const stored = yield* this.readStoredJobs(userId);
        jobs = [...stored.filter(({ id }) => id !== job.id), job];
      } else if (change) {
        // A closed page or another account cannot update the live state of
        // this account. Patch only the saved requests that finished.
        const stored = yield* this.readStoredJobs(userId);
        if (!stored.length) return;
        jobs = stored
          .map((job) => ({
            ...job,
            items: job.items.map((item) =>
              change.requestIds.has(item.processingRequestId)
                ? { ...item, entityFetched: true }
                : item,
            ),
          }))
          .filter(
            (job) => !job.items.every(isSaveContentBulkImportItemTerminal),
          );
      } else if (!isRestored) {
        // Another tab can finish a stored job at any time, so read each time.
        const stored = yield* this.readStoredJobs(userId);
        jobs = [...snapshot, ...stored.filter((job) => !liveIds.has(job.id))];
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
      this.deps.services.logger.error(
        "Failed to persist save-content bulk import progress",
        { error },
      );
    });
    this.writes.set(userId, pending);
  }

  hydrateSaveContentBulkImportProgressFromCache = async (): Promise<void> => {
    const userId = this.state.user?.id;
    const signal = this.hydration.start();
    if (signal.aborted) return;
    if (this.owner !== undefined && this.owner !== (userId ?? null)) {
      this.deps.stopSaveContentBulkImportPolling();
      this.deps.setSharedState({ saveContentBulkImportProgress: null });
      this.restored = undefined;
      if (this.owner)
        this.deps.getDashboardUrlImportController().hideItemsOf(this.owner);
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
          let pending: Promise<void> | undefined;
          let stored: CachedSaveContentBulkImportProgressJob[];
          // A write during the read makes the read old, so read again.
          do {
            const write = this.writes.get(userId);
            pending = write;
            if (write) yield* Effect.promise(() => write);
            if (!active()) return;
            stored = yield* this.readStoredJobs(userId);
            if (!active()) return;
          } while (pending !== this.writes.get(userId));
          this.restored = userId ?? null;
          const jobs = this.state.saveContentBulkImportProgress?.jobs ?? [];
          if (userId)
            this.deps
              .getDashboardUrlImportController()
              .showItemsOf(
                userId,
                new Set(
                  [...jobs, ...stored].flatMap((job) =>
                    job.items.map((item) => item.processingRequestId),
                  ),
                ),
              );
          if (!stored.length) {
            if (!userId)
              yield* tryAsync(() =>
                globalUI.clearSaveContentBulkImportProgressCache(userId),
              );
            return;
          }
          const existing = new Set(jobs.map((job) => job.id));
          const restored: SaveContentBulkImportProgressJob[] = stored
            .filter((job) => !existing.has(job.id))
            .map((job) => ({ ...job, pollState: "running" }));
          if (restored.length) {
            this.deps.setSharedState({
              saveContentBulkImportProgress: { jobs: [...jobs, ...restored] },
            });
          }
          const items = new Map(
            stored.flatMap((job) =>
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
          if (!active()) return;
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
