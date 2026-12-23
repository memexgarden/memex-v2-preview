import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  OnboardingPathDoc,
  OnboardingResolvedStep,
  OnboardingStepId,
} from "@app/common/features/onboarding/types";
import {
  completeOnboardingStep,
  finishOnboarding,
  getNextOnboardingStepId,
  hideOnboardingOverlay,
  resumeOnboarding,
} from "@app/common/features/core/utils/onboarding/onboarding-flow";
import {
  isOnboardingYoutubeUrl,
  ONBOARDING_DASHBOARD_SEARCH_URL,
} from "@app/common/features/core/utils/onboarding/onboarding-tutorial-urls";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import {
  areSameCardAnchors,
  getOverlayCardAnchors,
} from "../utils/card-anchor-position";
import {
  hasPathChanged,
  hasPersistedPauseChanged,
} from "../utils/onboarding-path-changes";
import {
  doesCurrentPageMatchTutorialUrl,
  getGetStartedSection,
  getTutorialStepNavigationUrl,
  getViewedSubstepIndex,
  isTutorialStepId,
  ONBOARDING_RUNTIME,
  type TutorialStepId,
} from "../utils/tutorial-pages";
import {
  createResumeOverlayState,
  type ResumeOverlayLogicState,
} from "./resume-overlay-state";

const ACTIVATION_INTRO_EXIT_DURATION_MS = 180;

export interface ResumeOverlayLogicDependencies {
  context: ExtUIContextType;
  browserWindow: Window | null;
  currentHref: string;
  path: OnboardingPathDoc | null;
  isActivationIntroContext: boolean;
  hasNoActionableTutorialSteps: boolean;
}

const ANCHOR_LOOKUP_INTERVAL_MS = 500;

export class ResumeOverlayLogic extends Logic<
  Record<never, never> & {
    initialInputs: ResumeOverlayLogicDependencies;
  },
  ResumeOverlayLogicState
