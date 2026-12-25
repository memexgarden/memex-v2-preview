import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import type {
  ContentEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import type {
  ExtUIEvent,
  FeedSaveNotificationRequest,
} from "@/features/core/live/ui/types";
import {
  getTotalUsageBalanceMicros as getEntitlementTotalUsageBalanceMicros,
  usageMicrosToCredits,
} from "@app/common/features/core/utils/billing/usage-balance";
import { LOW_CREDIT_REMINDER_THRESHOLDS_MICROS } from "@app/common/features/core/utils/billing/content-save-prices";
import type {
  SaveNotificationState,
  SaveNotificationTagPickerState,
} from "../types";
import { trackAccount } from "@/features/core/utils/track-account";
import { failOnThrow } from "../utils/fail-on-throw";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUISaveNotificationControllerDeps = Pick<
  GlobalUIPartDeps,
  | "addContentEntitiesToCache"
  | "bgModules"
  | "closedViewUpdates"
  | "emitSharedEvent"
  | "events"
  | "getSignal"
  | "getState"
  | "plugins"
  | "reportContentProcessingError"
  | "requestUpgradeFlow"
  | "setSharedState"
  | "trackContentProcessing"
>;

type SaveNotificationParams = Exclude<
  SaveNotificationState,
  { type: "lowCredits" }
>;

interface FeedSaveRequestContext {
  /** The account that saved the post. Only this account gets its tags. */
  userId: string | undefined;
  isSameAccount: () => boolean;
  request: FeedSaveNotificationRequest;
  status: "saving" | "success" | "error";
  confirmedTagIds: Set<string>;
  tagSelections: Map<string, { tag: TagEntity; selected: boolean }>;
  flushing: boolean;
}

/**
 * The save notification toast, its timers and its tag picker for
 * BaseGlobalUILogic. The Logic owns the state; this part changes it through
 * its host.
 */
export class GlobalUISaveNotificationController {
  constructor(private readonly deps: GlobalUISaveNotificationControllerDeps) {}

  private get state() {
    return this.deps.getState();
  }

  private get signal() {
    return this.deps.getSignal();
  }

  private saveNotificationHideTimeout: ReturnType<typeof setTimeout> | null =
    null;
  private saveNotificationCloseTimeout: ReturnType<typeof setTimeout> | null =
    null;
  private saveNotificationRemainingMs: number | null = null;
  private saveNotificationTimerStartedAt: number | null = null;
  private saveNotificationHovered = false;
  private saveNotificationFocused = false;
  private readonly feedSaveRequests = new Map<string, FeedSaveRequestContext>();

  // Shown once each time the balance drops past a reminder threshold.
  remindWhenCreditsRunLow(
    previousEntitlements: UsageEntitlement | null,
    nextEntitlements: UsageEntitlement | null,
  ): void {
    if (!previousEntitlements || !nextEntitlements) {
      return;
    }

    const previousMicros =
      getEntitlementTotalUsageBalanceMicros(previousEntitlements);
    const nextMicros = getEntitlementTotalUsageBalanceMicros(nextEntitlements);
    const crossedThreshold = LOW_CREDIT_REMINDER_THRESHOLDS_MICROS.some(
      (thresholdMicros) =>
        previousMicros > thresholdMicros && nextMicros <= thresholdMicros,
    );
    if (!crossedThreshold) {
      return;
    }

    this.clearSaveNotificationTimers();
    this.deps.setSharedState({
      saveNotification: {
        type: "lowCredits",
        status: "reminder",
        creditsLeft: usageMicrosToCredits(nextMicros),
        closing: false,
      },
    });
    this.saveNotificationHideTimeout = setTimeout(() => {
      this.hideSaveNotification();
    }, 8000);
  }

  /** Stops the notification timers and releases the save requests. */
  cleanUp(): void {
    this.clearSaveNotificationTimers();
    for (const requestId of this.feedSaveRequests.keys()) {
      this.releaseFeedSaveRequest(requestId);
    }
  }

  private clearSaveNotificationTimers(): void {
    if (this.saveNotificationHideTimeout != null) {
      clearTimeout(this.saveNotificationHideTimeout);
      this.saveNotificationHideTimeout = null;
    }

    if (this.saveNotificationCloseTimeout != null) {
      clearTimeout(this.saveNotificationCloseTimeout);
      this.saveNotificationCloseTimeout = null;
    }
    this.saveNotificationRemainingMs = null;
    this.saveNotificationTimerStartedAt = null;
  }

  showSaveNotification = (params: SaveNotificationParams): void => {
    const previousRequestId =
      this.state.saveNotification &&
      "saveRequest" in this.state.saveNotification
        ? this.state.saveNotification.saveRequest?.id
        : undefined;
    const saveRequest =
      "saveRequest" in params ? params.saveRequest : undefined;
    if (saveRequest && params.type !== "highlightTooltip") {
      if (params.status === "saving") {
        this.feedSaveRequests.set(saveRequest.id, {
          userId: this.state.user?.id,
          isSameAccount: trackAccount(() => this.state),
          request: saveRequest,
          status: "saving",
          confirmedTagIds: new Set(),
          tagSelections: new Map(),
          flushing: false,
        });
      } else {
        const context = this.feedSaveRequests.get(saveRequest.id);
        if (!context) {
          return;
        }
        if (!context.isSameAccount()) {
          this.dropFeedSaveRequest(saveRequest.id);
          return;
        }
        context.status = params.status;
        context.request = saveRequest;
        if (params.status === "success" && saveRequest.entity) {
          context.confirmedTagIds = new Set(saveRequest.entity.tag_ids ?? []);
          this.deps.addContentEntitiesToCache([saveRequest.entity]);
          void runBoundaryEffect(this.flushFeedSaveTagSelections(context));
        } else if (
          params.status === "success" &&
          saveRequest.processingRequestId
        ) {
          const notificationType = params.type;
          this.deps.trackContentProcessing(
            {
              jobId: saveRequest.processingRequestId,
              entityId: saveRequest.id,
              contentEntityId: saveRequest.id,
            },
            {
              settled: false,
              onSaved: async (entity) => {
                this.deps.addContentEntitiesToCache([entity]);
                this.deps.emitSharedEvent({
                  type: "entityUpdated",
                  entity,
                });
                this.showSaveNotification({
                  type: notificationType,
                  status: "success",
                  saveRequest: { ...saveRequest, entity },
                });
                return entity;
              },
              onFailed: async (error) => {
                this.showSaveNotification({
                  type: notificationType,
                  status: "error",
                  saveRequest,
                });
                this.deps.reportContentProcessingError(
                  error,
                  "feed-save-receipt-processing",
                );
                this.deps.emitSharedEvent({
                  type: "showError",
                  errorCategory: "red",
                  message: `Could not save content: ${
                    error instanceof Error ? error.message : String(error)
                  }`,
                });
              },
            },
          );
        } else if (params.status === "error") {
          context.tagSelections.clear();
          if (
            this.state.saveNotificationTagPicker?.requestId === saveRequest.id
          ) {
            this.closeSaveNotificationTagPicker();
          }
        }
        this.syncSaveNotificationTagPicker(context);

        // Settling an older or dismissed save must not replace a newer toast.
        if (
          previousRequestId !== saveRequest.id ||
          this.state.saveNotification?.closing
        ) {
          this.releaseFeedSaveRequest(saveRequest.id);
          return;
        }
      }
    }

    this.clearSaveNotificationTimers();
    const saveNotification: SaveNotificationState =
      params.type === "highlightTooltip"
        ? {
            type: params.type,
            status: params.status,
            closing: false,
          }
        : {
            type: params.type,
            status: params.status,
            saveRequest,
            closing: false,
          };

    this.deps.setSharedState({
      saveNotification,
    });
    if (previousRequestId && previousRequestId !== saveRequest?.id) {
      this.releaseFeedSaveRequest(previousRequestId);
    }

    if (params.status === "saving") {
      return;
    }

    if (params.status === "error") {
      return;
    }

    if (saveRequest) {
      this.saveNotificationRemainingMs = 5000;
      this.updateSaveNotificationTimer();
    } else {
      this.saveNotificationHideTimeout = setTimeout(() => {
        this.hideSaveNotification();
      }, 2000);
    }
  };

  /** The next account sees neither the post nor the toast of this one. */
  private dropFeedSaveRequest(requestId: string): void {
    this.feedSaveRequests.delete(requestId);
    if (this.state.saveNotificationTagPicker?.requestId === requestId) {
      this.closeSaveNotificationTagPicker();
    }
    const notification = this.state.saveNotification;
    if (
      notification &&
      "saveRequest" in notification &&
      notification.saveRequest?.id === requestId
    ) {
      this.hideSaveNotification();
    }
  }

  setSaveNotificationInteraction = (
    kind: "hover" | "focus",
    active: boolean,
  ): void => {
    if (kind === "hover") {
      this.saveNotificationHovered = active;
    } else {
      this.saveNotificationFocused = active;
    }
    this.updateSaveNotificationTimer();
  };

  private updateSaveNotificationTimer(): void {
    const notification = this.state.saveNotification;
    if (
      !notification ||
      !("saveRequest" in notification) ||
      !notification.saveRequest ||
      notification.status !== "success" ||
      notification.closing ||
      this.saveNotificationRemainingMs == null
    ) {
      return;
    }

    const paused =
      this.saveNotificationHovered ||
      this.saveNotificationFocused ||
      this.state.saveNotificationTagPicker != null;
    if (paused) {
      if (this.saveNotificationHideTimeout != null) {
        clearTimeout(this.saveNotificationHideTimeout);
        this.saveNotificationHideTimeout = null;
        this.saveNotificationRemainingMs = Math.max(
          0,
          this.saveNotificationRemainingMs -
            (Date.now() - (this.saveNotificationTimerStartedAt ?? Date.now())),
        );
        this.saveNotificationTimerStartedAt = null;
      }
      return;
    }

    if (this.saveNotificationHideTimeout == null) {
      this.saveNotificationTimerStartedAt = Date.now();
      this.saveNotificationHideTimeout = setTimeout(() => {
        this.saveNotificationHideTimeout = null;
        this.hideSaveNotification();
      }, this.saveNotificationRemainingMs);
    }
  }

  openSaveNotificationTagPicker = (): boolean => {
    const notification = this.state.saveNotification;
    if (
      !notification ||
      !("saveRequest" in notification) ||
      !notification.saveRequest ||
      notification.closing ||
      notification.status === "error"
    ) {
      return false;
    }
    const context = this.feedSaveRequests.get(notification.saveRequest.id);
    if (!context || context.status === "error") {
      return false;
    }
    const previousRequestId = this.state.saveNotificationTagPicker?.requestId;
    this.deps.setSharedState({
      saveNotificationTagPicker: this.buildSaveNotificationTagPicker(context),
    });
    if (previousRequestId && previousRequestId !== context.request.id) {
      this.releaseFeedSaveRequest(previousRequestId);
    }
    this.updateSaveNotificationTimer();
    return true;
  };

  closeSaveNotificationTagPicker = (): void => {
    const requestId = this.state.saveNotificationTagPicker?.requestId;
    this.deps.setSharedState({ saveNotificationTagPicker: undefined });
    this.updateSaveNotificationTimer();
    if (requestId) {
      this.releaseFeedSaveRequest(requestId);
    }
  };

  selectSaveNotificationTag = (tag: TagEntity): void => {
    const requestId = this.state.saveNotificationTagPicker?.requestId;
    const context = requestId
      ? this.feedSaveRequests.get(requestId)
      : undefined;
    if (!context || context.status === "error") {
      return;
    }
    const selectedTagIds = this.getFeedSaveSelectedTagIds(context);
    context.tagSelections.set(tag.id, {
      tag,
      selected: !selectedTagIds.has(tag.id),
    });
    this.syncSaveNotificationTagPicker(context);
    void runBoundaryEffect(this.flushFeedSaveTagSelections(context));
  };

  private getFeedSaveSelectedTagIds(context: FeedSaveRequestContext) {
    const selectedTagIds = new Set(context.confirmedTagIds);
    for (const { tag, selected } of context.tagSelections.values()) {
      if (selected) {
        selectedTagIds.add(tag.id);
      } else {
        selectedTagIds.delete(tag.id);
      }
    }
    return selectedTagIds;
  }

  private buildSaveNotificationTagPicker(
    context: FeedSaveRequestContext,
  ): SaveNotificationTagPickerState {
    return {
      requestId: context.request.id,
      selectedTagIds: [...this.getFeedSaveSelectedTagIds(context)],
      pendingTagIds: [...context.tagSelections.values()]
        .filter(
          ({ tag, selected }) =>
            selected !== context.confirmedTagIds.has(tag.id),
        )
        .map(({ tag }) => tag.id),
      saving: context.status === "saving",
    };
  }

  private syncSaveNotificationTagPicker(context: FeedSaveRequestContext) {
    if (
      this.state.saveNotificationTagPicker?.requestId === context.request.id
    ) {
      this.deps.setSharedState({
        saveNotificationTagPicker: this.buildSaveNotificationTagPicker(context),
      });
    }
  }

  /** Writes the tag choices one after the other until all are confirmed. */
  private flushFeedSaveTagSelections(
    context: FeedSaveRequestContext,
  ): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      const entity = context.request.entity;
      if (context.status !== "success" || !entity || context.flushing) {
        return;
      }
      context.flushing = true;
      const { isSameAccount } = context;
      const isCurrent = () =>
        isSameAccount() &&
        this.feedSaveRequests.get(context.request.id) === context;
      yield* Effect.gen({ self: this }, function* () {
        while (isCurrent()) {
          const selection = [...context.tagSelections.values()].find(
            ({ tag, selected }) =>
              selected !== context.confirmedTagIds.has(tag.id),
          );
          if (!selection) {
            break;
          }
          const { tag, selected } = selection;
          yield* failOnThrow(
            Effect.gen({ self: this }, function* () {
              yield* this.writeFeedSaveTag({ context, entity, tag, selected });
              if (!isCurrent()) return;
              if (selected) {
                context.confirmedTagIds.add(tag.id);
              } else {
                context.confirmedTagIds.delete(tag.id);
              }
              this.deps.closedViewUpdates.apply(() => {
                if (selected) {
                  this.deps.plugins.tags.applyTagToContentEntityCache({
                    contentId: entity.id,
                    tagId: tag.id,
                    tagEntity: tag,
                  });
                } else {
                  this.deps.plugins.tags.removeTagFromContentEntityCache({
                    contentId: entity.id,
                    tagId: tag.id,
                  });
                }
              });
            }),
          ).pipe(
            Effect.catch((error) =>
              Effect.sync(() => {
                this.deps.reportContentProcessingError(error, "feed-save-tag");
                if (context.tagSelections.get(tag.id)?.selected === selected) {
                  context.tagSelections.delete(tag.id);
                }
                if (!isSameAccount()) return;
                this.deps.events.emitDetached({
                  type: "showError",
                  errorCategory: "red",
                  message:
                    "Error updating tag on saved post: " +
                    (error instanceof Error ? error.message : String(error)),
                } as ExtUIEvent);
              }),
            ),
          );
          if (isCurrent()) this.syncSaveNotificationTagPicker(context);
        }
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            context.flushing = false;
            this.releaseFeedSaveRequest(context.request.id);
          }),
        ),
      );
    }).pipe(Effect.uninterruptible);
  }

  private writeFeedSaveTag({
    context,
    entity,
    tag,
    selected,
  }: {
    context: FeedSaveRequestContext;
    entity: ContentEntity;
    tag: TagEntity;
    selected: boolean;
  }): Effect.Effect<void, unknown> {
    const { pageInteractions } = this.deps.bgModules;
    return Effect.tryPromise({
      try: async () => {
        if (selected) {
          await pageInteractions.addTagRelationship({
            contentEntityId: entity.id,
            savedId: entity.id,
            url: context.request.url,
            externalId: entity.external_id,
            contentType: entity.type,
            tagId: tag.id,
            name: tag.name,
            startSaveIfMissing: false,
            expectedUserId: context.userId,
          });
        } else {
          await pageInteractions.removeTagFromContentEntity({
            contentId: entity.id,
            tagId: tag.id,
            expectedUserId: context.userId,
          });
        }
      },
      catch: (error) => error,
    });
  }

  private releaseFeedSaveRequest(requestId: string): void {
    const context = this.feedSaveRequests.get(requestId);
    const notification = this.state.saveNotification;
    if (
      !context ||
      context.status === "saving" ||
      (context.status === "success" &&
        context.request.processingRequestId != null &&
        !context.request.entity) ||
      context.flushing ||
      (!this.signal.aborted &&
        (this.state.saveNotificationTagPicker?.requestId === requestId ||
          (notification &&
            "saveRequest" in notification &&
            notification.saveRequest?.id === requestId)))
    ) {
      return;
    }
    this.feedSaveRequests.delete(requestId);
  }

  openAddCreditsFromReminder = (): void => {
    this.hideSaveNotification();
    void this.deps.requestUpgradeFlow({ source: "low-credits-reminder" });
  };

  hideSaveNotification = (): void => {
    if (!this.state.saveNotification) {
      return;
    }

    if (this.state.saveNotification.closing) {
      return;
    }

    if (this.saveNotificationHideTimeout != null) {
      clearTimeout(this.saveNotificationHideTimeout);
      this.saveNotificationHideTimeout = null;
    }
    this.saveNotificationRemainingMs = null;
    this.saveNotificationTimerStartedAt = null;
    this.saveNotificationHovered = false;
    this.saveNotificationFocused = false;

    const requestId =
      "saveRequest" in this.state.saveNotification
        ? this.state.saveNotification.saveRequest?.id
        : undefined;

    this.deps.setSharedState({
      saveNotification: {
        ...this.state.saveNotification,
        closing: true,
      },
    });

    this.saveNotificationCloseTimeout = setTimeout(() => {
      this.saveNotificationCloseTimeout = null;
      this.deps.setSharedState({
        saveNotification: undefined,
      });
      if (requestId) {
        this.releaseFeedSaveRequest(requestId);
      }
    }, 220);
  };
}
