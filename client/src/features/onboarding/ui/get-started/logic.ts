import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  OnboardingPathDoc,
  OnboardingQuestionnaire,
  OnboardingStepId,
} from "@app/common/features/onboarding/types";
import {
  applyOnboardingQuestionnaire,
  completeOnboardingStep,
  getNextOnboardingStepId,
  syncOnboardingExtensionState,
} from "@app/common/features/core/utils/onboarding/onboarding-flow";
import type { Location, NavigateFunction } from "react-router-dom";
import { buildLandingDemoPricingPath } from "@app/common/features/core/utils/demo-mode/landing-demo-routing";
import { API_DOCS_URL } from "@/features/core/utils/docs-url";
import { ANDROID_PLAY_STORE_URL, IOS_APP_STORE_URL } from "../../types";
import {
  GetStartedView,
  MOBILE_FEATURE_INTRODUCTION_PAGE_COUNT,
  type CurrentUser,
} from "./get-started-view";
import {
  buildDashboardSearchPath,
  DEFAULT_QUESTIONNAIRE,
  getGetStartedHashForStep,
  getInitialGetStartedPageLogicState,
  getSavedQuestionnaire,
  SETUP_SAVE_ERROR,
  isGetStartedOnboardingStep,
  tryStep,
} from "./get-started-helpers";
import {
  installExtensionEffect,
  needsExtensionTutorial,
} from "./get-started-extension-steps";
import { GetStartedKindleLogin } from "./get-started-kindle-login";
import { recoverOnboardingPath } from "./get-started-path-recovery";
import { OnboardingPathSaver } from "./get-started-path-saver";
import {
  redirectUnauthenticatedUser,
  syncGetStartedRoute,
} from "./get-started-route-sync";
import { OnboardingTaskQueue } from "./get-started-task-queue";
import type {
  GetStartedPageDeps,
  GetStartedPageLogicDependencies,
  GetStartedPageLogicState,
  OnboardingQuestionnaireValidationErrors,
  ValueUpdater,
} from "./get-started-types";

export class GetStartedPageLogic extends Logic<
  GetStartedPageDeps & { initialInputs: GetStartedPageLogicDependencies },
  GetStartedPageLogicState
