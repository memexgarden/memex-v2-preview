import {
  CONTENT_PROCESSING_REFRESH_MAX_RETRIES,
  type ContentProcessingSubscription,
  type PendingContentEntitySave,
} from "../utils/content-entity-save";
import { AI_RUNTIME_PROVIDERS } from "@app/common/features/ai-runtime/types";
import type { ContentProcessingAiConnectionUnavailable } from "@app/common/features/page-interactions/types";
import { toastManager } from "@/features/core/ui/coss/toast";
import { AI_RUNTIME_PROVIDER_LABELS } from "@/features/settings/types";
import type { SavedContentEntityWithJob } from "@/features/page-interactions/logic/types";
import type { ContentProcessingJobStatus } from "../types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import { getCanonicalContentEntityId } from "./content-entity-cache";
import { areCacheValuesEqual } from "./cache-equality";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUIContentProcessingControllerDeps = Pick<
  GlobalUIPartDeps,
  | "addContentEntitiesToCache"
  | "bgModules"
  | "emitSharedEvent"
  | "getSignal"
  | "getState"
  | "plugins"
  | "reportContentProcessingError"
  | "setSharedState"
  | "showFullScreenOverlay"
>;

/**
 * Follows the processing job of saved content: the Realtime subscription,
 * status polls, auto-tagging refresh and the reports of processing failures.
 */
export class GlobalUIContentProcessingController {
  constructor(private readonly deps: GlobalUIContentProcessingControllerDeps) {}

  private get state() {
    return this.deps.getState();
  }

  private get signal() {
    return this.deps.getSignal();
  }

  private readonly contentProcessingSubscriptions = new Map<
    string,
    ContentProcessingSubscription
  >();

  /** Stops the retries and the Realtime subscriptions on cleanup. */
  cleanUp(): void {
    for (const subscription of this.contentProcessingSubscriptions.values()) {
      if (subscription.retryId) {
        clearTimeout(subscription.retryId);
      }
      void this.deps.bgModules.pageInteractions.unsubscribeFromContentProcessingRealtime(
        {
          subscriptionId: subscription.subscriptionId,
        },
      );
    }
    this.contentProcessingSubscriptions.clear();
  }
  private readonly refreshedAutoTaggingJobs = new Set<string>();
  private readonly refreshingAutoTaggingJobs = new Set<string>();
  private readonly reportedContentProcessingFailures = new Set<string>();
  /** Providers whose reconnect toast is open, so a burst of saves shows one. */
  private readonly openAiConnectionUnavailableToasts = new Set<string>();

  /**
   * One toast per disconnected provider, with a button that starts the
   * reconnect flow for that provider. While a provider's toast is open,
   * further saves that hit the same provider add no toast.
   */
  private showAiConnectionUnavailableToasts(
    entries: ContentProcessingAiConnectionUnavailable[],
  ): void {
    const stagesByProvider = new Map<
      string,
      Set<ContentProcessingAiConnectionUnavailable["stage"]>
    >();
    for (const entry of entries) {
      const stages = stagesByProvider.get(entry.provider) ?? new Set();
      stages.add(entry.stage);
      stagesByProvider.set(entry.provider, stages);
    }

    for (const [providerId, stages] of stagesByProvider) {
      const provider = AI_RUNTIME_PROVIDERS.find(
        (candidate) => candidate === providerId,
      );
      const label = provider
        ? AI_RUNTIME_PROVIDER_LABELS[provider]
        : providerId;
      const skippedWork =
        stages.has("auto_tagging") && stages.has("summary")
          ? "Auto-tagging and the AI summary"
          : stages.has("auto_tagging")
            ? "Auto-tagging"
            : "The AI summary";
      this.deps.reportContentProcessingError(
        new Error(
          `${skippedWork} did not run: the ${label} connection is unavailable`,
        ),
        `content-processing-ai-connection-unavailable:${providerId}`,
      );
      if (this.openAiConnectionUnavailableToasts.has(providerId)) {
        continue;
      }

      this.openAiConnectionUnavailableToasts.add(providerId);
      const toastId = `ai-connection-unavailable:${providerId}`;
      toastManager.add({
        id: toastId,
        type: "error",
        title: `${label} is disconnected`,
        description: `${skippedWork} didn’t run for what you saved.`,
        timeout: 0,
        actionProps: {
          children: `Reconnect ${label}`,
          onClick: () => {
            toastManager.close(toastId);
            this.deps.showFullScreenOverlay(
              "ai-provider-connection-required",
              {
                provider,
                mode: provider ? "connection-failed" : "connection-required",
              },
              "document-body",
              false,
              true,
              true,
            );
          },
        },
        onClose: () =>
          this.openAiConnectionUnavailableToasts.delete(providerId),
      });
    }
  }

