import type {
  SaveContentBulkImportProgressJob,
  SaveContentBulkImportProgressListItem,
  SaveContentBulkImportProgressTrigger,
} from "./global-ui-logic-types";
import { Effect } from "effect";
import {
  isSaveContentBulkImportItemCloudBacked,
  isSaveContentBulkImportItemTerminal,
  normalizeImportProgressErrorMessage,
  SAVE_CONTENT_BULK_IMPORT_OPTIMISTIC_REQUEST_ID_PREFIX,
} from "./bulk-import-progress-cache";
import type { TaskName } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { ExtGlobalUIState } from "../types";
import type { SaveContentBulkImportProgressItem } from "@app/common/features/page-interactions/cloud-functions/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { normalizeUrl } from "@app/common/utils/url-utils/normalize";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUIBulkImportProgressControllerDeps = Pick<
  GlobalUIPartDeps,
  | "addContentEntitiesToCache"
  | "bgModules"
  | "executeTask"
  | "getDashboardUrlImportController"
  | "getSignal"
  | "getState"
  | "persistSaveContentBulkImportProgressCache"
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

  private saveContentBulkImportPollTimer: number | null = null;
  private saveContentBulkImportJobCounter = 0;
  /** In-flight or completed inbox clears awaiting live state to mark `entityFetched`. */
  private readonly bulkImportInboxClears = new Map<string, Promise<void>>();

  /** Stops the bulk import polling on cleanup. */
  cleanUp(): void {
    this.stopSaveContentBulkImportPolling();
  }

  stopSaveContentBulkImportPolling(): void {
    if (this.saveContentBulkImportPollTimer != null) {
      window.clearInterval(this.saveContentBulkImportPollTimer);
      this.saveContentBulkImportPollTimer = null;
    }
  }

  ensureSaveContentBulkImportPolling(): void {
    if (this.getSaveContentBulkImportPollRequestIds().length === 0) {
      return;
    }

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

  async applySaveContentBulkImportProgressItems(
    items: SaveContentBulkImportProgressItem[],
    signal: AbortSignal,
  ): Promise<void> {
    if (signal.aborted) return;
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
    const nextJobs: SaveContentBulkImportProgressJob[] = progress.jobs.map(
      (job) => {
        let hasUpdates = false;
        const nextItems = job.items.map((item) => {
          const update = updatesById.get(item.processingRequestId);
          if (!update) {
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
              throw new Error("A saved import has no content ID.");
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

    const entities =
      await this.deps.bgModules.pageInteractions.getContentEntities({
        contentIds: [
          ...new Set(itemsToComplete.map((item) => item.contentEntityId)),
        ],
      });
    if (signal.aborted) return;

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

    const completionResults = await Promise.allSettled(
      itemsToComplete.map(
        async ({ processingRequestId, contentEntityId, url }) => {
          const entityFetched = fetchedEntityIds.has(contentEntityId);
          if (entityFetched && !isEntityAlreadyFetched(processingRequestId)) {
            await urlImportController.finalizeQueuedBulkImportSuccess({
              processingRequestId,
              contentEntityId,
              url,
              entity: fetchedEntityById.get(contentEntityId),
            });
            if (signal.aborted) {
              return [processingRequestId, entityFetched] as const;
            }
            let clearPromise =
              this.bulkImportInboxClears.get(processingRequestId);
            if (!clearPromise) {
              clearPromise = this.deps.bgModules.pageInteractions
                .deleteFailedUrlInboxEntryByNormalizedUrl({
                  normalizedUrl: normalizeUrl(url),
                })
                .catch((error) => {
                  if (
                    this.bulkImportInboxClears.get(processingRequestId) ===
                    clearPromise
                  ) {
                    this.bulkImportInboxClears.delete(processingRequestId);
                  }
                  throw error;
                });
              this.bulkImportInboxClears.set(processingRequestId, clearPromise);
            }
            await clearPromise;
          }
          return [processingRequestId, entityFetched] as const;
        },
      ),
    );
    if (signal.aborted) return;
    const completedRequests = new Map(
      completionResults.flatMap((result) =>
        result.status === "fulfilled" ? [result.value] : [],
      ),
    );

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
    for (const processingRequestId of completedRequests.keys()) {
      this.bulkImportInboxClears.delete(processingRequestId);
    }
    this.deps.persistSaveContentBulkImportProgressCache();
    const failures = completionResults.flatMap((result) =>
      result.status === "rejected" ? [result.reason] : [],
    );
    if (failures.length > 0) {
      throw new AggregateError(
        failures,
        "Could not clear the inbox entries for saved imports.",
      );
    }
  }

  private async pollSaveContentBulkImportProgress(): Promise<void> {
    const signal = this.signal;
    if (signal.aborted) return;
    if (this.state.saveContentBulkImportPollState === "running") {
      return;
    }

    const processingRequestIds = this.getSaveContentBulkImportPollRequestIds();
    if (processingRequestIds.length === 0) {
      this.stopSaveContentBulkImportPolling();
      return;
    }

    this.setSaveContentBulkImportPollState({
      requestIds: processingRequestIds,
      pollState: "running",
    });

    await this.deps.executeTask(
      "saveContentBulkImportPoll" as TaskName<ExtGlobalUIState>,
      () =>
        Effect.tryPromise({
          try: async () => {
            try {
              const progress =
                await this.deps.bgModules.pageInteractions.getSaveContentBulkImportProgress(
                  { processingRequestIds },
                );
              if (signal.aborted) return;
              await this.applySaveContentBulkImportProgressItems(
                progress.items,
                signal,
              );
            } catch (error) {
              if (signal.aborted) return;
              this.setSaveContentBulkImportPollState({
                requestIds: processingRequestIds,
                pollState: "error",
                errorMessage: normalizeImportProgressErrorMessage(error),
              });
              this.deps.services.logger.error(
                "Failed to poll save-content bulk import",
                { error },
              );
              throw error;
            }
          },
          catch: (error) => error,
        }),
    );

    if (signal.aborted) return;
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