> {
  hasUnsavedQuestionnaireChanges = false;
  private refreshedMissingPathUserId: string | null = null;
  private extensionTutorialStartedForUserId: string | null = null;
  private extensionTutorialStart: Promise<void> = Promise.resolve();
  private dashboardPreload: Promise<void> = Promise.resolve();
  private readonly tasks = new OnboardingTaskQueue({
    isStopped: () => this.signal.aborted,
    executeTask: (name, task) => this.executeTask(name, task),
  });
  private readonly kindleLogin = new GetStartedKindleLogin({
    startLogin: () =>
      this.deps.startKindleImportLogin(this.currentInputs.context),
    runTask: (login) =>
      this.tasks.run("kindleLogin", () => Effect.runPromise(login)),
  });
  private readonly pathSaver = new OnboardingPathSaver({
    tasks: this.tasks,
    getContext: () => this.currentInputs.context,
    onDraftSaveFailed: () => {
      this.hasUnsavedQuestionnaireChanges = true;
    },
  });

  constructor(
    deps: GetStartedPageDeps & {
      initialInputs: GetStartedPageLogicDependencies;
    },
  ) {
    super({
      deps,

      initialState: getInitialGetStartedPageLogicState(),
    });
  }

  protected async onInitialize(): Promise<void> {
    this.dashboardPreload = this.deps.preloadDashboard();
    void this.reconcilePage();
  }

  protected onInputsChange(previous: GetStartedPageLogicDependencies): void {
    const next = this.currentInputs;
    if (previous.user?.id !== next.user?.id) {
      this.hasUnsavedQuestionnaireChanges = false;
    }
    if (
      previous.user !== next.user ||
      previous.hasAuthSession !== next.hasAuthSession ||
      previous.location !== next.location
    ) {
      void this.reconcilePage();
    }
  }

  /** The page's derived values for one state and inputs snapshot; render passes the subscribed ones. */
  getView(
    state: Readonly<GetStartedPageLogicState>,
    inputs: GetStartedPageLogicDependencies,
  ): GetStartedView {
    return new GetStartedView(state, inputs);
  }

  private get view(): GetStartedView {
    return this.getView(this.state, this.currentInputs);
  }

  setQuestionnaire = (update: ValueUpdater<OnboardingQuestionnaire>): void => {
    this.setState({
      questionnaire:
        typeof update === "function"
          ? update(this.state.questionnaire)
          : update,
    });
  };

  setCurrentQuestionPage = (update: ValueUpdater<number>): void => {
    this.setState({
      currentQuestionPage:
        typeof update === "function"
          ? update(this.state.currentQuestionPage)
          : update,
    });
  };

  setCurrentMobileFeatureIntroductionPage = (
    update: ValueUpdater<number>,
  ): void => {
    this.setState({
      currentMobileFeatureIntroductionPage:
        typeof update === "function"
          ? update(this.state.currentMobileFeatureIntroductionPage)
          : update,
    });
  };

  setValidationErrors = (
    validationErrors: OnboardingQuestionnaireValidationErrors,
  ): void => {
    this.setState({ validationErrors });
  };

  handlePreviousMobileFeatureIntroduction = (): void => {
    this.setCurrentMobileFeatureIntroductionPage((current) =>
      Math.max(0, current - 1),
    );
  };

  handleNextMobileFeatureIntroduction = (): void => {
    if (
      this.state.currentMobileFeatureIntroductionPage ===
      MOBILE_FEATURE_INTRODUCTION_PAGE_COUNT - 1
    ) {
      this.setCurrentMobileFeatureIntroductionPage(
        MOBILE_FEATURE_INTRODUCTION_PAGE_COUNT,
      );
      return;
    }
    this.setCurrentMobileFeatureIntroductionPage((current) => current + 1);
  };

  handleNext = (): Promise<void> =>
    this.executeTask("next", () => this.nextEffect());

  private nextEffect(): Effect.Effect<void, unknown> {
    let failureLog: string | null = null;
    let showsSetupError = true;
    const { signal } = this;
    return Effect.gen({ self: this }, function* () {
      const { currentQuestionPage, questionnaire } = this.state;
      const { onboardingPath, stepId, currentUser } = this.view;
      this.setValidationErrors({});

      if (currentQuestionPage < this.view.questionnairePageCount - 1) {
        if (onboardingPath && stepId === "questionnaire") {
          const nextPath = applyOnboardingQuestionnaire({
            path: onboardingPath,
            questionnaire,
            now: new Date().toISOString(),
            extensionInstalled: this.view.extensionInstalled,
          });
          if (onboardingPath.progress.questionnaire == null) {
            delete nextPath.progress.questionnaire;
          }
          this.pathSaver.saveDraftInBackground(nextPath);
          this.hasUnsavedQuestionnaireChanges = false;
        }
        this.setCurrentQuestionPage((current) => current + 1);
        return;
      }

      if (!onboardingPath || stepId !== "questionnaire") return;

      const nextPath = applyOnboardingQuestionnaire({
        path: onboardingPath,
        questionnaire,
        now: new Date().toISOString(),
        extensionInstalled: this.view.extensionInstalled,
      });

      if (
        this.view.isLandingDemoSignupConversion &&
        !this.view.isExtensionOnboarding
      ) {
        failureLog = "Failed to continue landing demo conversion onboarding";
        showsSetupError = false;
        yield* tryStep(() =>
          this.pathSaver.save(nextPath, currentUser?.id ?? null),
        );
        if (this.view.currentUser?.id !== currentUser?.id) return;
        this.hasUnsavedQuestionnaireChanges = false;
        if (this.view.extensionInstalled && !signal.aborted) {
          this.currentInputs.navigate(buildLandingDemoPricingPath(), {
            replace: true,
          });
        }
        return;
      }

      if (this.view.isMobile) {
        failureLog = "Failed to finish mobile onboarding";
        yield* tryStep(() => this.pathSaver.waitForDraftSave());
        yield* tryStep(() =>
          this.pathSaver.save(nextPath, currentUser?.id ?? null),
        );
        if (this.view.currentUser?.id !== currentUser?.id) return;
        this.hasUnsavedQuestionnaireChanges = false;
        yield* this.completeOnboardingAndOpenDashboardEffect(signal);
        return;
      }

      failureLog = "Failed to finish onboarding setup";
      yield* tryStep(() => this.pathSaver.waitForDraftSave());
      const savedPath = yield* tryStep(() =>
        this.pathSaver.save(nextPath, currentUser?.id ?? null),
      );
      if (this.view.currentUser?.id !== currentUser?.id) return;
      this.hasUnsavedQuestionnaireChanges = false;
      const tutorialUrl = this.view.getExtensionTutorialUrl(savedPath);
      if (tutorialUrl != null) {
        if (signal.aborted) return;
        window.location.assign(tutorialUrl);
        return;
      }
      yield* this.completeOnboardingAndOpenDashboardEffect(signal);
    }).pipe(
      Effect.uninterruptible,
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (failureLog == null) return;
          if (showsSetupError) {
            this.setValidationErrors({
              features: SETUP_SAVE_ERROR,
            });
          }
          console.error(failureLog, error);
        }),
      ),
    );
  }

  handlePrevious = (): void => {
    this.setValidationErrors({});
    this.setCurrentQuestionPage((current) => Math.max(0, current - 1));
  };

  handleInstallExtension = (): Promise<void> => {
    const userId = this.view.currentUser?.id;
    return this.executeTask("installExtension", () =>
      installExtensionEffect({
        signal: this.signal,
        saveAnswers: this.saveQuestionnaireBeforeInstallEffect(),
        getDownloadUrl: () => this.view.websiteDownloadInfo.href,
        showError: (features) => {
          if (this.view.currentUser?.id === userId) {
            this.setValidationErrors({ features });
          }
        },
      }),
    );
  };

  private saveQuestionnaireBeforeInstallEffect(): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { onboardingPath: path, currentUser } = this.view;
      if (
        path == null ||
        this.view.stepId !== "questionnaire" ||
        this.view.currentQuestionnairePageId !== "browser-extension"
      ) {
        return;
      }
      const nextPath = applyOnboardingQuestionnaire({
        path,
        questionnaire: this.state.questionnaire,
        now: new Date().toISOString(),
      });
      yield* tryStep(() => this.pathSaver.waitForDraftSave());
      yield* tryStep(() =>
        this.pathSaver.save(nextPath, currentUser?.id ?? null),
      );
      if (this.view.currentUser?.id === currentUser?.id) {
        this.hasUnsavedQuestionnaireChanges = false;
      }
    });
  }

  handleRefreshAfterInstall = (): void => {
    window.location.reload();
  };

  handleContinueMobileApp = (): Promise<void> => {
    const { signal } = this;
    return this.tasks.run("continueMobileApp", () =>
      Effect.runPromise(this.continueMobileAppEffect(signal)),
    );
  };

  private continueMobileAppEffect(
    signal: AbortSignal,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { onboardingPath: path, currentUser } = this.view;
      if (!path || this.view.stepId !== "mobile-app-share") return;

      if (
        this.view.currentOnboardingStepId !== "mobile-app-share" ||
        !currentUser
      ) {
        this.navigateToOnboardingStep(this.view.nextStepId);
        return;
      }

      const nextPath = completeOnboardingStep(
        path,
        "mobile-app-share",
        new Date().toISOString(),
      );
      yield* tryStep(() => this.pathSaver.save(nextPath, currentUser.id));
      if (signal.aborted || this.view.currentUser?.id !== currentUser.id) {
        return;
      }
      this.navigateToOnboardingStep(
        getNextOnboardingStepId(
          nextPath,
          "mobile-app-share",
          this.view.onboardingRuntime,
        ),
      );
    });
  }

  handleContinueIntegrations = (): Promise<void> => {
    const { signal } = this;
    return this.tasks.run("continueIntegrations", () =>
      Effect.runPromise(this.continueIntegrationsEffect(signal)),
    );
  };

  private continueIntegrationsEffect(
    signal: AbortSignal,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const path = this.view.onboardingPath;
      if (!path || this.view.stepId !== "integrations-handoff") return;

      if (path.status !== "in_progress") {
        yield* this.openDashboard(this.view.dashboardPath, signal);
        return;
      }

      if (
        this.view.currentOnboardingStepId === "integrations-handoff" &&
        this.view.currentUser
      ) {
        const userId = this.view.currentUser.id;
        const nextPath = completeOnboardingStep(
          path,
          "integrations-handoff",
          new Date().toISOString(),
        );
        yield* tryStep(() => this.pathSaver.save(nextPath, userId));
        if (this.view.currentUser?.id !== userId) return;
      }

      yield* this.completeOnboardingAndOpenDashboardEffect(signal);
    });
  }

  handlePreviousOnboardingWebsiteStep = (): void => {
    if (!this.view.onboardingPath || this.view.previousStepId == null) return;
    this.navigateToOnboardingStep(this.view.previousStepId);
  };

  openIosAppStore = (): void => {
    window.open(IOS_APP_STORE_URL, "_blank", "noopener,noreferrer");
  };

  openAndroidAppStore = (): void => {
    window.open(ANDROID_PLAY_STORE_URL, "_blank", "noopener,noreferrer");
  };

  openApiDocs = (): void => {
    window.open(API_DOCS_URL, "_blank", "noopener,noreferrer");
  };

  private reconcilePage(): Promise<void> {
    return Effect.runPromise(this.reconcilePageEffect());
  }

  private reconcilePageEffect(): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { signal } = this;
      this.startKindleImportLoginFlowIfNeeded();
      this.syncQuestionnaireFromUser();
      redirectUnauthenticatedUser(this.currentInputs);
      this.recoverMissingOnboardingPath();
      yield* this.startExtensionTutorialIfNeededEffect();
      this.syncExtensionInstallState();
      if (signal.aborted) return;
      yield* syncGetStartedRoute({
        view: this.view,
        inputs: this.currentInputs,
        showLastQuestionPage: () =>
          this.setCurrentQuestionPage(this.view.questionnairePageCount - 1),
        openDashboard: (path) => this.openDashboard(path, signal),
      });
    });
  }

  private startExtensionTutorialIfNeededEffect(): Effect.Effect<void> {
    return Effect.suspend(() => {
      const user = this.view.currentUser;
      if (!user || !needsExtensionTutorial(this.view)) return Effect.void;
      if (this.extensionTutorialStartedForUserId !== user.id) {
        this.extensionTutorialStartedForUserId = user.id;
        this.extensionTutorialStart = this.tasks
          .run("extensionTutorialStart", () =>
            Effect.runPromise(this.startExtensionTutorialEffect(user.id)),
          )
          .catch(() => undefined);
      }
      return Effect.promise(() => this.extensionTutorialStart);
    });
  }

  /** A page that opens again waits for this start. */
  private startExtensionTutorialEffect(
    userId: string,
  ): Effect.Effect<void, unknown> {
    return tryStep(async () => {
      const { onboarding } = this.currentInputs.context.bgModules;
      const onboardingPath = await onboarding.startExtensionTutorial();
      if (onboardingPath) {
        this.pathSaver.updateLocalUser({ userId, onboardingPath });
      }
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (this.extensionTutorialStartedForUserId === userId) {
            this.extensionTutorialStartedForUserId = null;
          }
          if (this.view.currentUser?.id === userId) {
            this.setValidationErrors({
              features:
                "Could not start the extension tutorial. Refresh to try again.",
            });
          }
          console.error("Failed to start extension onboarding", error);
        }),
      ),
      Effect.uninterruptible,
    );
  }

  private startKindleImportLoginFlowIfNeeded(): void {
    const { signal } = this;
    const { currentUser, extensionInstalled, isKindleImportOnboarding } =
      this.view;
    if (!isKindleImportOnboarding || !extensionInstalled || !currentUser)
      return;

    const userId = currentUser.id;
    const openDashboard = Effect.suspend(() =>
      this.view.currentUser?.id === userId
        ? this.openDashboard(this.view.dashboardPath, signal)
        : Effect.void,
    );
    void Effect.runPromise(
      this.kindleLogin.joinEffect({ userId, signal, openDashboard }),
    );
  }

  private syncQuestionnaireFromUser(): void {
    const currentUser = this.view.currentUser;
    if (!currentUser) {
      this.hasUnsavedQuestionnaireChanges = false;
      this.setQuestionnaire(DEFAULT_QUESTIONNAIRE);
      return;
    }
    if (
      this.view.stepId === "questionnaire" &&
      this.hasUnsavedQuestionnaireChanges
    )
      return;
    this.setQuestionnaire(
      getSavedQuestionnaire(currentUser.onboardingPath?.questionnaire),
    );
  }

  private recoverMissingOnboardingPath(): void {
    const currentUser = this.view.currentUser;
    if (!currentUser) {
      this.refreshedMissingPathUserId = null;
      return;
    }
    if (
      currentUser.onboardingPath != null ||
      this.refreshedMissingPathUserId === currentUser.id
    )
      return;

    this.refreshedMissingPathUserId = currentUser.id;
    void this.tasks
      .run("recoverPath", () =>
        recoverOnboardingPath({
          currentUser,
          context: this.currentInputs.context,
          getRuntime: () => this.view.onboardingRuntime,
          isCurrentUser: () => this.view.currentUser?.id === currentUser.id,
        }),
      )
      .catch(() => undefined);
  }

  private syncExtensionInstallState(): void {
    const path = this.view.onboardingPath;
    if (path == null || path.status !== "in_progress") return;
    const synced = syncOnboardingExtensionState({
      path,
      extensionInstalled: this.view.extensionInstalled,
      now: new Date().toISOString(),
    });
    if (JSON.stringify(synced) !== JSON.stringify(path)) {
      void this.pathSaver.save(synced).catch((error) => {
        console.error("Failed to save onboarding extension state", error);
      });
    }
  }

  private completeOnboardingAndOpenDashboardEffect(
    signal: AbortSignal,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const userId = this.view.currentUser?.id;
      const result = yield* tryStep(() =>
        this.currentInputs.context.bgModules.onboarding.completeCurrentOnboarding(),
      );
      if (this.view.currentUser?.id !== userId) return;
      if (result != null && userId != null) {
        this.pathSaver.updateLocalUser({
          userId,
          onboardingPath: result.path,
          entitlements: result.entitlements,
        });
      }
      yield* this.openDashboard(
        buildDashboardSearchPath(this.currentInputs.location.search),
        signal,
      );
    });
  }

  /** The dashboard route is empty while its code loads, so this page stays until then. */
  private openDashboard(
    path: string,
    signal: AbortSignal,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      yield* tryStep(() => this.dashboardPreload);
      if (signal.aborted) return;
      this.currentInputs.navigate(path, { replace: true });
    });
  }

  private navigateToOnboardingStep(
    targetStepId: OnboardingStepId | null,
  ): void {
    if (this.signal.aborted || targetStepId == null) return;
    if (isGetStartedOnboardingStep(targetStepId)) {
      this.currentInputs.navigate({
        pathname: "/get-started",
        search: this.currentInputs.location.search,
        hash: getGetStartedHashForStep(targetStepId),
      });
      return;
    }
    this.currentInputs.navigate(this.view.dashboardPath);
  }
}
