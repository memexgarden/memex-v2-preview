import { Cause, Deferred, Effect, Exit } from "effect";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { tryAsync } from "./content-script-save-helpers";
import {
  isSaveContentBulkImportItemCloudBacked,
  isSaveContentBulkImportItemTerminal,
  normalizeImportProgressErrorMessage,
  SAVE_CONTENT_BULK_IMPORT_OPTIMISTIC_REQUEST_ID_PREFIX,
} from "../utils/bulk-import-progress-cache";
import { runTask } from "@app/common/features/core/logic/logic-task";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type {
  SaveContentBulkImportProgressJob,
  SaveContentBulkImportProgressListItem,
  SaveContentBulkImportProgressTrigger,
} from "../types";
import type { SaveContentBulkImportProgressItem } from "@app/common/features/page-interactions/handlers/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { normalizeUrl } from "@app/common/features/core/utils/url-utils/normalize";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUIBulkImportProgressControllerDeps = Pick<
  GlobalUIPartDeps,
  | "addContentEntitiesToCache"
  | "bgModules"
  | "getDashboardUrlImportController"
  | "getSignal"
  | "getState"
  | "persistSaveContentBulkImportProgressCache"
  | "reportContentProcessingError"
  | "services"
  | "setSharedState"
>;

const SAVE_CONTENT_BULK_IMPORT_POLL_INTERVAL_MS = 10_000;
const SAVE_CONTENT_BULK_IMPORT_POLL_WINDOW_SIZE = 25;

/**
 * Tracks the progress of bulk URL imports for BaseGlobalUILogic: it starts
 * the progress jobs, polls the background for the item status and applies
 * the results to the cache. The Logic owns the state; this part changes it
 * through its host.
 */
export class GlobalUIBulkImportProgressController {
  constructor(
    private readonly deps: GlobalUIBulkImportProgressControllerDeps,
  ) {}

  private get state() {
    return this.deps.getState();
  }

  private get signal() {
    return this.deps.getSignal();
  }

  private readonly poll = new LatestRequest(() => this.signal);
  private pollOwner?: string;
  private pollingSignal?: AbortSignal;
  private saveContentBulkImportPollTimer: number | null = null;
  private saveContentBulkImportJobCounter = 0;
  /** In-flight or completed inbox clears awaiting live state to mark `entityFetched`. */
  private readonly bulkImportInboxClears = new Map<
    string,
    Deferred.Deferred<void, unknown>
  >();

  /** Stops the bulk import polling on cleanup. */
  cleanUp(): void {
    this.stopSaveContentBulkImportPolling();
  }

  stopSaveContentBulkImportPolling(): void {
    this.poll.cancel();
    if (this.state.saveContentBulkImportPollState === "running") {
      this.deps.setSharedState({
        saveContentBulkImportPollState: "pristine",
        saveContentBulkImportPollError: null,
      });
    }
    if (this.saveContentBulkImportPollTimer != null) {
      window.clearInterval(this.saveContentBulkImportPollTimer);
      this.saveContentBulkImportPollTimer = null;
    }
  }

  ensureSaveContentBulkImportPolling(): void {
    if (this.getSaveContentBulkImportPollRequestIds().length === 0) {
      return;
    }

    this.pollOwner = this.state.user?.id;
    void this.pollSaveContentBulkImportProgress();
    if (this.saveContentBulkImportPollTimer == null) {
      this.saveContentBulkImportPollTimer = window.setInterval(() => {
        void this.pollSaveContentBulkImportProgress();
      }, SAVE_CONTENT_BULK_IMPORT_POLL_INTERVAL_MS);
    }
  }

  createSaveContentBulkImportJobId(
    trigger: SaveContentBulkImportProgressTrigger,
  ): string {
    this.saveContentBulkImportJobCounter += 1;
    return `${trigger}:${Date.now()}:${this.saveContentBulkImportJobCounter}`;
  }

  private getSaveContentBulkImportPollRequestIds(): string[] {
    const requestIds =
      this.state.saveContentBulkImportProgress?.jobs.flatMap((job) =>
        job.items
          .filter((item) => !isSaveContentBulkImportItemTerminal(item))
          .filter((item) => isSaveContentBulkImportItemCloudBacked(item))
          .map((item) => item.processingRequestId),
      ) ?? [];

    return [...new Set(requestIds)].slice(
      0,
      SAVE_CONTENT_BULK_IMPORT_POLL_WINDOW_SIZE,
    );
  }

