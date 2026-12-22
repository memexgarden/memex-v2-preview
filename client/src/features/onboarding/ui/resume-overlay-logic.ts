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
} from "@app/common/features/onboarding/flow";
import {
  isOnboardingYoutubeUrl,
  ONBOARDING_DASHBOARD_SEARCH_URL,
} from "@app/common/features/onboarding/constants";
import { getMemexUrl } from "@/utils/memex-url-utils";
import type { ExtUIContextType } from "@/ui-scripts/types";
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
  type OnboardingResumeOverlayLogicState,
} from "./resume-overlay-state";

const ACTIVATION_INTRO_EXIT_DURATION_MS = 180;

export interface OnboardingResumeOverlayLogicDependencies {
  context: ExtUIContextType;
  browserWindow: Window | null;
  currentHref: string;
  path: OnboardingPathDoc | null;
  isActivationIntroContext: boolean;
  hasNoActionableTutorialSteps: boolean;
}

const ANCHOR_LOOKUP_INTERVAL_MS = 500;

export class OnboardingResumeOverlayLogic extends Logic<
  Record<never, never> & {
    initialInputs: OnboardingResumeOverlayLogicDependencies;
  },
  OnboardingResumeOverlayLogicState
> {
  private activationIntroTimeoutId: number | null = null;
  private anchorLookupIntervalId: number | null = null;

  constructor(
    deps: Record<never, never> & {
      initialInputs: OnboardingResumeOverlayLogicDependencies;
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

  protected onInputsChange(
    oldDeps: OnboardingResumeOverlayLogicDependencies,
  ): void {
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

    const nextPath = hideOnboardingOverlay(path, new Date().toISOString());
    await this.executeTask("pause", async () => {
      this.setState({ pausedOverride: true });

      try {
        await this.persistPath(nextPath);
      } catch (error) {
        this.setState({ pausedOverride: null });
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user's pause is saved also after the overlay closes, so its failure is still logged.
        this.currentInputs.context.services.logger.error(
          "Failed to persist paused onboarding state",
          { error },
        );
        throw error;
      }
    });
  };

  continue = async (params: {
    path: OnboardingPathDoc | null;
    isPersistedPaused: boolean;
    currentStepId: TutorialStepId | null;
  }): Promise<void> => {
    await this.executeTask("resume", async () => {
      if (params.path != null && params.isPersistedPaused) {
        const nextPath = resumeOnboarding(params.path);
        this.setState({ pausedOverride: false });

        try {
          await this.persistPath(nextPath);
        } catch (error) {
          this.setState({ pausedOverride: null });
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user's resume is saved also after the overlay closes, so its failure is still logged.
          this.currentInputs.context.services.logger.error(
            "Failed to persist resumed onboarding state",
            { error },
          );
          throw error;
        }
      }

      if (this.signal.aborted) return;
      if (params.currentStepId != null) {
        this.goToStep(params.currentStepId, params.path);
      }
    });
  };

  finish = (path: OnboardingPathDoc | null): void => {
    this.closeCloseMenu();

    void this.executeTask("finish", async () => {
      try {
        if (path != null && path.status !== "aborted") {
          await this.persistPath({ ...path, status: "aborted" });
        }
      } catch (error) {
        this.captureOnboardingError(error, "finish");
        throw error;
      }
      await this.closeCurrentTab();
    });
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

    const signal = this.signal;
    await this.executeTask("next", async () => {
      try {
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
            await this.completeOnboardingAndOpenDashboard(nextPath, signal);
            return;
          }

          const persistedPath = await this.persistPath(nextPath);
          if (signal.aborted) return;
          await this.goToNextStep(upcomingStepId, persistedPath);
          return;
        }

        await this.goToNextStep(nextTutorialStepId, path);
      } catch (error) {
        this.captureOnboardingError(error, "next");
        throw error;
      }
    });
  };

  getSearchSubstepIndex(
    step: OnboardingResolvedStep,
    viewedSearchSubstepIndex = this.state.viewedSearchSubstepIndex,
  ): number {
    return getViewedSubstepIndex(step.substeps, viewedSearchSubstepIndex);
  }

  nextSearchSubstep = async (
    params: Parameters<OnboardingResumeOverlayLogic["next"]>[0],
  ): Promise<void> => {
    const { path, displayStep } = params;
    if (path == null || displayStep == null) {
      return;
    }
    await this.executeTask("searchSubstep", async () => {
      const previousIndex = this.state.viewedSearchSubstepIndex;
      const index = this.getSearchSubstepIndex(displayStep);
      try {
        if (index >= displayStep.substeps.length - 1) {
          await this.completeOnboardingAndOpenDashboard(
            finishOnboarding(path, "search", new Date().toISOString()),
          );
          return;
        }
        this.setState({ viewedSearchSubstepIndex: index + 1 });
        const substep = displayStep.substeps[index];
        if (substep.status === "completed") {
          return;
        }
        const { bgModules, globalLogic } = this.currentInputs.context;
        const nextPath = await bgModules.onboarding.completeSubsteps({
          substepIds: [substep.id],
        });
        if (this.signal.aborted) return;
        const user = this.currentInputs.context.globalState.user;
        if (nextPath != null && user != null) {
          globalLogic.updateOnboardingPath(nextPath);
        }
      } catch (error) {
        if (this.state.viewedSearchSubstepIndex === index + 1) {
          this.setState({ viewedSearchSubstepIndex: previousIndex });
        }
        this.captureOnboardingError(error, "search-substep");
        throw error;
      }
    });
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

  private async persistPath(
    nextPath: OnboardingPathDoc,
    options?: { expectedUserId: string },
    signal = this.signal,
  ): Promise<OnboardingPathDoc> {
    const { globalState, globalLogic, bgModules } = this.currentInputs.context;
    const userId = options?.expectedUserId ?? globalState.user?.id;
    if (userId == null) {
      throw new Error("Sign in to save onboarding progress");
    }

    const persistedPath = await bgModules.onboarding.saveCurrentOnboardingPath(
      nextPath,
      options,
    );
    if (
      !signal.aborted &&
      this.currentInputs.context.globalState.user?.id === userId
    ) {
      globalLogic.updateOnboardingPath(persistedPath);
    }
    return persistedPath;
  }

  private async closeCurrentTab(): Promise<void> {
    const { onboarding } = this.currentInputs.context.bgModules;
    if (typeof onboarding.closeCurrentTab === "function") {
      try {
        await onboarding.closeCurrentTab();
        return;
      } catch (error) {
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the tab close is the last step of the user's finish, so its failure is still logged after the overlay closes.
        this.currentInputs.context.services.logger.error(
          "Failed to close onboarding tab via RPC",
          { error },
        );
      }
    }

    this.getBrowserWindow().close();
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
    signal = this.signal,
  ): Promise<void> {
    if (this.state.completeState === "running") return;
    const { bgModules, globalLogic, globalState } = this.currentInputs.context;
    const userId = globalState.user?.id;
    await this.executeTask("complete", async () => {
      try {
        const result = await bgModules.onboarding.completeCurrentOnboarding();
        if (result == null) {
          throw new Error("Onboarding progress is unavailable");
        }
        if (nextPath != null) {
          if (userId == null) {
            throw new Error("Sign in to save onboarding progress");
          }
          // Keep the overlay open until the completion request succeeds.
          await this.persistPath(nextPath, { expectedUserId: userId }, signal);
        } else if (
          !signal.aborted &&
          this.currentInputs.context.globalState.user != null
        ) {
          globalLogic.updateOnboardingPath(result.path);
        }
      } catch (error) {
        this.captureOnboardingError(error, "complete");
        throw error;
      }
    });
    if (
      signal.aborted ||
      this.state.completeState !== "success" ||
      (nextPath != null &&
        this.currentInputs.context.globalState.user?.id !== userId)
    ) {
      return;
    }
    // Already on the dashboard search: the card closes in place instead of reloading.
    if (this.isDashboardSearchPage) {
      return;
    }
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
