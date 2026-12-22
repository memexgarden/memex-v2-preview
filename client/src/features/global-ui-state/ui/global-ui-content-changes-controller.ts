import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUIContentChangesControllerDeps = Pick<
  GlobalUIPartDeps,
  | "bgModules"
  | "getSignal"
  | "getState"
  | "services"
  | "shouldSubscribeToContentChanges"
>;

const CONTENT_CHANGES_HIDDEN_GRACE_MS = 30_000;
const CONTENT_CHANGES_IDLE_MS = 5 * 60_000;
const CONTENT_CHANGES_IDLE_RESET_THROTTLE_MS = 10_000;

/**
 * Holds the content-changes Realtime subscription of the signed-in user. It
 * pauses the subscription while the tab stays hidden or the user is idle,
 * and subscribes again on activity.
 */
export class GlobalUIContentChangesController {
  constructor(private readonly deps: GlobalUIContentChangesControllerDeps) {}

  private get state() {
    return this.deps.getState();
  }

  private get signal() {
    return this.deps.getSignal();
  }

  private contentChangesSubscriptionId: string | null = null;
  private contentChangesSubscriptionUserId: string | null = null;
  private contentChangesHideTimer: ReturnType<typeof setTimeout> | null = null;
  private contentChangesIdleTimer: ReturnType<typeof setTimeout> | null = null;
  private contentChangesIdleTimerResetAt = 0;
  private contentChangesPausedWhileHidden = false;
  private contentChangesPausedWhileIdle = false;
  private unsubscribeContentChangesListeners: (() => void) | null = null;

  /**
   * Re-evaluates whether this tab should hold a content-changes Realtime
   * subscription based on auth state, subclass gating, tab visibility, and
   * user activity.
   */
  refreshContentChangesSubscription = (): void => {
    const userId = this.state.user?.id?.trim() || null;
    if (!userId || this.signal.aborted) {
      this.teardownContentChangesSubscription();
      return;
    }

    this.setupContentChangesListeners();

    if (!this.deps.shouldSubscribeToContentChanges()) {
      this.unsubscribeContentChanges();
      this.clearContentChangesTimers();
      this.contentChangesPausedWhileIdle = false;
      return;
    }

    if (
      this.contentChangesSubscriptionId &&
      this.contentChangesSubscriptionUserId !== userId
    ) {
      this.unsubscribeContentChanges();
    }

    if (
      this.contentChangesPausedWhileHidden ||
      this.contentChangesPausedWhileIdle
    ) {
      this.unsubscribeContentChanges();
      this.clearContentChangesTimers();
      return;
    }

    if (this.isDocumentHidden()) {
      this.clearContentChangesIdleTimer();
      if (this.contentChangesSubscriptionId) {
        this.scheduleContentChangesHideTimer();
      } else {
        this.contentChangesPausedWhileHidden = true;
        this.clearContentChangesHideTimer();
      }
      return;
    }

    this.clearContentChangesHideTimer();
    if (!this.contentChangesIdleTimer) {
      this.resetContentChangesIdleTimer();
    }

    if (this.contentChangesSubscriptionId) {
      return;
    }

    const subscriptionId = generateUUID();
    this.contentChangesSubscriptionId = subscriptionId;
    this.contentChangesSubscriptionUserId = userId;
    this.resetContentChangesIdleTimer();
    void this.deps.bgModules.pageInteractions
      .subscribeToContentChanges({ subscriptionId })
      .catch((error) => {
        if (this.contentChangesSubscriptionId === subscriptionId) {
          this.contentChangesSubscriptionId = null;
          this.contentChangesSubscriptionUserId = null;
          this.clearContentChangesTimers();
        }
        this.reportContentChangesError(error, "subscribe");
      });
  };

  /**
   * Follows the signed-in user's content changes from the database, so a
   * change made on another touchpoint or by the server shows here.
   */
  syncContentChangesSubscription(userId: string | null): void {
    this.teardownContentChangesSubscription();
    if (!userId || this.signal.aborted) {
      return;
    }
    this.refreshContentChangesSubscription();
  }

  private isDocumentHidden(): boolean {
    return this.deps.services.globalUIBrowser.isDocumentHidden();
  }

