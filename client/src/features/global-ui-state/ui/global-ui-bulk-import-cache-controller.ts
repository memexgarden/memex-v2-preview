import { Cause, Effect } from "effect";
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
} from "../utils/bulk-import-progress-cache";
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
  /** The jobs of the owner that this tab showed. Another tab owns the others. */
  private readonly knownJobIds = new Set<string>();
  /** The jobs that were in the store. One that is missing there has finished. */
  private readonly storedJobIds = new Set<string>();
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
    const { globalUI } = this.deps.bgModules;
    const state = {
      version: SAVE_CONTENT_BULK_IMPORT_PROGRESS_CACHE_VERSION,
      userId,
    } as const;
    let store: Effect.Effect<void, unknown>;
    const storeJobs = (
      jobs: CachedSaveContentBulkImportProgressJob[],
      knownJobIds: string[],
    ) =>
      Effect.gen({ self: this }, function* () {
        const jobIds = jobs.map((job) => job.id);
        const newJobIds = jobIds.filter((id) => !this.storedJobIds.has(id));
        yield* tryAsync(() =>
          globalUI.setSaveContentBulkImportProgressCache({
            ...state,
            jobs,
            change: { knownJobIds, newJobIds },
          }),
        );
        for (const id of jobIds) this.storedJobIds.add(id);
      });
    if (change && "job" in change) {
      const { job } = change;
      store = storeJobs([job], [job.id]);
    } else if (change) {
      // A closed page or another account cannot update the live state of
      // this account. Patch only the saved requests that finished.
      const fetchedRequestIds = [...change.requestIds];
      store = tryAsync(() =>
        globalUI.setSaveContentBulkImportProgressCache({
          ...state,
          jobs: [],
          change: { fetchedRequestIds },
        }),
      );
    } else {
      const progress = this.state.saveContentBulkImportProgress;
      const jobs = getCachedSaveContentBulkImportProgressJobs(progress);
      for (const { id } of progress?.jobs ?? []) this.knownJobIds.add(id);
      const knownJobIds = [...this.knownJobIds];
      store = jobs.length
        ? storeJobs(jobs, knownJobIds)
        : tryAsync(() =>
            globalUI.clearSaveContentBulkImportProgressCache(
              userId,
              knownJobIds,
            ),
          );
    }
    const previous = this.writes.get(userId);
    const write = Effect.gen(function* () {
      if (previous) yield* Effect.promise(() => previous);
      yield* store;
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.sync(() => {
          this.deps.services.logger.error(
            "Failed to persist save-content bulk import progress",
            { error: Cause.squash(cause) },
          );
        }),
      ),
    );
    this.writes.set(userId, Effect.runPromise(write));
  }

  hydrateSaveContentBulkImportProgressFromCache = async (): Promise<void> => {
    const userId = this.state.user?.id;
    const signal = this.hydration.start();
    if (signal.aborted) return;
    if (this.owner !== undefined && this.owner !== (userId ?? null)) {
      this.deps.stopSaveContentBulkImportPolling();
      this.deps.setSharedState({ saveContentBulkImportProgress: null });
      this.knownJobIds.clear();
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
          for (const job of stored) this.storedJobIds.add(job.id);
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
            pageInteractions.getSaveContentBulkImportProgress(
              { processingRequestIds },
              { signal },
            ),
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
