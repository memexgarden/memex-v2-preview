import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { trackAccount } from "@/features/core/utils/track-account";
import { cacheRead, runCacheRead } from "@/features/core/utils/cache-read";
import { normalizeAgentRunStateChanges } from "../utils/agent-run-state-changes";
import { type AiExecutionStateChanges } from "@app/common/features/ai-runtime/services/types";
import type { RpcEvent } from "@/features/web-extension-rpc/types";
import type { AuthBackgroundEvent } from "@/features/auth/logic/types";
import type { ImageSupportEvent } from "@/features/images/logic/types";
import type { PageInteractionsEvent } from "@/features/page-interactions/logic/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import type { TagsGlobalLogicPluginState } from "@/features/tag-picker/types";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUIBackgroundListenersControllerDeps = Pick<
  GlobalUIPartDeps,
  | "addContentEntitiesToCache"
  | "applyContentEntityChanges"
  | "bgModules"
  | "checkExtensionValidity"
  | "emitSharedEvent"
  | "events"
  | "getContentProcessingSubscription"
  | "getCurrentEntitlements"
  | "getDashboardUrlImportController"
  | "getSignal"
  | "getState"
  | "hideFullScreenOverlay"
  | "hideSaveNotification"
  | "plugins"
  | "refreshContentProcessingStatus"
  | "refreshGlobalState"
  | "remindWhenCreditsRunLow"
  | "reportContentChangesError"
  | "reportContentProcessingError"
  | "resyncContentEntities"
  | "savePage"
  | "services"
  | "setSharedState"
  | "setUserState"
  | "showFullScreenOverlay"
  | "showSaveNotification"
  | "trackSavedContentProcessing"
>;

/**
 * Listens to the background module events and to the events of the Logic,
 * and applies them to the global UI state. It also checks the account
 * settings again when the tab gets focus.
 */
export class GlobalUIBackgroundListenersController {
  constructor(
    private readonly deps: GlobalUIBackgroundListenersControllerDeps,
  ) {}

  private get state() {
    return this.deps.getState();
  }

  private get signal() {
    return this.deps.getSignal();
  }

  private unsubscribeBgListeners: (() => void) | null = null;
  private unsubscribeVisibilityListener: (() => void) | null = null;

  /** Stops the background and visibility listeners on cleanup. */
  cleanUp(): void {
    this.unsubscribeBgListeners?.();
    this.unsubscribeVisibilityListener?.();
    this.unsubscribeBgListeners = null;
    this.unsubscribeVisibilityListener = null;
  }
  private processedAgentStateChangeEventIds = new Set<string>();

