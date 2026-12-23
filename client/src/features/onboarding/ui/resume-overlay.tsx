import { useResponsiveOverlay } from "@/features/core/ui/components/responsive-menu/surface";
import {
  Menu,
  MenuPopup,
  MenuItem,
} from "@/features/core/ui/components/responsive-menu";
import { useOverlay } from "@/features/core/ui/components/overlay";
import { Button } from "@/features/core/ui/coss/button";
import { ONBOARDING_PROGRESS_OVERLAY_Z_INDEX } from "./resume-overlay-layout";
import type { FC } from "react";
import ReactDOM from "react-dom";

import {
  SETTINGS_CONFIG,
  type ShortcutActionId,
} from "@app/common/features/users/types";
import {
  EXTENSION_ONBOARDING_STARTED_PROGRESS_ID,
  isOnboardingTutorialUrl,
  isOnboardingYoutubeUrl,
} from "@app/common/features/core/utils/onboarding/onboarding-tutorial-urls";
import { hasMemexExtensionInjection } from "@/features/core/utils/has-extension-injection";
import {
  getNextOnboardingStepId,
  getPreviousOnboardingStepId,
  isOnboardingOverlayHidden,
  normalizeOnboardingPath,
  resolveOnboardingState,
} from "@app/common/features/core/utils/onboarding/onboarding-flow";
import Icon from "@/features/core/ui/components/icon";
import { Dialog, DialogPopup } from "@/features/core/ui/coss/dialog";

import { useUIContext } from "@/features/core/live/ui/context-provider";

import {
  getMemexUrl,
  isMemexGetStartedPage,
} from "@/features/core/utils/memex-url-utils";
import { useLogic } from "@/features/core/logic/use-logic";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { ResumeOverlayLogic } from "./resume-overlay-logic";
import {
  getOnboardingTutorialUrlForRuntime,
  isTutorialStepId,
  ONBOARDING_RUNTIME,
  type TutorialStepId,
} from "../utils/tutorial-pages";
import {
  getDisplayStepForPage,
  hasVisibleTutorialSubsteps,
  isOnDisplayTutorialPage,
} from "./tutorial-display-step";
import type { OnboardingResumeOverlayProps } from "../types";
import { XIcon } from "@/features/icons/ui";
import {
  OnboardingOverlayCard,
  type OnboardingCardConfig,
} from "./onboarding-overlay-card";
import { PausedReminderOverlayCard } from "./paused-reminder-overlay-card";
import { renderInlineIconText } from "./tutorial-inline-icon-text";

function getShortcutKeys(
  actions: typeof SETTINGS_CONFIG.shortcuts.actions,
  shortcutId?: ShortcutActionId,
): string[] {
  if (!shortcutId) {
    return [];
  }

  const shortcut =
    actions.find((action) => action.id === shortcutId)?.config.shortcut ??
    SETTINGS_CONFIG.shortcuts.actions.find((action) => action.id === shortcutId)
      ?.config.shortcut;

  return shortcut ? [...shortcut] : [];
}