  trackSavedContentProcessing(
    entity: ContentEntity,
    pendingSave?: PendingContentEntitySave,
  ): void {
    const savedEntity = entity as SavedContentEntityWithJob & {
      contentEntityId?: string;
    };
    const jobId = savedEntity.jobId;
    if (!jobId) {
      return;
    }

    const contentEntityId =
      savedEntity.contentEntityId ??
      getCanonicalContentEntityId(entity) ??
      entity.id;
    this.trackContentProcessing(
      { jobId, entityId: entity.id, contentEntityId },
      pendingSave,
    );
  }

  trackContentProcessing(
    params: Pick<
      ContentProcessingSubscription,
      "jobId" | "entityId" | "contentEntityId"
    >,
    pendingSave?: PendingContentEntitySave,
  ): void {
    const { jobId, entityId, contentEntityId } = params;
    const previous = this.contentProcessingSubscriptions.get(contentEntityId);
    if (previous?.jobId === jobId) {
      if (pendingSave) {
        previous.pendingSave = pendingSave;
      }
      return;
    }
    if (previous) {
      if (previous.retryId) {
        clearTimeout(previous.retryId);
      }
      void this.deps.bgModules.pageInteractions.unsubscribeFromContentProcessingRealtime(
        {
          subscriptionId: previous.subscriptionId,
        },
      );
    }

    const subscription: ContentProcessingSubscription = {
      subscriptionId: generateUUID(),
      jobId,
      entityId,
      contentEntityId,
      refreshVersion: 0,
      pendingSave,
    };
    this.contentProcessingSubscriptions.set(contentEntityId, subscription);
    void this.deps.plugins.autoTagging
      .loadRulesIntoCache()
      .catch((error: unknown) => {
        this.deps.reportContentProcessingError(
          error,
          "load-auto-tagging-rules-after-save",
        );
      });

    void this.deps.bgModules.pageInteractions
      .subscribeToContentProcessingRealtime({
        subscriptionId: subscription.subscriptionId,
        jobId,
      })
      .then(() => this.refreshContentProcessingStatus(subscription))
      .catch((error) => {
        this.deps.reportContentProcessingError(
          error,
          "subscribe-content-processing-after-save",
        );
      });
  }

  getContentProcessingSubscription(subscriptionId: string) {
    return [...this.contentProcessingSubscriptions.values()].find(
      (subscription) => subscription.subscriptionId === subscriptionId,
    );
  }

  async refreshContentProcessingStatus(
    subscription: ContentProcessingSubscription,
  ): Promise<void> {
    if (
      this.contentProcessingSubscriptions.get(subscription.contentEntityId) !==
      subscription
    ) {
      return;
    }
    const refreshVersion = ++subscription.refreshVersion;
    const signal = this.signal;
    try {
      const status =
        await this.deps.bgModules.pageInteractions.getContentProcessingJobStatus(
          {
            jobId: subscription.jobId,
          },
        );
      if (
        signal.aborted ||
        !status ||
        refreshVersion !== subscription.refreshVersion ||
        this.contentProcessingSubscriptions.get(
          subscription.contentEntityId,
        ) !== subscription
      ) {
        return;
      }

      if (subscription.retryId) {
        clearTimeout(subscription.retryId);
        subscription.retryId = undefined;
      }

      const statusKeys = [
        subscription.entityId,
        status.contentEntityId ?? subscription.contentEntityId,
      ];
      if (
        statusKeys.some(
          (key) =>
            !areCacheValuesEqual(
              this.state.contentProcessingByEntityId[key],
              status,
            ),
        )
      ) {
        this.deps.setSharedState({
          contentProcessingByEntityId: {
            ...this.state.contentProcessingByEntityId,
            ...Object.fromEntries(statusKeys.map((key) => [key, status])),
          },
        });
      }

      const pendingSave = subscription.pendingSave;
      if (
        pendingSave &&
        !pendingSave.settled &&
        (status.fetchStatus === "completed" ||
          status.fetchStatus === "skipped" ||
          status.fetchStatus === "failed" ||
          status.overallStatus === "failed")
      ) {
        pendingSave.settlement ??= this.settlePendingContentEntitySave(
          subscription,
          status,
          pendingSave,
        );
        try {
          await pendingSave.settlement;
        } finally {
          pendingSave.settlement = undefined;
        }
        if (
          signal.aborted ||
          refreshVersion !== subscription.refreshVersion ||
          this.contentProcessingSubscriptions.get(
            subscription.contentEntityId,
          ) !== subscription
        ) {
          return;
        }
      }
      subscription.failedRefreshCount = 0;

      if (
        status.autoTaggingStatus === "completed" ||
        status.autoTaggingStatus === "failed" ||
        (pendingSave && status.overallStatus === "completed")
      ) {
        void this.refreshAutoTaggedEntity({
          jobId: subscription.jobId,
          contentEntityId:
            status.contentEntityId ?? subscription.contentEntityId,
        });
      }

      const aiConnectionUnavailable = status.aiConnectionUnavailable ?? [];
      if (
        aiConnectionUnavailable.length > 0 &&
        !this.reportedContentProcessingFailures.has(subscription.jobId)
      ) {
        // Replaces the generic failure notice below for this job.
        this.reportedContentProcessingFailures.add(subscription.jobId);
        this.showAiConnectionUnavailableToasts(aiConnectionUnavailable);
      }

      if (
        pendingSave &&
        pendingSave.settled &&
        (status.overallStatus === "failed" ||
          status.enrichmentStatus === "failed" ||
          status.indexingStatus === "failed" ||
          status.autoTaggingStatus === "failed") &&
        status.fetchStatus !== "failed" &&
        !this.reportedContentProcessingFailures.has(subscription.jobId)
      ) {
        this.reportedContentProcessingFailures.add(subscription.jobId);
        const failedStage =
          status.enrichmentStatus === "failed"
            ? "enrichment"
            : status.indexingStatus === "failed"
              ? "indexing"
              : status.autoTaggingStatus === "failed"
                ? "auto-tagging"
                : status.currentStage;
        this.deps.emitSharedEvent({
          type: "showError",
          errorCategory: "yellow",
          message: `Page saved, but ${failedStage} failed: ${
            status.error ?? "Content processing could not finish."
          }`,
        });
      }

      if (
        status.overallStatus === "completed" ||
        status.overallStatus === "failed"
      ) {
        this.contentProcessingSubscriptions.delete(
          subscription.contentEntityId,
        );
        void this.deps.bgModules.pageInteractions.unsubscribeFromContentProcessingRealtime(
          {
            subscriptionId: subscription.subscriptionId,
          },
        );
      }
    } catch (error) {
      this.deps.reportContentProcessingError(
        error,
        "refresh-content-processing-after-save",
      );
      // Bounded retries with backoff (1 s, 2 s, 4 s, 8 s, 16 s). After
      // that only a realtime change event refreshes the status again.
      const failedRefreshCount = (subscription.failedRefreshCount ?? 0) + 1;
      subscription.failedRefreshCount = failedRefreshCount;
      if (
        subscription.pendingSave &&
        !subscription.retryId &&
        failedRefreshCount <= CONTENT_PROCESSING_REFRESH_MAX_RETRIES
      ) {
        subscription.retryId = setTimeout(
          () => {
            subscription.retryId = undefined;
            void this.refreshContentProcessingStatus(subscription);
          },
          1_000 * 2 ** (failedRefreshCount - 1),
        );
      }
    }
  }