  private updateSaveContentBulkImportProgressJob(
    job: SaveContentBulkImportProgressJob,
  ): void {
    const progress = this.state.saveContentBulkImportProgress;
    const jobs = progress?.jobs ?? [];
    const existingJob = jobs.find((item) => item.id === job.id);
    const nextJob: SaveContentBulkImportProgressJob = {
      ...job,
      isExpanded: existingJob?.isExpanded ?? job.isExpanded,
      createdAt: existingJob?.createdAt ?? job.createdAt,
    };
    const nextJobs = existingJob
      ? jobs.map((item) => (item.id === job.id ? nextJob : item))
      : [...jobs, nextJob];

    this.deps.setSharedState({
      saveContentBulkImportProgress: {
        jobs: nextJobs,
      },
    });
    this.deps.persistSaveContentBulkImportProgressCache();
  }

  setSaveContentBulkImportPollState(params: {
    requestIds: string[];
    pollState: TaskState;
    errorMessage?: string;
  }): void {
    const progress = this.state.saveContentBulkImportProgress;
    if (!progress) {
      return;
    }

    const requestIds = new Set(params.requestIds);
    this.deps.setSharedState({
      saveContentBulkImportProgress: {
        jobs: progress.jobs.map((job) => {
          const hasRequestedItem = job.items.some((item) =>
            requestIds.has(item.processingRequestId),
          );
          if (!hasRequestedItem) {
            return job;
          }

          return {
            ...job,
            pollState: params.pollState,
            errorMessage: params.errorMessage,
          };
        }),
      },
    });
  }