  setupBackgroundListeners() {
    this.unsubscribeBgListeners?.();
    const { pageInteractions, auth, imageSupport, aiExecutions } =
      this.deps.bgModules;

    const unsubAuth = auth.events.listen(
      (e: AuthBackgroundEvent | RpcEvent) => {
        const event = (
          e.type === "RPC_EVENT" ? e.args[0] : e
        ) as AuthBackgroundEvent;
        if (event.type !== "authStateChanged") return;
        const signal = this.signal;
        return runBoundaryEffect(this.applyAuthState(event)).catch((error) => {
          if (signal.aborted) return;
          this.deps.reportContentProcessingError(
            error,
            "global-ui-state:auth-change",
          );
        });
      },
    );

    const signal = this.signal;
    const unsubPageInteractions = pageInteractions.events.listen(
      (e: PageInteractionsEvent | RpcEvent) => {
        if (signal.aborted) return;
        const event = (
          e.type === "RPC_EVENT" ? e.args[0] : e
        ) as PageInteractionsEvent;

        if (event.type === "entityCreated" || event.type === "entityUpdated") {
          const appliedEntity = this.deps
            .getDashboardUrlImportController()
            .applySaveReplyEntitySnapshot(event.entity);
          this.deps.trackSavedContentProcessing(appliedEntity);
          this.deps.events.emitDetached({
            type: event.type,
            entity: appliedEntity,
          } as ExtUIEvent);
          return;
        }

        if (event.type === "contentEntitiesChanged") {
          void this.deps
            .applyContentEntityChanges(event.entityIds)
            .catch((error) =>
              this.deps.reportContentChangesError(error, "refresh-entities"),
            );
          return;
        }

        if (event.type === "contentEntitiesResyncRequired") {
          this.deps.resyncContentEntities();
          return;
        }

        if (event.type === "queuedSavesReplayed") {
          this.deps.emitSharedEvent({ type: "queuedSavesReplayed" });
          return;
        }

        if (
          event.type === "contentProcessingRealtimeReady" ||
          event.type === "contentProcessingRealtimeChanged"
        ) {
          const subscription = this.deps.getContentProcessingSubscription(
            event.subscriptionId,
          );
          if (subscription && subscription.jobId === event.jobId) {
            void this.deps.refreshContentProcessingStatus(subscription);
          }
          return;
        }

        if (event.type === "contentProcessingRealtimeError") {
          if (event.subscriptionId != null || event.jobId != null) {
            const subscription = this.deps.getContentProcessingSubscription(
              event.subscriptionId,
            );
            if (!subscription || subscription.jobId !== event.jobId) return;
          }
          this.deps.reportContentProcessingError(
            new Error(event.errorMessage),
            "content-processing-realtime",
          );
          this.deps.emitSharedEvent({
            type: "showError",
            errorCategory: "yellow",
            message: "The connection for save updates failed.",
          });
          return;
        }

        if (event.type !== "tagsStorageChanges") {
          return;
        }
        const nextTags: TagsGlobalLogicPluginState["tagEntities"] = {
          ...(this.deps.plugins.tags.state.tagEntities ?? {}),
        };

        event.changes.created.forEach((change) => {
          nextTags[change.id] = change.data;
        });
        event.changes.updated.forEach((change) => {
          nextTags[change.id] = change.data;
        });
        event.changes.deleted.forEach((change) => {
          delete nextTags[change.id];
        });
        this.deps.plugins.tags.replaceCachedTagEntities(nextTags);
      },
    );

    const unsubAiExecutions = aiExecutions.events.listen((event) => {
      if (event.type !== "executionEvent") {
        return;
      }
      const executionEvent = event.event;
      const stateChanges =
        executionEvent.type === "source_effect"
          ? executionEvent.effect
          : executionEvent.type === "tool_call_completed" ||
              executionEvent.type === "completed"
            ? executionEvent.result.stateChanges
            : undefined;
      if (!stateChanges) {
        return;
      }

      const signal = this.signal;
      void runCacheRead(
        this.refreshAgentRunStateChanges(executionEvent.id, stateChanges),
        signal,
      ).catch((error) => {
        if (signal.aborted) return;
        this.deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: `agent-state-refresh-failed:${executionEvent.executionId}:${executionEvent.id}`,
            errorClass: "yellow",
          },
        });
      });
    });

    const unsubImageSupport = imageSupport.events.listen(
      (e: ImageSupportEvent | RpcEvent) => {
        const event = (
          e.type === "RPC_EVENT" ? e.args[0] : e
        ) as ImageSupportEvent;

        if (event.type === "imageUploadProgress") {
          this.deps.events.emitDetached({
            type: "dashboardImageUploadProgress",
            tempId: event.progressEventId,
            progress: event.progress,
          } as ExtUIEvent);
          return;
        }

        if (event.type === "imageUploadProcessing") {
          this.deps.events.emitDetached({
            type: "dashboardImageUploadProcessing",
            tempId: event.progressEventId,
          } as ExtUIEvent);
          return;
        }

        if (event.type === "referenceImageUploadFailed") {
          if (this.state.contentEntities[event.imageId]) {
            this.deps.emitSharedEvent({
              type: "showError",
              errorCategory: event.willRetry ? "yellow" : "red",
              message: event.willRetry
                ? "Couldn’t upload the highlight image. Memex will retry on this device."
                : "Couldn’t upload the highlight image. The preview is available in this tab.",
            });
          }
          return;
        }

        if (event.type !== "entityCreated") {
          return;
        }

        this.deps.addContentEntitiesToCache([event.entity]);
        this.deps.events.emitDetached({
          type: "entityCreated",
          entity: event.entity as ContentEntity,
        } as ExtUIEvent);
      },
    );

    const unsubEvents = this.deps.events.listen((e) => {
      if (
        e.type === "searchViewModeChanged" &&
        this.state.searchViewMode !== e.viewMode
      ) {
        this.deps.setSharedState({ searchViewMode: e.viewMode });
      } else if (e.type === "showSaveNotification") {
        if (e.notificationType === "highlightTooltip") {
          this.deps.showSaveNotification({
            type: e.notificationType,
            status: e.status,
          });
        } else {
          this.deps.showSaveNotification({
            type: e.notificationType,
            status: e.status,
            saveRequest: e.saveRequest,
          });
        }
      } else if (e.type === "hideSaveNotification") {
        this.deps.hideSaveNotification();
      } else if (e.type === "openFullScreenOverlay") {
        this.deps.showFullScreenOverlay(
          e.overlayType,
          e.props,
          e.portalContainer,
        );
      } else if (e.type === "closeFullScreenOverlay") {
        this.deps.hideFullScreenOverlay();
      } else if (e.type === "dashboardPageSaveRequested") {
        void this.deps.savePage();
      } else if (e.type === "sidebarOpen") {
        this.revalidateAccountSettings();
      }
    });

    this.unsubscribeBgListeners = () => {
      unsubAuth();
      unsubPageInteractions();
      unsubAiExecutions();
      unsubImageSupport();
      unsubEvents();
    };
  }

  private applyAuthState(
    event: Extract<AuthBackgroundEvent, { type: "authStateChanged" }>,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const didAuthSessionChange =
        this.state.hasAuthSession !== event.hasAuthSession;
      const didUserIdentityChange =
        (this.state.user?.id ?? null) !== (event.user?.id ?? null);
      const didUserDocChange =
        JSON.stringify(this.state.user ?? null) !==
        JSON.stringify(event.user ?? null);

      if (!didAuthSessionChange && !didUserDocChange) {
        return;
      }

      const previousEntitlements = this.deps.getCurrentEntitlements();
      const isLoadAlreadyRunning = this.state.loadState === "running";
      this.deps.setUserState(event.user, event.hasAuthSession);
      if (didAuthSessionChange || didUserIdentityChange) {
        if (!isLoadAlreadyRunning) {
          yield* cacheRead(() => this.deps.refreshGlobalState({ force: true }));
        } else {
          void this.deps.plugins.onboarding.refreshForCurrentPage();
        }
      } else {
        this.deps.remindWhenCreditsRunLow(
          previousEntitlements,
          this.deps.getCurrentEntitlements(),
        );
        yield* cacheRead(() =>
          this.deps.plugins.settings.syncFromUserProfile(event.user),
        );
        void this.deps.plugins.onboarding.refreshForCurrentPage();
      }
    });
  }

  private refreshAgentRunStateChanges(
    eventId: string,
    changes: AiExecutionStateChanges,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const stateChanges = normalizeAgentRunStateChanges(changes);
      if (
        !stateChanges ||
        this.processedAgentStateChangeEventIds.has(eventId)
      ) {
        return;
      }

      if (this.processedAgentStateChangeEventIds.size >= 500) {
        const oldestEventId = this.processedAgentStateChangeEventIds
          .values()
          .next().value;
        if (oldestEventId) {
          this.processedAgentStateChangeEventIds.delete(oldestEventId);
        }
      }
      this.processedAgentStateChangeEventIds.add(eventId);
      const isSameAccount = trackAccount(() => this.state);
      const { contentEntityIds, tagEntityIds } = stateChanges;
      const { pageInteractions } = this.deps.bgModules;
      yield* Effect.all(
        [
          contentEntityIds?.length
            ? cacheRead(() =>
                pageInteractions.getContentEntities({
                  contentIds: contentEntityIds,
                }),
              )
            : Effect.succeed([]),
          tagEntityIds?.length
            ? cacheRead(() =>
                pageInteractions.getTagEntities({ tag_ids: tagEntityIds }),
              )
            : Effect.succeed([]),
        ],
        { concurrency: "unbounded" },
      ).pipe(
        Effect.tap(([contentEntities, tagEntities]) =>
          Effect.sync(() => {
            if (!isSameAccount()) return;
            this.deps.addContentEntitiesToCache(contentEntities);
            this.deps.plugins.tags.cacheTagEntities(tagEntities);
            for (const entity of contentEntities) {
              this.deps.emitSharedEvent({ type: "entityUpdated", entity });
            }
          }),
        ),
        // Also after an interruption, so that the event can run again.
        Effect.onError(() =>
          Effect.sync(() => {
            this.processedAgentStateChangeEventIds.delete(eventId);
          }),
        ),
      );
    });
  }

  private accountSettingsRevalidationPending = false;

  private revalidateAccountSettings() {
    if (
      this.signal.aborted ||
      !this.state.user ||
      this.accountSettingsRevalidationPending
    ) {
      return;
    }
    this.accountSettingsRevalidationPending = true;
    const signal = this.signal;
    void this.deps.bgModules.auth
      .getCurrentUser(false, { refreshIfStale: true })
      .catch((error: unknown) => {
        if (signal.aborted) return;
        this.deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "revalidate-account-settings",
            errorClass: "yellow",
          },
        });
      })
      .finally(() => {
        this.accountSettingsRevalidationPending = false;
      });
  }

  setupVisibilityListener() {
    this.unsubscribeVisibilityListener?.();
    const handleCheck = () => {
      if (this.deps.services.globalUIBrowser.isDocumentVisibleOrFocused()) {
        this.deps.checkExtensionValidity();
        this.revalidateAccountSettings();
      }
    };

    this.unsubscribeVisibilityListener =
      this.deps.services.globalUIBrowser.listenToVisibilityAndFocus(
        handleCheck,
      );
  }
}