  private async settlePendingContentEntitySave(
    subscription: ContentProcessingSubscription,
    status: ContentProcessingJobStatus,
    pendingSave: PendingContentEntitySave,
  ): Promise<void> {
    const signal = this.signal;
    if (
      status.fetchStatus === "failed" ||
      (status.overallStatus === "failed" && !status.contentEntityId)
    ) {
      await pendingSave.onFailed(
        new Error(status.error ?? "The page could not be saved."),
      );
      pendingSave.settled = true;
      return;
    }

    const contentEntityId = status.contentEntityId;
    if (!contentEntityId) {
      throw new Error("Completed save request has no content entity ID");
    }
    if (signal.aborted) return;

    const [entity] =
      await this.deps.bgModules.pageInteractions.getContentEntities({
        contentIds: [contentEntityId],
      });
    if (!entity) {
      throw new Error("Saved page was not found after receipt processing");
    }
    if (
      this.contentProcessingSubscriptions.get(subscription.contentEntityId) !==
      subscription
    ) {
      return;
    }

    await pendingSave.onSaved(entity);
    pendingSave.settled = true;
  }

  private async refreshAutoTaggedEntity(subscription: {
    jobId: string;
    contentEntityId: string;
  }): Promise<void> {
    if (
      this.refreshedAutoTaggingJobs.has(subscription.jobId) ||
      this.refreshingAutoTaggingJobs.has(subscription.jobId)
    ) {
      return;
    }

    this.refreshingAutoTaggingJobs.add(subscription.jobId);
    const signal = this.signal;
    try {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (signal.aborted) return;
        try {
          const [entity] =
            await this.deps.bgModules.pageInteractions.getContentEntities({
              contentIds: [subscription.contentEntityId],
            });
          if (!entity) {
            throw new Error(
              "Saved content entity was not found after auto-tagging",
            );
          }

          this.deps.addContentEntitiesToCache([entity]);
          this.deps.emitSharedEvent({ type: "entityUpdated", entity });
          this.refreshedAutoTaggingJobs.add(subscription.jobId);
          return;
        } catch (error) {
          if (attempt === 2) {
            throw error;
          }
          await new Promise<void>((resolve) =>
            setTimeout(resolve, 1_000 * (attempt + 1)),
          );
        }
      }
    } catch (error) {
      this.deps.reportContentProcessingError(
        error,
        "refresh-auto-tagged-entity",
      );
    } finally {
      this.refreshingAutoTaggingJobs.delete(subscription.jobId);
    }
  }
}