export const OnboardingResumeOverlay: FC<OnboardingResumeOverlayProps> = ({
  showActivationIntro = false,
  suppressProgressCard = false,
  showPausedReminder = false,
  portalRoot,
}) => {
  const context = useUIContext();
  const globalState = useLogicState(context.globalLogic);
  const rawPath = globalState.user?.onboardingPath;
  const userShortcutActions = globalState.user?.settings?.shortcuts?.actions;
  const path = rawPath ? normalizeOnboardingPath(rawPath) : null;
  const isExtensionTutorialStarted =
    path?.progress[EXTENSION_ONBOARDING_STARTED_PROGRESS_ID] != null &&
    path.progress.questionnaire != null &&
    hasMemexExtensionInjection();
  const currentHref = typeof window !== "undefined" ? window.location.href : "";
  const isOnTutorialTargetPage = isOnboardingTutorialUrl(currentHref);
  const isGetStartedPage = isMemexGetStartedPage(currentHref);
  const shortcutActions =
    userShortcutActions ?? SETTINGS_CONFIG.shortcuts.actions;

  const resolved =
    path != null
      ? resolveOnboardingState({
          path,
          runtime: ONBOARDING_RUNTIME,
        })
      : null;
  const resolvedCurrentStepId = resolved?.currentStepId ?? null;
  const currentStepId =
    resolved &&
    isTutorialStepId(resolvedCurrentStepId) &&
    hasVisibleTutorialSubsteps(resolved.steps[resolvedCurrentStepId])
      ? resolvedCurrentStepId
      : null;
  const tutorialStepIds =
    resolved?.stepOrder.filter((stepId): stepId is TutorialStepId =>
      isTutorialStepId(stepId),
    ) ?? [];
  const actionableTutorialStepIds = tutorialStepIds.filter((stepId) =>
    hasVisibleTutorialSubsteps(resolved?.steps[stepId]),
  );
  const hasNoActionableTutorialSteps =
    tutorialStepIds.length > 0 && actionableTutorialStepIds.length === 0;
  const firstContentStepId =
    resolved?.stepOrder.find(
      (stepId) => resolved.steps[stepId]?.kind === "content",
    ) ?? null;
  const isActivationTargetPage =
    firstContentStepId != null &&
    isOnDisplayTutorialPage({
      currentHref,
      displayStep: resolved?.steps[firstContentStepId] ?? null,
    });
  const isActivationIntroContext =
    isExtensionTutorialStarted &&
    showActivationIntro &&
    isActivationTargetPage &&
    !isGetStartedPage;
  const { logic, state } = useLogic({
    LogicClass: ResumeOverlayLogic,
    deps: {},
    inputs: {
      context,
      browserWindow: typeof window === "undefined" ? null : window,
      currentHref,
      path,
      isActivationIntroContext,
      hasNoActionableTutorialSteps,
    },
  });
  const { setCloseButtonElement } = logic;
  const displayStepId =
    state.preferredStepId ??
    getDisplayStepForPage({
      currentStepId,
      tutorialStepIds: actionableTutorialStepIds,
      steps: resolved?.steps ?? {},
      currentHref,
    });
  const displayStep =
    displayStepId != null && resolved != null
      ? (resolved.steps[displayStepId] ?? null)
      : null;
  const previousTutorialStepId =
    path == null || displayStepId == null
      ? null
      : getPreviousOnboardingStepId(path, displayStepId, ONBOARDING_RUNTIME);
  const nextTutorialStepId =
    path == null || displayStepId == null
      ? null
      : getNextOnboardingStepId(path, displayStepId, ONBOARDING_RUNTIME);
  const nextStepLabel = "Next";
  const currentStepRequiresAction =
    displayStepId != null && displayStepId === currentStepId;
  const isViewingNonCurrentResolvedStep =
    displayStepId != null &&
    resolvedCurrentStepId != null &&
    displayStepId !== resolvedCurrentStepId;
  const isViewingNonTutorialCurrentStep =
    isViewingNonCurrentResolvedStep &&
    resolvedCurrentStepId != null &&
    !isTutorialStepId(resolvedCurrentStepId);
  const shouldRenderBottomRightCard =
    displayStepId === "content-youtube" ||
    displayStepId === "content-twitter" ||
    displayStepId === "content-linkedin";
  const shouldRenderActivationIntro =
    isActivationIntroContext || state.isActivationIntroSequenceActive;
  const shouldHoldActivationStepUI =
    // Keep the progress card hidden until the activation intro has fully
    // unmounted, including its exit animation.
    shouldRenderActivationIntro ||
    (suppressProgressCard && isActivationIntroContext);
  const isOnTutorialPage = isOnDisplayTutorialPage({
    currentHref,
    displayStep,
  });
  const isPersistedPaused = path != null && isOnboardingOverlayHidden(path);
  const isPaused = state.pausedOverride ?? isPersistedPaused;

  const closeMenuOverlay = useResponsiveOverlay({
    kind: "menu",
    isOpen: state.isCloseMenuOpen,
    targetRef: state.closeButtonElement,
    placement: "bottom-end",
    portalContainer: portalRoot,
    zIndex: ONBOARDING_PROGRESS_OVERLAY_Z_INDEX + 1,
    onClose: logic.closeCloseMenu,
  });
  const introOverlay = useOverlay({
    kind: "dialog",
    isOpen: isActivationIntroContext,
    documentSurface: portalRoot ? "injected" : "owned",
    portalContainer: portalRoot,
    zIndex: 1000,
    shouldClose: () => false,
  });
  const activationIntroOverlay = shouldRenderActivationIntro ? (
    <>
      <Dialog {...introOverlay.rootProps} {...introOverlay.modalProps}>
        <DialogPopup
          portalProps={introOverlay.portalProps}
          {...introOverlay.popupProps}
          {...introOverlay.focusProps}
          aria-label="Welcome to Memex"
          showCloseButton={false}
        >
          <div className="max-w-full min-h-86.5 flex flex-col items-center justify-center overflow-hidden">
            <div className="inline-flex items-center justify-center mb-3">
              <Icon icon="memexLogo" size="44px" originalImage />
            </div>
            <h2 className="mb-4 text-xl font-semibold">
              Start interactive onboarding
            </h2>
            <p className="mx-auto max-w-140">
              Hover into the bottom right corner to activate Memex
            </p>
          </div>
        </DialogPopup>
      </Dialog>
      {typeof document !== "undefined"
        ? ReactDOM.createPortal(
            <div className="fixed right-2.5 bottom-2.5 w-4.5 h-4.5 pointer-events-none z-1000" />,
            portalRoot ?? document.body,
          )
        : null}
    </>
  ) : null;

  if (!path || !isExtensionTutorialStarted) {
    return null;
  }

  if (path.status === "aborted" || path.progress.onboarding_complete != null) {
    return null;
  }

  if (shouldHoldActivationStepUI) {
    return activationIntroOverlay;
  }

  if (isPaused) {
    if (!showPausedReminder) {
      return activationIntroOverlay;
    }

    return (
      <>
        {activationIntroOverlay}
        <PausedReminderOverlayCard
          onFinish={() => logic.finish(path)}
          isFinishing={state.finishState === "running"}
          finishError={state.finishError}
          onContinue={() =>
            void logic.continue({
              path,
              isPersistedPaused,
              currentStepId,
            })
          }
        />
      </>
    );
  }

  if (displayStep == null) {
    if (!hasNoActionableTutorialSteps || !isOnTutorialTargetPage) {
      return activationIntroOverlay;
    }

    const recoveryCardConfig: OnboardingCardConfig = {
      options: [
        {
          id: "onboarding-recovery",
          title: "Resume onboarding",
          instruction:
            "This tab is out of sync with your onboarding checklist. Open Get Started to load your latest questionnaire flow.",
          url: getMemexUrl("/get-started"),
          state: "in_progress",
        },
      ],
      actions: [
        {
          label: "Open Get Started",
          variant: "primary",
          onClick: logic.openGetStarted,
        },
      ],
    };

    return (
      <>
        {activationIntroOverlay}
        <OnboardingOverlayCard
          config={recoveryCardConfig}
          currentHref={currentHref}
          headerAction={null}
        />
      </>
    );
  }

  if (!isOnTutorialPage) {
    return activationIntroOverlay;
  }

  const closeMenu = (
    <>
      <Button
        variant="ghost"
        size="icon-sm"
        className=""
        ref={setCloseButtonElement}
        data-onboarding-hide="true"
        aria-label="Open onboarding options"
        aria-haspopup="menu"
        aria-expanded={state.isCloseMenuOpen}
        onClick={logic.toggleCloseMenu}
      >
        <XIcon size="18px" className="shrink-0" />
      </Button>
      {state.isCloseMenuOpen && (
        <Menu {...closeMenuOverlay.rootProps} modal={false}>
          <MenuPopup
            anchor={state.closeButtonElement}
            {...closeMenuOverlay.positionProps}
            portalProps={closeMenuOverlay.portalProps}
            {...closeMenuOverlay.popupProps}
            {...closeMenuOverlay.focusProps}
            {...closeMenuOverlay.menuPopupProps}
          >
            <MenuItem closeOnClick={false} onClick={() => logic.pause(path)}>
              Pause
            </MenuItem>
            <MenuItem closeOnClick={false} onClick={() => logic.finish(path)}>
              Finish
            </MenuItem>
          </MenuPopup>
        </Menu>
      )}
    </>
  );

  // The search step introduces one search type per card.
  const isSearchStep = displayStepId === "search";
  const searchSubstepIndex = isSearchStep
    ? logic.getSearchSubstepIndex(displayStep, state.viewedSearchSubstepIndex)
    : 0;
  const visibleSubsteps = isSearchStep
    ? displayStep.substeps.slice(searchSubstepIndex, searchSubstepIndex + 1)
    : displayStep.substeps;
  const hasPreviousCard =
    (isSearchStep && searchSubstepIndex > 0) ||
    isTutorialStepId(previousTutorialStepId);
  const nextParams = {
    path,
    displayStepId,
    displayStep,
    isViewingNonTutorialCurrentStep,
    resolvedCurrentStepId,
    currentStepRequiresAction,
    nextTutorialStepId,
  };

  const cardConfig: OnboardingCardConfig = {
    options: visibleSubsteps.map((substep) => ({
      id: substep.id,
      title: substep.title,
      instruction:
        substep.icon == null
          ? substep.description
          : renderInlineIconText({
              description: substep.description,
              icon: substep.icon,
            }),
      hotkey: getShortcutKeys(shortcutActions, substep.hotkey),
      url: getOnboardingTutorialUrlForRuntime(
        substep.url ?? displayStep.url ?? currentHref,
      ),
      state: isSearchStep ? ("in_progress" as const) : substep.status,
    })),
    actionAlign: "spread",
    actions: [
      ...(hasPreviousCard
        ? [
            {
              label: "Previous",
              variant: "secondary" as const,
              onClick: () =>
                logic.previous({
                  isSearchStep,
                  step: displayStep,
                  path,
                  previousTutorialStepId,
                }),
            },
          ]
        : []),
      {
        label:
          isSearchStep && searchSubstepIndex === displayStep.substeps.length - 1
            ? "Finish"
            : isViewingNonCurrentResolvedStep
              ? "Next"
              : nextStepLabel,
        variant: "primary" as const,
        loading:
          state.nextState === "running" ||
          state.searchSubstepState === "running" ||
          state.completeState === "running",
        onClick: () => {
          void (isSearchStep
            ? logic.nextSearchSubstep(nextParams)
            : logic.next(nextParams));
        },
      },
    ],
  };

  // On the onboarding video the card points at the Summarize button, so wait until the action bar is visible.
  if (
    displayStepId === "content-youtube" &&
    isOnboardingYoutubeUrl(currentHref) &&
    state.youtubeSummarizeAnchor == null
  ) {
    return activationIntroOverlay;
  }

  return (
    <>
      {activationIntroOverlay}
      <OnboardingOverlayCard
        config={cardConfig}
        currentHref={currentHref}
        headerAction={closeMenu}
        actionError={
          state.finishError ??
          state.completeError ??
          (isSearchStep ? state.searchSubstepError : state.nextError)
        }
        position={shouldRenderBottomRightCard ? "bottom-right" : "bottom-left"}
        anchorPosition={
          displayStepId === "content-youtube"
            ? state.youtubeSummarizeAnchor
            : displayStepId === "search"
              ? state.dashboardSearchAnchor
              : null
        }
      />
    </>
  );
};
