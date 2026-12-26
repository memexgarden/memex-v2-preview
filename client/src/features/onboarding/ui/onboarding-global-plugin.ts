import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { runTask } from "@app/common/features/core/logic/logic-task";

import { Effect } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { RpcEvent } from "@/features/web-extension-rpc/types";
import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";

import type { ExtUIEvent } from "@/features/core/live/ui/types";
import type {
  OnboardingContentType,
  OnboardingPathDoc,
  OnboardingSubstepId,
} from "@app/common/features/onboarding/types";
import {
  EXTENSION_ONBOARDING_STARTED_PROGRESS_ID,
  isOnboardingTutorialUrl,
} from "@app/common/features/core/utils/onboarding/onboarding-tutorial-urls";
import {
  doesUrlMatchGenericOnboardingContentType,
  isGenericOnboardingContentType,
  isOnboardingContentType,
} from "@app/common/features/core/utils/onboarding/onboarding-content-types";
import { isOnboardingOverlayHidden } from "@app/common/features/core/utils/onboarding/onboarding-path";
import { hasMemexExtensionInjection } from "@/features/core/utils/has-extension-injection";
import type {
  OnboardingBackgroundEvent,
  OnboardingBackgroundRemoteInterface,
} from "../logic/types";
import type { OnboardingGlobalLogicPluginState } from "../types";

type OnboardingPluginEvent = Extract<
  ExtUIEvent,
  | { type: "page_urlChanged" }
  | { type: "onboarding_completeSubsteps" }
  | { type: "entityCreated" }
  | { type: "entityUpdated" }
>;

type OnboardingRemote = Pick<
  OnboardingBackgroundRemoteInterface,
  "completeSubsteps" | "getCurrentOnboardingPath" | "trackContentSaved"
> & {
  events: {
    listen(
      listener: (event: OnboardingBackgroundEvent | RpcEvent) => void,
    ): () => void;
  };
};

export interface OnboardingGlobalLogicPluginDependencies {
  logger: LoggerServiceInterface;
  saveProgress(
    key: string,
    work: () => Effect.Effect<void, unknown>,
  ): Promise<boolean>;
  captureError(error: unknown, context: string): void;
  events: {
    listen(listener: (event: OnboardingPluginEvent) => void): () => void;
  };
  onboarding: OnboardingRemote;
  getCurrentUrl(): string;
  getCurrentUserId(): string | undefined;
  /**
   * The onboarding path in the signed-in user's profile, or undefined
   * before the profile has loaded.
   */
  getUserOnboardingPath(): OnboardingPathDoc | null | undefined;
  applyTrackedOnboardingPath(onboardingPath: OnboardingPathDoc | null): void;
}

export class OnboardingGlobalPlugin extends LogicPlugin<
  OnboardingGlobalLogicPluginDependencies,
  OnboardingGlobalLogicPluginState