> {
  private activationIntroTimeoutId: number | null = null;
  private anchorLookupIntervalId: number | null = null;

  constructor(
    deps: Record<never, never> & {
      initialInputs: ResumeOverlayLogicDependencies;
    },
  ) {
    const props = deps.initialInputs;
    super({
      deps,
      initialState: createResumeOverlayState(props.isActivationIntroContext),
    });
  }

  setCloseButtonElement = (
    closeButtonElement: HTMLButtonElement | null,
  ): void => {
    this.setState({ closeButtonElement });
  };

  protected async onInitialize(): Promise<void> {
    this.refreshOverlay();
  }

  protected onInputsChange(oldDeps: ResumeOverlayLogicDependencies): void {
    const newDeps = this.currentInputs;
    if (
      oldDeps.currentHref === newDeps.currentHref &&
      oldDeps.path === newDeps.path &&
      oldDeps.isActivationIntroContext === newDeps.isActivationIntroContext &&
      oldDeps.hasNoActionableTutorialSteps ===
        newDeps.hasNoActionableTutorialSteps
    ) {
      return;
    }
    const currentHrefChanged = oldDeps.currentHref !== newDeps.currentHref;
    const pathChanged = hasPathChanged(oldDeps.path, newDeps.path);
    const activationContextChanged =
      oldDeps.isActivationIntroContext !== newDeps.isActivationIntroContext;
    const noActionableStepsChanged =
      oldDeps.hasNoActionableTutorialSteps !==
      newDeps.hasNoActionableTutorialSteps;

    if (currentHrefChanged) {
      this.setState({
        preferredStepId: null,
        viewedSearchSubstepIndex: null,
      });
    }
    if (hasPersistedPauseChanged(oldDeps.path, newDeps.path)) {
      this.setState({ pausedOverride: null });
    }

    if (
      currentHrefChanged ||
      pathChanged ||
      activationContextChanged ||
      noActionableStepsChanged
    ) {
      this.refreshOverlay();
    }
  }

  private refreshOverlay(): void {
    this.syncActivationIntroSequence();
    this.startAnchorLookup();
  }

  private disconnect(): void {
    if (this.activationIntroTimeoutId != null) {
      this.getBrowserWindow().clearTimeout(this.activationIntroTimeoutId);
      this.activationIntroTimeoutId = null;
    }
    if (this.anchorLookupIntervalId != null) {
      this.getBrowserWindow().clearInterval(this.anchorLookupIntervalId);
      this.anchorLookupIntervalId = null;
    }
  }

  protected async onCleanup(): Promise<void> {
    this.disconnect();
  }

  get isYoutubeOnboardingPage(): boolean {
    return isOnboardingYoutubeUrl(this.currentInputs.currentHref);
  }

  get isDashboardSearchPage(): boolean {
    return doesCurrentPageMatchTutorialUrl({
      currentHref: this.currentInputs.currentHref,
      tutorialUrl: ONBOARDING_DASHBOARD_SEARCH_URL,
    });
  }

  // The anchor elements mount after the overlay. Check their positions
  // every 500 ms until cleanup.
  private startAnchorLookup(): void {
    const browserWindow = this.currentInputs.browserWindow;
    if (
      browserWindow == null ||
      (!this.isYoutubeOnboardingPage && !this.isDashboardSearchPage) ||
      this.anchorLookupIntervalId != null
    ) {
      return;
    }
    const syncAnchors = () => {
      const anchors = getOverlayCardAnchors({
        browserWindow,
        isYoutubeOnboardingPage: this.isYoutubeOnboardingPage,
        isDashboardSearchPage: this.isDashboardSearchPage,
      });
      if (!areSameCardAnchors(anchors, this.state)) {
        this.setState(anchors);
      }
    };
    syncAnchors();
    this.anchorLookupIntervalId = browserWindow.setInterval(
      syncAnchors,
      ANCHOR_LOOKUP_INTERVAL_MS,
    );
  }

  toggleCloseMenu = (): void => {
    this.setState({ isCloseMenuOpen: !this.state.isCloseMenuOpen });
  };

  closeCloseMenu = (): void => {
    this.setState({ isCloseMenuOpen: false });
  };

  pause = async (path: OnboardingPathDoc | null): Promise<void> => {
    this.closeCloseMenu();
    if (path == null) {
      return;
    }

    return this.setPaused(path, true);
  };

  continue = (params: {
    path: OnboardingPathDoc | null;
    isPersistedPaused: boolean;
    currentStepId: TutorialStepId | null;
  }): Promise<void> => {
    if (params.path && params.isPersistedPaused) {
      return this.setPaused(params.path, false, params.currentStepId);
    }
    if (params.currentStepId) this.goToStep(params.currentStepId, params.path);
    return Promise.resolve();
  };

  private setPaused(
    path: OnboardingPathDoc,
    paused: boolean,
    step?: TutorialStepId | null,
  ) {
    const owner = this.owner();
    const operation = paused ? "pause" : "resume";
    const logger = this.currentInputs.context.services.logger;
    const logFailure = (error: unknown) => {
      if (paused)
        logger.error("Failed to persist paused onboarding state", {
          error,
        });
      else
        logger.error("Failed to persist resumed onboarding state", {
          error,
        });
    };
    return this.executeTask(operation, () => {
      const next = paused
        ? hideOnboardingOverlay(path, new Date().toISOString())
        : resumeOnboarding(path);
      this.setState({ pausedOverride: paused });
      return this.persistPath(next, owner).pipe(
        Effect.map(() => {
          if (owner.current() && step) this.goToStep(step, path);
        }),
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (owner.current()) this.setState({ pausedOverride: null });
            logFailure(error);
            this.captureOnboardingError(error, operation);
          }),
        ),
        Effect.uninterruptible,
      );
    });
  }

  finish = (path: OnboardingPathDoc | null): void => {
    this.closeCloseMenu();
    const owner = this.owner();
    const { closeCurrentTab } = this.currentInputs.context.bgModules.onboarding;
    const logger = this.currentInputs.context.services.logger;
    const browserWindow = this.getBrowserWindow();
    const closeAfterFailure = (error: unknown) => {
      logger.error("Failed to close onboarding tab via RPC", { error });
      this.captureOnboardingError(error, "close-tab");
      browserWindow.close();
    };
    const close = closeCurrentTab
      ? Effect.tryPromise({
          try: () => closeCurrentTab(),
          catch: (error) => error,
        }).pipe(
          Effect.catch((error) => Effect.sync(() => closeAfterFailure(error))),
        )
      : Effect.sync(() => browserWindow.close());
    void this.executeTask("finish", () =>
      Effect.gen({ self: this }, function* () {
        if (path && path.status !== "aborted")
          yield* this.persistPath({ ...path, status: "aborted" }, owner);
        yield* close;
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => this.captureOnboardingError(error, "finish")),
        ),
        Effect.uninterruptible,
      ),
    );
  };

  next = async (params: {
    path: OnboardingPathDoc | null;
    displayStepId: TutorialStepId | null;
    displayStep: OnboardingResolvedStep | null;
    isViewingNonTutorialCurrentStep: boolean;
    resolvedCurrentStepId: OnboardingStepId | null;
    currentStepRequiresAction: boolean;
    nextTutorialStepId: OnboardingStepId | null;
  }): Promise<void> => {
    const {
      path,
      displayStepId,
      displayStep,
      isViewingNonTutorialCurrentStep,
      resolvedCurrentStepId,
      currentStepRequiresAction,
      nextTutorialStepId,
    } = params;
    if (path == null || displayStepId == null || displayStep == null) {
      return;
    }

    const owner = this.owner();
    await this.executeTask("next", () =>
      Effect.gen({ self: this }, function* () {
        if (isViewingNonTutorialCurrentStep && resolvedCurrentStepId != null) {
          this.goToResolvedStep(resolvedCurrentStepId, path);
          return;
        }

        if (currentStepRequiresAction && !displayStep.completedAt) {
          const nextPath = completeOnboardingStep(
            path,
            displayStepId,
            new Date().toISOString(),
          );
          const upcomingStepId = getNextOnboardingStepId(
            nextPath,
            displayStepId,
            ONBOARDING_RUNTIME,
          );
          if (
            upcomingStepId == null &&
            nextPath.progress.onboarding_complete != null
          ) {
            yield* Effect.promise(() =>
              this.completeOnboardingAndOpenDashboard(nextPath),
            );
            return;
          }

          const persistedPath = yield* this.persistPath(nextPath, owner);
          if (!owner.current()) return;
          yield* Effect.promise(() =>
            this.goToNextStep(upcomingStepId, persistedPath),
          );
          return;
        }

        yield* Effect.promise(() =>
          this.goToNextStep(nextTutorialStepId, path),
        );
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            this.captureOnboardingError(error, "next");
          }),
        ),
        Effect.uninterruptible,
      ),
    );
  };

  getSearchSubstepIndex(
    step: OnboardingResolvedStep,
    viewedSearchSubstepIndex = this.state.viewedSearchSubstepIndex,
  ): number {
    return getViewedSubstepIndex(step.substeps, viewedSearchSubstepIndex);
  }

  nextSearchSubstep = async (
    params: Parameters<ResumeOverlayLogic["next"]>[0],
  ): Promise<void> => {
    const { path, displayStep } = params;
    if (path == null || displayStep == null) {
      return;
    }
    const owner = this.owner();
    const signal = this.signal;
    const previousIndex = this.state.viewedSearchSubstepIndex;
    const index = this.getSearchSubstepIndex(displayStep);
    await this.executeTask("searchSubstep", () =>
      Effect.gen({ self: this }, function* () {
        if (index >= displayStep.substeps.length - 1) {
          yield* Effect.promise(() =>
            this.completeOnboardingAndOpenDashboard(
              finishOnboarding(path, "search", new Date().toISOString()),
            ),
          );
          return;
        }
        this.setState({ viewedSearchSubstepIndex: index + 1 });
        const substep = displayStep.substeps[index];
        if (substep.status === "completed") {
          return;
        }
        if (signal.aborted) return;
        const { bgModules, globalLogic } = this.currentInputs.context;
        const nextPath = yield* Effect.tryPromise({
          try: () =>
            bgModules.onboarding.completeSubsteps({
              substepIds: [substep.id],
            }),
          catch: (error) => error,
        });
        if (signal.aborted || !owner.current()) return;
        const user = this.currentInputs.context.globalState.user;
        if (nextPath != null && user != null) {
          globalLogic.updateOnboardingPath(nextPath);
        }
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (
              owner.current() &&
              this.state.viewedSearchSubstepIndex === index + 1
            ) {
              this.setState({ viewedSearchSubstepIndex: previousIndex });
            }
            this.captureOnboardingError(error, "search-substep");
          }),
        ),
        Effect.uninterruptible,
      ),
    );
  };

  previous = (params: {
    isSearchStep: boolean;
    step: OnboardingResolvedStep;
    path: OnboardingPathDoc;
    previousTutorialStepId: OnboardingStepId | null;
  }): void => {
    const { isSearchStep, step, path, previousTutorialStepId } = params;
    const previousStepId = isTutorialStepId(previousTutorialStepId)
      ? previousTutorialStepId
      : null;
    if (isSearchStep) {
      this.previousSearchSubstep({
        step,
        path,
        previousTutorialStepId: previousStepId,
      });
    } else if (previousStepId != null) {
      this.goToStep(previousStepId, path);
    }
  };

  private previousSearchSubstep = (params: {
    step: OnboardingResolvedStep;
    path: OnboardingPathDoc;
    previousTutorialStepId: TutorialStepId | null;
  }): void => {
    const index = this.getSearchSubstepIndex(params.step);
    if (index > 0) {
      this.setState({ viewedSearchSubstepIndex: index - 1 });
      return;
    }
    if (params.previousTutorialStepId != null) {
      this.goToStep(params.previousTutorialStepId, params.path);
    }
  };

  openGetStarted = (): void => {
    this.getBrowserWindow().location.assign(getMemexUrl("/get-started"));
  };

  goToStep = (
    targetStepId: TutorialStepId,
    path: OnboardingPathDoc | null,
  ): void => {
    if (path == null) {
      return;
    }

    this.setState({ preferredStepId: targetStepId });
    const targetUrl = getTutorialStepNavigationUrl({
      path,
      targetStepId,
      currentHref: this.currentInputs.currentHref,
    });
    if (targetUrl != null) {
      this.getBrowserWindow().location.assign(targetUrl);
    }
  };

  private syncActivationIntroSequence(): void {
    if (this.currentInputs.isActivationIntroContext) {
      if (this.activationIntroTimeoutId != null) {
        this.getBrowserWindow().clearTimeout(this.activationIntroTimeoutId);
        this.activationIntroTimeoutId = null;
      }
      this.setState({ isActivationIntroSequenceActive: true });
      return;
    }

    if (!this.state.isActivationIntroSequenceActive) {
      return;
    }

    this.activationIntroTimeoutId = this.getBrowserWindow().setTimeout(() => {
      this.activationIntroTimeoutId = null;
      this.setState({ isActivationIntroSequenceActive: false });
    }, ACTIVATION_INTRO_EXIT_DURATION_MS);
  }

  private owner() {
    const signal = this.signal;
    const { globalState, globalLogic, bgModules } = this.currentInputs.context;
    const userId = globalState.user?.id;
    return {
      userId,
      globalLogic,
      onboarding: bgModules.onboarding,
      current: () =>
        !signal.aborted &&
        this.currentInputs.context.globalState.user?.id === userId,
    };
  }

  private persistPath(
    path: OnboardingPathDoc,
    owner: ReturnType<ResumeOverlayLogic["owner"]>,
  ) {
    const { userId, onboarding, globalLogic } = owner;
    if (userId == null)
      return Effect.fail(new Error("Sign in to save onboarding progress"));
    return Effect.tryPromise({
      try: () =>
        onboarding.saveCurrentOnboardingPath(path, { expectedUserId: userId }),
      catch: (error) => error,
    }).pipe(
      Effect.tap((saved) =>
        Effect.sync(() => {
          if (owner.current()) globalLogic.updateOnboardingPath(saved);
        }),
      ),
    );
  }

  private goToResolvedStep(
    targetStepId: OnboardingStepId | null,
    path: OnboardingPathDoc,
  ): void {
    if (isTutorialStepId(targetStepId)) {
      this.goToStep(targetStepId, path);
      return;
    }

    const fragment = getGetStartedSection(targetStepId);
    this.getBrowserWindow().location.assign(
      fragment
        ? `${getMemexUrl("/get-started")}#${fragment}`
        : getMemexUrl("/get-started"),
    );
  }

  private async goToNextStep(
    targetStepId: OnboardingStepId | null,
    path: OnboardingPathDoc,
  ): Promise<void> {
    if (isTutorialStepId(targetStepId)) {
      this.goToStep(targetStepId, path);
      return;
    }

    if (targetStepId == null && path.progress.onboarding_complete != null) {
      await this.completeOnboardingAndOpenDashboard();
      return;
    }

    const fragment = getGetStartedSection(targetStepId);
    if (fragment) {
      this.getBrowserWindow().location.assign(
        `${getMemexUrl("/get-started")}#${fragment}`,
      );
    }
  }

  private async completeOnboardingAndOpenDashboard(
    nextPath?: OnboardingPathDoc,
  ): Promise<void> {
    if (this.state.completeState === "running") return;
    const owner = this.owner();
    await this.executeTask("complete", () =>
      Effect.gen({ self: this }, function* () {
        const result = yield* Effect.tryPromise({
          try: () => owner.onboarding.completeCurrentOnboarding(),
          catch: (error) => error,
        });
        if (result == null)
          return yield* Effect.fail(
            new Error("Onboarding progress is unavailable"),
          );
        if (nextPath) yield* this.persistPath(nextPath, owner);
        else if (owner.current() && owner.userId != null)
          owner.globalLogic.updateOnboardingPath(result.path);
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => this.captureOnboardingError(error, "complete")),
        ),
        Effect.uninterruptible,
      ),
    );
    if (
      !owner.current() ||
      this.state.completeState !== "success" ||
      this.isDashboardSearchPage
    )
      return;
    this.getBrowserWindow().location.assign(getMemexUrl("/dashboard/search"));
  }

  private captureOnboardingError(error: unknown, operation: string): void {
    this.currentInputs.context.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error: error instanceof Error ? error : new Error(String(error)),
      options: {
        context: `onboarding-resume-overlay:${operation}`,
        errorClass: "red",
      },
    });
  }

  private getBrowserWindow(): Window {
    if (!this.currentInputs.browserWindow) {
      throw new Error("Onboarding resume overlay requires a browser window");
    }
    return this.currentInputs.browserWindow;
  }
}