  private setupContentChangesListeners(): void {
    if (
      this.unsubscribeContentChangesListeners ||
      !this.deps.services.globalUIBrowser.hasDocument()
    ) {
      return;
    }

    const handleVisibilityChange = () => {
      if (this.signal.aborted) {
        return;
      }
      if (this.isDocumentHidden()) {
        this.clearContentChangesIdleTimer();
        if (this.contentChangesSubscriptionId) {
          this.scheduleContentChangesHideTimer();
        } else {
          this.contentChangesPausedWhileHidden = true;
          this.clearContentChangesHideTimer();
        }
        return;
      }

      this.clearContentChangesHideTimer();
      this.contentChangesPausedWhileHidden = false;
      this.contentChangesPausedWhileIdle = false;
      this.refreshContentChangesSubscription();
      if (this.contentChangesSubscriptionId) {
        this.resetContentChangesIdleTimer();
      }
    };

    const handleUserActivity = () => {
      if (this.signal.aborted || this.isDocumentHidden()) {
        return;
      }
      if (this.contentChangesPausedWhileIdle) {
        this.contentChangesPausedWhileIdle = false;
        this.refreshContentChangesSubscription();
        return;
      }
      if (this.contentChangesSubscriptionId) {
        const now = Date.now();
        if (
          this.contentChangesIdleTimer != null &&
          now >= this.contentChangesIdleTimerResetAt &&
          now - this.contentChangesIdleTimerResetAt <
            CONTENT_CHANGES_IDLE_RESET_THROTTLE_MS
        ) {
          return;
        }
        this.resetContentChangesIdleTimer();
      }
    };

    this.unsubscribeContentChangesListeners =
      this.deps.services.globalUIBrowser.listenToContentChangesActivity({
        onVisibilityChange: handleVisibilityChange,
        onUserActivity: handleUserActivity,
      });
  }

  private scheduleContentChangesHideTimer(): void {
    if (this.contentChangesHideTimer || this.contentChangesPausedWhileHidden) {
      return;
    }
    this.contentChangesHideTimer = setTimeout(() => {
      this.contentChangesHideTimer = null;
      if (this.signal.aborted || !this.isDocumentHidden()) {
        return;
      }
      this.contentChangesPausedWhileHidden = true;
      this.unsubscribeContentChanges();
    }, CONTENT_CHANGES_HIDDEN_GRACE_MS);
  }

  private clearContentChangesHideTimer(): void {
    if (!this.contentChangesHideTimer) {
      return;
    }
    clearTimeout(this.contentChangesHideTimer);
    this.contentChangesHideTimer = null;
  }

  private resetContentChangesIdleTimer(): void {
    this.clearContentChangesIdleTimer();
    if (this.signal.aborted || this.isDocumentHidden()) {
      return;
    }
    this.contentChangesIdleTimerResetAt = Date.now();
    this.contentChangesIdleTimer = setTimeout(() => {
      this.contentChangesIdleTimer = null;
      this.contentChangesIdleTimerResetAt = 0;
      if (this.signal.aborted || this.isDocumentHidden()) {
        return;
      }
      this.contentChangesPausedWhileIdle = true;
      this.unsubscribeContentChanges();
    }, CONTENT_CHANGES_IDLE_MS);
  }

  private clearContentChangesIdleTimer(): void {
    this.contentChangesIdleTimerResetAt = 0;
    if (!this.contentChangesIdleTimer) {
      return;
    }
    clearTimeout(this.contentChangesIdleTimer);
    this.contentChangesIdleTimer = null;
  }

  private clearContentChangesTimers(): void {
    this.clearContentChangesHideTimer();
    this.clearContentChangesIdleTimer();
  }

  private unsubscribeContentChanges(): void {
    const previousSubscriptionId = this.contentChangesSubscriptionId;
    this.contentChangesSubscriptionId = null;
    this.contentChangesSubscriptionUserId = null;
    if (!previousSubscriptionId) {
      return;
    }
    void this.deps.bgModules.pageInteractions
      .unsubscribeFromContentChanges({
        subscriptionId: previousSubscriptionId,
      })
      .catch((error) => this.reportContentChangesError(error, "unsubscribe"));
  }

  /** Stops the content changes subscription on cleanup. */
  cleanUp(): void {
    this.teardownContentChangesSubscription();
  }

  private teardownContentChangesSubscription(): void {
    this.unsubscribeContentChanges();
    this.clearContentChangesTimers();
    this.unsubscribeContentChangesListeners?.();
    this.unsubscribeContentChangesListeners = null;
    this.contentChangesPausedWhileHidden = false;
    this.contentChangesPausedWhileIdle = false;
  }

  reportContentChangesError(error: unknown, step: string): void {
    this.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: `content-changes:${step}`,
        errorClass: "yellow",
      },
    });
  }
}