> {
  private readonly refresh = new LatestRequest(() => this.signal);
  private unsubscribeUIEvents: (() => void) | null = null;
  private unsubscribeBackgroundEvents: (() => void) | null = null;
  private pathUserId: string | undefined;
  private currentPath: OnboardingPathDoc | null = null;
  private pollIntervalId: ReturnType<typeof setInterval> | null = null;

  applyViewerBridgeSnapshot(
    update: Partial<OnboardingGlobalLogicPluginState>,
  ): void {
    this.setState(update);
  }

  constructor(deps: OnboardingGlobalLogicPluginDependencies) {
    super({
      deps,
      initialState: {
        pollingState: "pristine",
        pollingError: null,
        refreshPathState: "pristine",
        refreshPathError: null,
        isActiveOnboardingPage: false,
        currentUrl: null,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    this.setState({
      refreshPathState: "pristine",
      refreshPathError: null,
      isActiveOnboardingPage: false,
    });
    this.unsubscribeUIEvents = this.listen(this.deps.events, (event) => {
      if (event.type === "page_urlChanged") {
        void this.syncForCurrentPage(event.url);
        return;
      }

      if (event.type === "onboarding_completeSubsteps") {
        void this.completeSubsteps(event.substepIds);
        return;
      }

      if (
        (event.type === "entityCreated" || event.type === "entityUpdated") &&
        isOnboardingContentType(event.entity.type)
      ) {
        if (this.state.isActiveOnboardingPage) {
          const contentType = event.entity.type;
          void this.submit({
            key: contentType,
            write: (expectedUserId) =>
              this.deps.onboarding.trackContentSaved({
                contentType,
                expectedUserId,
              }),
            message: "Failed to track saved onboarding content",
            contentType,
          });
        }
      }
    });

    this.unsubscribeBackgroundEvents = this.listen(
      this.deps.onboarding.events,
      (rpcEvent: OnboardingBackgroundEvent | RpcEvent) => {
        const event = (
          rpcEvent.type === "RPC_EVENT" ? rpcEvent.args[0] : rpcEvent
        ) as OnboardingBackgroundEvent;

        if (
          event.type === "onboardingPathChanged" &&
          (event.userId == null ||
            event.userId === this.deps.getCurrentUserId())
        ) {
          this.applyPath(event.onboardingPath);
        }
      },
    );
  }

  protected async onCleanup(): Promise<void> {
    this.unsubscribeUIEvents?.();
    this.unsubscribeUIEvents = null;
    this.unsubscribeBackgroundEvents?.();
    this.unsubscribeBackgroundEvents = null;
    this.stopPolling();
    this.currentPath = null;
  }

  /** Re-evaluates the current page after the signed-in user's onboarding state changed. */
  async refreshForCurrentPage(): Promise<void> {
    await this.syncForCurrentPage(this.deps.getCurrentUrl());
  }

  async completeSubsteps(
    substepIds: OnboardingSubstepId[],
  ): Promise<OnboardingPathDoc | null> {
    if (!this.state.isActiveOnboardingPage || substepIds.length === 0) {
      return null;
    }

    return this.submit({
      key: substepIds.join(","),
      write: (expectedUserId) =>
        this.deps.onboarding.completeSubsteps({ substepIds, expectedUserId }),
      message: "Failed to complete onboarding substeps",
    });
  }

  private async submit({
    key,
    write,
    message,
    contentType,
  }: {
    key: string;
    write: (
      expectedUserId: string | undefined,
    ) => Promise<OnboardingPathDoc | null>;
    message: string;
    contentType?: OnboardingContentType;
  }) {
    const signal = this.signal;
    const { getCurrentUserId } = this.deps;
    const userId = getCurrentUserId();
    const current = () => !signal.aborted && userId === getCurrentUserId();
    const work = Effect.gen({ self: this }, function* () {
      if (contentType) {
        const { applyOnboardingContentSavedEvent } = yield* loadFlow();
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: check the active account before applying an uninterruptible onboarding write.
        if (userId !== getCurrentUserId()) return null;
        if (
          current() &&
          this.currentPath &&
          this.state.isActiveOnboardingPage
        ) {
          this.applyPath(
            applyOnboardingContentSavedEvent({
              path: this.currentPath,
              contentType,
              now: new Date().toISOString(),
            }),
          );
        }
      }
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: check the active account before submitting an uninterruptible onboarding write.
      if (userId !== getCurrentUserId()) return null;
      const path = yield* Effect.tryPromise({
        try: () => write(userId),
        catch: (error) => error,
      });
      if (path && current()) this.applyPath(path);
      return path;
    });
    let saved: OnboardingPathDoc | null = null;
    await this.deps.saveProgress(userId + ":" + key, () =>
      work.pipe(
        Effect.map((path) => {
          saved = path;
        }),
        Effect.tapError((error) =>
          Effect.sync(() => this.report(error, message)),
        ),
        Effect.uninterruptible,
      ),
    );
    return saved;
  }

  private report(error: unknown, message: string) {
    this.deps.logger.error("Onboarding operation failed", {
      error,
      operation: message,
    });
    this.deps.captureError(error, message);
  }

  private async syncForCurrentPage(url: string): Promise<void> {
    if (this.signal.aborted) return;
    this.cancelRefresh();
    if (this.pathUserId !== this.deps.getCurrentUserId())
      this.currentPath = null;
    const nextUrl = url.trim();
    const isTutorialPage = isOnboardingTutorialUrl(nextUrl);

    this.setState({
      isActiveOnboardingPage: isTutorialPage && this.isStartedTutorial(),
      currentUrl: nextUrl.length > 0 ? nextUrl : null,
    });

    this.updatePolling();
    if (!isTutorialPage) {
      return;
    }

    // The profile carries the path, and path changes arrive as events.
    // Only an active extension tutorial can move on the server (it checks
    // for saved content), so any other path needs no second read.
    const userPath = this.deps.getUserOnboardingPath();
    if (userPath !== undefined && !isActiveExtensionTutorialPath(userPath)) {
      this.applyPath(userPath, { fromUserProfile: true });
      return;
    }

    await this.refreshPath();
  }

  private cancelRefresh() {
    this.refresh.cancel();
    if (this.state.refreshPathState === "running")
      this.setState({ refreshPathState: "pristine" });
  }

  private async refreshPath({ isPoll = false } = {}): Promise<void> {
    const owner = this.signal;
    const signal = this.refresh.start();
    if (signal.aborted) return;
    // Polls run every few seconds, so only the first failure is reported.
    const isReported = isPoll && this.state.refreshPathState === "error";
    const userId = this.deps.getCurrentUserId();
    this.setState({ refreshPathState: "running", refreshPathError: null });
    let path: OnboardingPathDoc | null = null;
    const outcome = await runTask({
      name: "refreshPath",
      signal,
      deps: this.deps,
      task: () =>
        Effect.tryPromise({
          try: () => this.deps.onboarding.getCurrentOnboardingPath(),
          catch: (error) => error,
        }).pipe(
          Effect.map((value) => {
            path = value;
          }),
        ),
    });
    if (owner.aborted || signal.aborted) return;
    if (
      userId !== this.deps.getCurrentUserId() ||
      outcome.kind === "interrupted"
    ) {
      this.cancelRefresh();
      return;
    }
    if (outcome.kind === "success") {
      this.setState({ refreshPathState: "success" });
      this.applyPath(path);
    } else {
      if (!isReported) {
        this.deps.logger.error("Failed to sync onboarding state", {
          error: outcome.error,
        });
        this.deps.captureError(
          outcome.error,
          "Failed to sync onboarding state",
        );
      }
      // The last path stays, so the tutorial and its polls go on.
      this.setState({
        refreshPathState: "error",
        refreshPathError: outcome.message,
      });
    }
  }

  private applyPath(
    path: OnboardingPathDoc | null,
    options: { fromUserProfile?: boolean } = {},
  ): void {
    if (this.signal.aborted) return;
    this.cancelRefresh();
    this.pathUserId = this.deps.getCurrentUserId();
    this.currentPath = path;
    this.setState({
      isActiveOnboardingPage:
        this.isStartedTutorial() &&
        isOnboardingTutorialUrl(this.state.currentUrl ?? ""),
    });
    if (!options.fromUserProfile) {
      this.deps.applyTrackedOnboardingPath(path);
    }
    this.updatePolling();
  }

  private isStartedTutorial(): boolean {
    return (
      this.currentPath != null &&
      this.currentPath.status === "in_progress" &&
      this.currentPath.progress[EXTENSION_ONBOARDING_STARTED_PROGRESS_ID] !=
        null &&
      this.currentPath.progress.questionnaire != null &&
      this.currentPath.progress.onboarding_complete == null &&
      !isOnboardingOverlayHidden(this.currentPath) &&
      hasMemexExtensionInjection()
    );
  }

  private updatePolling(): void {
    if (!this.state.isActiveOnboardingPage) {
      this.stopPolling();
      return;
    }
    void this.executeTask("polling", () =>
      loadFlow().pipe(
        Effect.map(({ resolveOnboardingState }) => {
          if (!this.state.isActiveOnboardingPage) return;
          const resolved =
            this.currentPath != null
              ? resolveOnboardingState({ path: this.currentPath })
              : null;
          const currentStep =
            resolved?.currentStepId != null
              ? resolved.steps[resolved.currentStepId]
              : null;
          const contentType = currentStep?.contentType;
          const shouldPoll =
            this.state.isActiveOnboardingPage &&
            contentType != null &&
            isGenericOnboardingContentType(contentType) &&
            doesUrlMatchGenericOnboardingContentType({
              url: this.state.currentUrl ?? "",
              contentType,
            });
          if (!shouldPoll) {
            this.stopPolling();
            return;
          }
          if (this.pollIntervalId == null) {
            this.pollIntervalId = setInterval(() => {
              if (this.state.refreshPathState !== "running")
                void this.refreshPath({ isPoll: true });
            }, 3000);
          }
        }),
        Effect.tapError((error) =>
          Effect.sync(() =>
            this.report(error, "Failed to load onboarding steps"),
          ),
        ),
      ),
    );
  }

  private stopPolling(): void {
    if (this.pollIntervalId != null) {
      clearInterval(this.pollIntervalId);
      this.pollIntervalId = null;
    }
  }
}

/** Mirrors the paths the background's getCurrentOnboardingPath can advance. */
function isActiveExtensionTutorialPath(
  path: OnboardingPathDoc | null,
): boolean {
  return (
    path != null &&
    path.status === "in_progress" &&
    path.progress.onboarding_complete == null &&
    path.progress.questionnaire != null &&
    path.progress[EXTENSION_ONBOARDING_STARTED_PROGRESS_ID] != null
  );
}

function loadFlow() {
  return Effect.tryPromise({
    try: () =>
      import("@app/common/features/core/utils/onboarding/onboarding-flow"),
    catch: (error) => error,
  });
}
