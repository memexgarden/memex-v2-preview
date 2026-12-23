import { Effect } from "effect";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { runTask } from "@app/common/features/core/logic/logic-task";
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
  | "services"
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

  cleanUp = (): void => {
    this.signal.removeEventListener("abort", this.cleanUp);
    for (const subscription of this.contentProcessingSubscriptions.values()) {
      this.release(subscription);
    }
    for (const request of this.autoTagging.values()) request.cancel();
    this.autoTagging.clear();
    this.reportedContentProcessingFailures.clear();
  };

  private release(subscription: ContentProcessingSubscription): void {
    this.contentProcessingSubscriptions.delete(subscription.contentEntityId);
    if (subscription.retryId != null) clearTimeout(subscription.retryId);
    subscription.watch.cancel();
    const owner = this.signal;
    // Teardown still unsubscribes after `owner` aborts.
    void runTask({
      deps: this.deps,
      name: "unsubscribe-content-processing",
      signal: new AbortController().signal,
      task: () =>
        Effect.tryPromise({
          try: () =>
            this.deps.bgModules.pageInteractions.unsubscribeFromContentProcessingRealtime(
              {
                subscriptionId: subscription.subscriptionId,
              },
            ),
          catch: (error) => error,
        }).pipe(
          Effect.tapError((error) =>
            Effect.sync(() => {
              if (!owner.aborted) {
                this.deps.reportContentProcessingError(
                  error,
                  "unsubscribe-content-processing",
                );
              }
            }),
          ),
        ),
    });
  }

  private readonly autoTagging = new Map<string, LatestRequest>();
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
    const owner = this.signal;
    if (owner.aborted) return;
    const userId = this.state.user?.id;
    const previous = this.contentProcessingSubscriptions.get(contentEntityId);
    if (previous?.jobId === jobId && previous.userId === userId) {
      if (pendingSave) previous.pendingSave = pendingSave;
      return;
    }
    if (previous) this.release(previous);
    this.autoTagging.get(contentEntityId)?.cancel();
    this.autoTagging.delete(contentEntityId);

    owner.addEventListener("abort", this.cleanUp, { once: true });
    const watch = new LatestRequest(owner);
    const signal = watch.start();
    const subscription: ContentProcessingSubscription = {
      subscriptionId: generateUUID(),
      jobId,
      entityId,
      contentEntityId,
      userId,
      watch,
      refresh: new LatestRequest(signal),
      hasRefreshed: false,
      pendingSave,
    };
    this.contentProcessingSubscriptions.set(contentEntityId, subscription);
    void this.read({
      signal,
      subscription,
      name: "load-auto-tagging-rules-after-save",
      errorMessage: "Could not load auto-tagging rules.",
      task: () =>
        Effect.tryPromise({
          try: () => this.deps.plugins.autoTagging.loadRulesIntoCache(),
          catch: (error) => error,
        }).pipe(Effect.asVoid),
    });
    void this.read({
      signal,
      subscription,
      name: "subscribe-content-processing-after-save",
      task: () =>
        Effect.tryPromise({
          try: () =>
            this.deps.bgModules.pageInteractions.subscribeToContentProcessingRealtime(
              { subscriptionId: subscription.subscriptionId, jobId },
              { signal },
            ),
          catch: (error) => error,
        }).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              if (!subscription.hasRefreshed)
                void this.refreshContentProcessingStatus(subscription);
            }),
          ),
        ),
    });
  }

  private async read({
    signal,
    subscription,
    name,
    task,
    errorMessage = "Could not load updates for the saved page.",
    showToast = true,
    onFailure,
  }: {
    signal: AbortSignal;
    subscription: ContentProcessingSubscription;
    name: string;
    task: () => Effect.Effect<void, unknown>;
    errorMessage?: string;
    showToast?: boolean;
    onFailure?: () => void;
  }): Promise<void> {
    const outcome = await runTask({ signal, name, task, deps: this.deps });
    if (
      signal.aborted ||
      subscription.userId !== this.state.user?.id ||
      (outcome.kind !== "error" && outcome.kind !== "defect")
    )
      return;
    this.deps.reportContentProcessingError(
      outcome.kind === "error" ? outcome.error : new Error(outcome.message),
      name,
    );
    if (showToast) {
      this.deps.emitSharedEvent({
        type: "showError",
        errorCategory: "yellow",
        message: errorMessage,
      });
    }
    if (!signal.aborted) onFailure?.();
  }

  getContentProcessingSubscription(subscriptionId: string) {
    return [...this.contentProcessingSubscriptions.values()].find(
      (subscription) =>
        subscription.subscriptionId === subscriptionId &&
        subscription.userId === this.state.user?.id,
    );
  }

  refreshContentProcessingStatus(
    subscription: ContentProcessingSubscription,
  ): Promise<void> {
    if (
      this.contentProcessingSubscriptions.get(subscription.contentEntityId) !==
        subscription ||
      subscription.userId !== this.state.user?.id
    )
      return Promise.resolve();
    subscription.hasRefreshed = true;
    const signal = subscription.refresh.start();
    if (subscription.retryId != null) {
      clearTimeout(subscription.retryId);
      subscription.retryId = undefined;
    }
    return this.read({
      signal,
      subscription,
      name: "refresh-content-processing-after-save",
      showToast: (subscription.failedRefreshCount ?? 0) === 0,
      task: () => this.refreshStatus(subscription, signal),
      onFailure: () => this.scheduleRetry(subscription),
    });
  }

  private refreshStatus(
    subscription: ContentProcessingSubscription,
    signal: AbortSignal,
  ) {
    return Effect.gen({ self: this }, function* () {
      const status = yield* Effect.tryPromise({
        try: () =>
          this.deps.bgModules.pageInteractions.getContentProcessingJobStatus(
            { jobId: subscription.jobId },
            { signal },
          ),
        catch: (error) => error,
      });
      if (
        !status ||
        status.jobId !== subscription.jobId ||
        subscription.userId !== this.state.user?.id
      )
        return;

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

      if (signal.aborted || subscription.userId !== this.state.user?.id) return;
      const pendingSave = subscription.pendingSave;
      if (
        pendingSave &&
        !pendingSave.settled &&
        (status.fetchStatus === "completed" ||
          status.fetchStatus === "skipped" ||
          status.fetchStatus === "failed" ||
          status.overallStatus === "failed")
      ) {
        yield* this.settlePendingContentEntitySave({
          subscription,
          status,
          pendingSave,
          signal,
        });
        if (signal.aborted || subscription.userId !== this.state.user?.id)
          return;
      }
      subscription.failedRefreshCount = 0;

      if (
        status.autoTaggingStatus === "completed" ||
        status.autoTaggingStatus === "failed" ||
        (pendingSave && status.overallStatus === "completed")
      ) {
        this.refreshAutoTaggedEntity(
          subscription,
          status.contentEntityId ?? subscription.contentEntityId,
        );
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
        if (!signal.aborted) this.release(subscription);
      }
    });
  }

  private scheduleRetry(subscription: ContentProcessingSubscription): void {
    const failures = (subscription.failedRefreshCount ?? 0) + 1;
    subscription.failedRefreshCount = failures;
    if (
      !subscription.pendingSave ||
      failures > CONTENT_PROCESSING_REFRESH_MAX_RETRIES
    )
      return;
    const timer = setTimeout(
      () => {
        if (subscription.retryId !== timer) return;
        subscription.retryId = undefined;
        void this.refreshContentProcessingStatus(subscription);
      },
      1_000 * 2 ** (failures - 1),
    );
    subscription.retryId = timer;
  }

  private settlePendingContentEntitySave({
    subscription,
    status,
    pendingSave,
    signal,
  }: {
    subscription: ContentProcessingSubscription;
    status: ContentProcessingJobStatus;
    pendingSave: PendingContentEntitySave;
    signal: AbortSignal;
  }) {
    return Effect.gen({ self: this }, function* () {
      if (!pendingSave.settlement) {
        let settle: () => Promise<unknown>;
        if (
          status.fetchStatus === "failed" ||
          (status.overallStatus === "failed" && !status.contentEntityId)
        ) {
          settle = () =>
            pendingSave.onFailed(
              new Error(status.error ?? "The page could not be saved."),
            );
        } else {
          const contentEntityId = status.contentEntityId;
          if (!contentEntityId)
            return yield* Effect.fail(
              new Error("Completed save request has no content entity ID"),
            );
          const [entity] = yield* this.fetchEntities(contentEntityId, signal);
          if (subscription.userId !== this.state.user?.id)
            return yield* Effect.interrupt;
          if (!entity)
            return yield* Effect.fail(
              new Error("Saved page was not found after receipt processing"),
            );
          settle = () => pendingSave.onSaved(entity);
        }
        // A later status read can share the submitted callback but cannot cancel it.
        pendingSave.settlement = settle()
          .then(() => {
            pendingSave.settled = true;
          })
          .finally(() => {
            pendingSave.settlement = undefined;
          });
      }
      const settlement = pendingSave.settlement;
      yield* Effect.tryPromise({
        try: () => settlement,
        catch: (error) => error,
      });
    });
  }

  private fetchEntities(contentEntityId: string, signal: AbortSignal) {
    return Effect.tryPromise({
      try: () =>
        this.deps.bgModules.pageInteractions.getContentEntities(
          { contentIds: [contentEntityId] },
          { signal },
        ),
      catch: (error) => error,
    });
  }

  private refreshAutoTaggedEntity(
    subscription: ContentProcessingSubscription,
    contentEntityId: string,
  ): void {
    // A terminal status closes the channel before this read finishes.
    const key = subscription.contentEntityId;
    if (subscription.refreshedAutoTags || this.autoTagging.has(key)) return;
    const request = new LatestRequest(this.signal);
    const signal = request.start();
    this.autoTagging.set(key, request);
    void this.read({
      signal,
      subscription,
      name: "refresh-auto-tagged-entity",
      task: () =>
        Effect.gen({ self: this }, function* () {
          for (let attempt = 0; attempt < 3; attempt++) {
            if (attempt) yield* Effect.sleep(1_000 * attempt);
            if (subscription.userId !== this.state.user?.id)
              return yield* Effect.interrupt;
            const result = yield* Effect.result(
              this.fetchEntities(contentEntityId, signal),
            );
            if (subscription.userId !== this.state.user?.id)
              return yield* Effect.interrupt;
            if (result._tag === "Success" && result.success[0]) {
              subscription.refreshedAutoTags = true;
              const entity = result.success[0];
              this.deps.addContentEntitiesToCache([entity]);
              if (!signal.aborted)
                this.deps.emitSharedEvent({ type: "entityUpdated", entity });
              return;
            }
            if (attempt === 2)
              return yield* Effect.fail(
                result._tag === "Failure"
                  ? result.failure
                  : new Error(
                      "Saved content entity was not found after auto-tagging",
                    ),
              );
          }
        }),
    }).finally(() => {
      if (this.autoTagging.get(key) !== request) return;
      this.autoTagging.delete(key);
      request.cancel();
    });
  }
}
