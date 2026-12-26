import { DashboardUrlImportController } from "./dashboard-url-import-controller";
import type { FailedUrlInboxEntry } from "@app/common/features/page-interactions/types";
import { detectContentType } from "@app/common/features/core/utils/content/content-entity-utils";
import type {
  PendingSearchEntry,
  SaveContentBulkImportProgressTrigger,
} from "../types";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUIUrlImportsControllerDeps = Pick<
  GlobalUIPartDeps,
  | "addContentEntitiesToCache"
  | "bgModules"
  | "createSaveContentBulkImportJobId"
  | "emitSharedEvent"
  | "ensureCreditsOrPromptUpgrade"
  | "getSignal"
  | "getState"
  | "persistSaveContentBulkImportProgressCache"
  | "plugins"
  | "reportContentProcessingError"
  | "setEntitySaving"
  | "setSharedState"
  | "showOutOfCreditsOverlay"
  | "startOptimisticSaveContentBulkImportProgress"
  | "startSaveContentBulkImportProgress"
>;

/**
 * Imports the URLs that the user adds on the dashboard. It shows a pending
 * search entry for each URL until the saved content replaces it.
 */
export class GlobalUIUrlImportsController {
  constructor(private readonly deps: GlobalUIUrlImportsControllerDeps) {}

  private get state() {
    return this.deps.getState();
  }

  private get signal() {
    return this.deps.getSignal();
  }

  private dashboardUrlImportControllerInstance: DashboardUrlImportController | null =
    null;

  /** Clears the dashboard URL imports on cleanup. */
  cleanUp(): void {
    this.dashboardUrlImportControllerInstance?.clear();
  }

  getDashboardUrlImportController(): DashboardUrlImportController {
    if (!this.dashboardUrlImportControllerInstance) {
      this.dashboardUrlImportControllerInstance =
        new DashboardUrlImportController({
          bgModules: this.deps.bgModules,
          getSignal: () => this.signal,
          getUserId: () => this.state.user?.id,
          getCachedContentEntity: (id) => this.state.contentEntities[id],
          addContentEntitiesToCache: (entities) =>
            this.deps.addContentEntitiesToCache(entities),
          setPendingSearchEntry: (id, entry) =>
            this.setPendingSearchEntry(id, entry),
          removePendingSearchEntry: (id) => this.removePendingSearchEntry(id),
          setEntitySaving: (entityId, saving) =>
            this.deps.setEntitySaving(entityId, saving),
          loadAutoTaggingRules: () =>
            this.deps.plugins.autoTagging.loadRulesIntoCache(),
          ensureTagEntitiesLoaded: (tagIds) =>
            this.deps.plugins.tags.ensureTagEntitiesLoaded(tagIds),
          emitSharedEvent: (event) => this.deps.emitSharedEvent(event),
          createBulkImportJobId: (trigger) =>
            this.deps.createSaveContentBulkImportJobId(trigger),
          startOptimisticBulkImportProgress: (params) =>
            this.deps.startOptimisticSaveContentBulkImportProgress(params),
          startBulkImportProgress: (params) =>
            this.deps.startSaveContentBulkImportProgress(params),
          storeQueuedBulkImport: (userId, job) =>
            this.deps.persistSaveContentBulkImportProgressCache({
              userId,
              job: { ...job, isExpanded: false, createdAt: Date.now() },
            }),
          removeCancelledBulkImportProgress: (jobId) => {
            const progress = this.state.saveContentBulkImportProgress;
            if (!jobId || !progress) return;
            const jobs = progress.jobs.filter((job) => job.id !== jobId);
            this.deps.setSharedState({
              saveContentBulkImportProgress: jobs.length ? { jobs } : null,
            });
            this.deps.persistSaveContentBulkImportProgressCache();
          },
          ensureCreditsOrPromptUpgrade: (params) =>
            this.deps.ensureCreditsOrPromptUpgrade(params),
          showOutOfCreditsOverlay: () => this.deps.showOutOfCreditsOverlay(),
          reportProcessingError: (error, step) =>
            this.deps.reportContentProcessingError(error, step),
          recordUrlImportFailure: (params) =>
            this.recordDashboardUrlImportFailure(params),
        });
    }
    return this.dashboardUrlImportControllerInstance;
  }

  setPendingSearchEntry = (id: string, entry: PendingSearchEntry): void => {
    this.deps.setSharedState({
      pendingSearchEntries: {
        ...this.state.pendingSearchEntries,
        [id]: entry,
      },
    });
  };

  removePendingSearchEntry = (id: string): void => {
    if (!(id in this.state.pendingSearchEntries)) {
      return;
    }

    const nextEntries = { ...this.state.pendingSearchEntries };
    delete nextEntries[id];

    this.deps.setSharedState({
      pendingSearchEntries: nextEntries,
    });
  };

  private async recordDashboardUrlImportFailure(params: {
    url: string;
    normalizedUrl: string;
    source: FailedUrlInboxEntry["source"];
    failureCode?: string;
    failureMessage: string;
    expectedUserId?: string;
  }): Promise<FailedUrlInboxEntry> {
    return this.deps.bgModules.pageInteractions.upsertFailedUrlInboxEntry({
      url: params.url,
      normalized_url: params.normalizedUrl,
      content_type: detectContentType(params.url),
      source: params.source,
      failure_code: params.failureCode,
      failure_message: params.failureMessage,
      ...(params.expectedUserId !== undefined
        ? { expectedUserId: params.expectedUserId }
        : {}),
    });
  }

  importDashboardUrls = async (
    params: {
      tagIds?: string[];
      source?: FailedUrlInboxEntry["source"];
      trigger?: SaveContentBulkImportProgressTrigger;
    } & (
      | { urls: [string]; expectedUserId?: string }
      | { urls: string[]; expectedUserId?: undefined }
    ),
  ): Promise<void> =>
    this.getDashboardUrlImportController().importDashboardUrls(params);

  removePendingUrlImportByFailedInboxId = (id: string): void => {
    this.getDashboardUrlImportController().removePendingByFailedInboxId(id);
  };

  getPendingUrlImportTrigger = (
    id: string,
  ): SaveContentBulkImportProgressTrigger | undefined => {
    return this.getDashboardUrlImportController().getPendingTrigger(id);
  };

  clearWebsiteAuthentication = (): void => {
    const userId = this.state.user?.id;
    if (userId) this.dashboardUrlImportControllerInstance?.hideItemsOf(userId);
    else this.dashboardUrlImportControllerInstance?.clear();
    this.deps.setSharedState({
      user: null,
      hasAuthSession: false,
      savingContentEntityIds: {},
    });
  };
}