  applySaveContentBulkImportProgressItems(
    items: SaveContentBulkImportProgressItem[],
    signal: AbortSignal,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const userId = this.state.user?.id;
      const active = () => !signal.aborted && userId === this.state.user?.id;
      if (!active()) return;
      const progress = this.state.saveContentBulkImportProgress;
      if (!progress) {
        return;
      }

      const updatesById = new Map(
        items.map((item) => [item.processingRequestId, item]),
      );
      const itemsToComplete: Array<{
        processingRequestId: string;
        contentEntityId: string;
        url: string;
      }> = [];
      const itemsToFail: Array<{
        processingRequestId: string;
        url: string;
        errorMessage: string;
      }> = [];
      let missingContentId = false;
      const nextJobs: SaveContentBulkImportProgressJob[] = progress.jobs.map(
        (job) => {
          let hasUpdates = false;
          const nextItems = job.items.map((item) => {
            const update = updatesById.get(item.processingRequestId);
            if (!update || isSaveContentBulkImportItemTerminal(item)) {
              return item;
            }

            hasUpdates = true;
            const nextUrl = update.url || item.url;
            const nextItem: SaveContentBulkImportProgressListItem = {
              ...item,
              url: nextUrl,
              status: update.status,
              ...(update.contentEntityId
                ? { contentEntityId: update.contentEntityId }
                : {}),
              ...(update.error ? { error: update.error } : {}),
            };

            if (update.status === "succeeded" && !item.entityFetched) {
              const contentEntityId = nextItem.contentEntityId;
              if (!contentEntityId) {
                missingContentId = true;
                return item;
              }
              itemsToComplete.push({
                processingRequestId: nextItem.processingRequestId,
                contentEntityId,
                url: nextUrl,
              });
            } else if (update.status === "failed" && item.status !== "failed") {
              itemsToFail.push({
                processingRequestId: nextItem.processingRequestId,
                url: nextUrl,
                errorMessage: update.error || "Import failed",
              });
            }

            return nextItem;
          });

          return hasUpdates
            ? {
                ...job,
                items: nextItems,
                pollState: "success",
                errorMessage: undefined,
              }
            : job;
        },
      );

      if (missingContentId)
        return yield* Effect.fail(
          new Error("A saved import has no content ID."),
        );

      this.deps.setSharedState({
        saveContentBulkImportProgress: {
          jobs: nextJobs,
        },
      });
      this.deps.persistSaveContentBulkImportProgressCache();

      const urlImportController = this.deps.getDashboardUrlImportController();
      for (const failed of itemsToFail) {
        urlImportController.markQueuedBulkImportFailed(failed);
      }

      if (itemsToComplete.length === 0) {
        return;
      }

      const entities = yield* tryAsync(() =>
        this.deps.bgModules.pageInteractions.getContentEntities({
          contentIds: [
            ...new Set(itemsToComplete.map((item) => item.contentEntityId)),
          ],
        }),
      );
      if (!active()) return;

      this.deps.addContentEntitiesToCache(entities);

      const fetchedEntityById = new Map<string, ContentEntity>();
      const fetchedEntityIds = new Set<string>();
      for (const entity of entities) {
        fetchedEntityIds.add(entity.id);
        fetchedEntityById.set(entity.id, entity);
        const contentEntityId = (
          entity as ContentEntity & { contentEntityId?: string }
        ).contentEntityId;
        if (contentEntityId) {
          fetchedEntityIds.add(contentEntityId);
          fetchedEntityById.set(contentEntityId, entity);
        }
      }

      const isEntityAlreadyFetched = (processingRequestId: string): boolean =>
        this.state.saveContentBulkImportProgress?.jobs.some((job) =>
          job.items.some(
            (item) =>
              item.processingRequestId === processingRequestId &&
              item.entityFetched === true,
          ),
        ) ?? false;

      yield* Effect.uninterruptible(
        Effect.gen({ self: this }, function* () {
          const completionResults = yield* Effect.forEach(
            itemsToComplete,
            ({ processingRequestId, contentEntityId, url }) =>
              Effect.exit(
                Effect.gen({ self: this }, function* () {
                  const entityFetched = fetchedEntityIds.has(contentEntityId);
                  if (
                    entityFetched &&
                    !isEntityAlreadyFetched(processingRequestId)
                  ) {
                    yield* urlImportController.finalizeQueuedBulkImportSuccess({
                      processingRequestId,
                      contentEntityId,
                      url,
                      entity: fetchedEntityById.get(contentEntityId),
                    });
                    // A newer read or the next account's page handles this item.
                    if (!active()) return null;
                    yield* this.clearBulkImportInboxEntry({
                      userId,
                      processingRequestId,
                      url,
                    });
                  }
                  return [processingRequestId, entityFetched] as const;
                }),
              ),
            { concurrency: "unbounded" },
          );
          const completedRequests = new Map(
            completionResults.flatMap((exit) =>
              Exit.isSuccess(exit) && exit.value ? [exit.value] : [],
            ),
          );

          const failures = completionResults.flatMap((exit) =>
            Exit.isFailure(exit) ? [Cause.squash(exit.cause)] : [],
          );
          if (!active()) {
            // The caller of an interrupted read gets no failure, and the live
            // state can miss these items. Report here and patch the stored copy.
            for (const failure of failures)
              this.deps.reportContentProcessingError(
                failure,
                "clear-bulk-import-inbox",
              );
            const requestIds = new Set(
              [...completedRequests]
                .filter(([, fetched]) => fetched)
                .map(([id]) => id),
            );
            if (requestIds.size)
              this.deps.persistSaveContentBulkImportProgressCache({
                userId,
                requestIds,
              });
            if (userId !== this.state.user?.id) return;
          }
          this.deps.setSharedState({
            saveContentBulkImportProgress:
              this.state.saveContentBulkImportProgress == null
                ? null
                : {
                    ...this.state.saveContentBulkImportProgress,
                    jobs: this.state.saveContentBulkImportProgress.jobs.map(
                      (job) => ({
                        ...job,
                        items: job.items.map((item) => {
                          const entityFetched = completedRequests.get(
                            item.processingRequestId,
                          );
                          if (entityFetched == null) return item;
                          return entityFetched
                            ? { ...item, entityFetched }
                            : {
                                ...item,
                                status: "failed",
                                error: "A saved import could not be loaded.",
                              };
                        }),
                      }),
                    ),
                  },
          });
          if (!active()) return;
          for (const processingRequestId of completedRequests.keys()) {
            this.bulkImportInboxClears.delete(
              JSON.stringify([userId, processingRequestId]),
            );
          }
          this.deps.persistSaveContentBulkImportProgressCache();
          if (failures.length > 0) {
            return yield* Effect.fail(
              new AggregateError(
                failures,
                "Could not clear the inbox entries for saved imports.",
              ),
            );
          }
        }),
      );
    });
  }

  /** Overlapping reads of a request share one delete. A failed delete can run again. */
  private clearBulkImportInboxEntry(params: {
    userId: string | undefined;
    processingRequestId: string;
    url: string;
  }): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { userId, url } = params;
      const key = JSON.stringify([userId, params.processingRequestId]);
      const existing = this.bulkImportInboxClears.get(key);
      if (existing) return yield* Deferred.await(existing);
      const clear = yield* Deferred.make<void, unknown>();
      this.bulkImportInboxClears.set(key, clear);
      const exit = yield* Effect.exit(
        tryAsync(() =>
          this.deps.bgModules.pageInteractions.deleteFailedUrlInboxEntryByNormalizedUrl(
            { normalizedUrl: normalizeUrl(url), expectedUserId: userId },
          ),
        ),
      );
      if (
        Exit.isFailure(exit) &&
        this.bulkImportInboxClears.get(key) === clear
      ) {
        this.bulkImportInboxClears.delete(key);
      }
      yield* Deferred.done(clear, exit);
      return yield* exit;
    });
  }

  private async pollSaveContentBulkImportProgress(): Promise<void> {
    if (
      this.state.saveContentBulkImportPollState === "running" &&
      this.pollingSignal &&
      !this.pollingSignal.aborted
    )
      return;
    const signal = this.poll.start();
    this.pollingSignal = signal;
    const userId = this.pollOwner;
    const active = () => !signal.aborted && userId === this.state.user?.id;
    if (!active()) return;

    const processingRequestIds = this.getSaveContentBulkImportPollRequestIds();
    if (processingRequestIds.length === 0) {
      this.stopSaveContentBulkImportPolling();
      return;
    }

    this.setSaveContentBulkImportPollState({
      requestIds: processingRequestIds,
      pollState: "running",
    });

    this.deps.setSharedState({
      saveContentBulkImportPollState: "running",
      saveContentBulkImportPollError: null,
    });
    const result = await runTask({
      name: "saveContentBulkImportPoll",
      signal,
      deps: this.deps,
      task: () =>
        tryAsync(() =>
          this.deps.bgModules.pageInteractions.getSaveContentBulkImportProgress(
            { processingRequestIds },
            { signal },
          ),
        ).pipe(
          Effect.flatMap((progress) =>
            active()
              ? this.applySaveContentBulkImportProgressItems(
                  progress.items,
                  signal,
                )
              : Effect.void,
          ),
        ),
    });
    if (!signal.aborted && !active()) {
      // An open poll would block each later poll of the same account.
      this.stopSaveContentBulkImportPolling();
      return;
    }
    if (!active() || result.kind === "interrupted") return;
    if (result.kind === "success") {
      this.deps.setSharedState({ saveContentBulkImportPollState: "success" });
    } else {
      const { error, message } = result;
      this.deps.setSharedState({
        saveContentBulkImportPollState: "error",
        saveContentBulkImportPollError: message,
      });
      this.setSaveContentBulkImportPollState({
        requestIds: processingRequestIds,
        pollState: "error",
        errorMessage: normalizeImportProgressErrorMessage(error),
      });
      this.deps.reportContentProcessingError(
        error,
        "poll-bulk-import-progress",
      );
      this.deps.services.logger.error(
        "Failed to poll save-content bulk import",
        { error },
      );
    }
    if (this.getSaveContentBulkImportPollRequestIds().length === 0) {
      this.stopSaveContentBulkImportPolling();
    }
  }

  startSaveContentBulkImportProgress(params: {
    jobId: string;
    items: SaveContentBulkImportProgressListItem[];
    tagIds: string[];
    trigger: SaveContentBulkImportProgressTrigger;
  }): void {
    if (params.items.length === 0) {
      return;
    }

    this.updateSaveContentBulkImportProgressJob({
      id: params.jobId,
      trigger: params.trigger,
      items: params.items,
      tagIds: [...new Set(params.tagIds.filter(Boolean))],
      isExpanded: false,
      pollState: "pristine",
      createdAt: Date.now(),
    });

    this.ensureSaveContentBulkImportPolling();
  }

  startOptimisticSaveContentBulkImportProgress(params: {
    jobId: string;
    urls: string[];
    tagIds: string[];
    trigger: SaveContentBulkImportProgressTrigger;
  }): void {
    if (params.urls.length === 0) {
      return;
    }

    this.updateSaveContentBulkImportProgressJob({
      id: params.jobId,
      trigger: params.trigger,
      items: params.urls.map((url, index) => ({
        processingRequestId: `${SAVE_CONTENT_BULK_IMPORT_OPTIMISTIC_REQUEST_ID_PREFIX}${params.jobId}:${index}`,
        url,
        status: "queued",
      })),
      tagIds: [...new Set(params.tagIds.filter(Boolean))],
      isExpanded: false,
      pollState: "running",
      createdAt: Date.now(),
    });
  }
}
