import { useResponsiveOverlay } from '@/features/core/ui/components/responsive-menu/surface'
import { cn } from '@/features/core/ui/coss/lib/utils'
import {
    Menu,
    MenuPopup,
    MenuItem,
} from '@/features/core/ui/components/responsive-menu'
import { useOverlay } from '@/features/core/ui/components/overlay'
import { Button } from '@/features/core/ui/coss/button'
import { Card } from '@/features/core/ui/coss/card'
import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import {
    type TutorialOption,
    type OverlayCardPosition,
    ONBOARDING_PROGRESS_OVERLAY_Z_INDEX,
    getDefaultExpandedOptionId,
} from './resume-overlay-layout'
import type { FC, ReactNode } from 'react'
import ReactDOM from 'react-dom'

import {
    SETTINGS_CONFIG,
    type ShortcutActionId,
} from '@app/common/features/users/types'
import {
    EXTENSION_ONBOARDING_STARTED_PROGRESS_ID,
    isOnboardingTutorialUrl,
    isOnboardingYoutubeUrl,
} from '@app/common/features/onboarding/constants'
import { hasMemexExtensionInjection } from '@/features/auth/utils/has-extension-injection'
import { resolveGenericOnboardingContentTypeFromUrl } from '@app/common/features/onboarding/content-types'
import type {
    OnboardingResolvedStep,
    OnboardingStepId,
    OnboardingTutorialStepIcon,
} from '@app/common/features/onboarding/types'
import {
    getNextOnboardingStepId,
    getPreviousOnboardingStepId,
    isOnboardingOverlayHidden,
    normalizeOnboardingPath,
    resolveOnboardingState,
} from '@app/common/features/onboarding/flow'
import Icon from '@/features/icons/icon'
import { SourceIcon } from '@/features/icons/source-icon'
import { Dialog, DialogPopup } from '@/features/core/ui/coss/dialog'

import { KeyDisplay } from '@/features/keyboard-shortcuts/ui/key-display'
import { useUIContext } from '@/ui-scripts/context-provider'

import { getMemexUrl, isMemexGetStartedPage } from '@/utils/memex-url-utils'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { DraggableOverlayLogic } from './draggable-overlay-logic'
import { OnboardingOverlayCardLogic } from './onboarding-overlay-card-logic'
import {
    OnboardingResumeOverlayLogic,
    ONBOARDING_RUNTIME,
    type TutorialStepId,
    doesCurrentPageMatchTutorialUrl,
    getOnboardingTutorialUrlForRuntime,
    isTutorialStepId,
    type OnboardingCardAnchorPosition,
} from './resume-overlay-logic'
import {
    BookmarkIcon,
    HashIcon,
    HeartIcon,
    SearchIcon,
    XIcon,
} from '@/features/icons'
import type { IconSource } from '@/features/icons/types'

type Props = {
    showActivationIntro?: boolean
    suppressProgressCard?: boolean
    showPausedReminder?: boolean
    portalRoot?: HTMLElement
}

type OnboardingCardAction = {
    label: string
    variant: 'primary' | 'secondary'
    size?: 'xs' | 'sm' | 'md' | 'lg'
    disabled?: boolean
    loading?: boolean
    onClick: () => void
}

type OnboardingCardConfig = {
    options: TutorialOption[]
    actions: OnboardingCardAction[]
    actionAlign?: 'spread' | 'right'
}

function getShortcutKeys(
    actions: typeof SETTINGS_CONFIG.shortcuts.actions,
    shortcutId?: ShortcutActionId,
): string[] {
    if (!shortcutId) {
        return []
    }

    const shortcut =
        actions.find((action) => action.id === shortcutId)?.config.shortcut ??
        SETTINGS_CONFIG.shortcuts.actions.find(
            (action) => action.id === shortcutId,
        )?.config.shortcut

    return shortcut ? [...shortcut] : []
}

/** The onboarding flow (shared with the server) names its step icons by key. */
const TUTORIAL_STEP_ICONS: Record<OnboardingTutorialStepIcon, IconSource> = {
    heartEmpty: HeartIcon,
    bookmark: BookmarkIcon,
    hashtag: HashIcon,
    searchIcon: SearchIcon,
    memexLogo: 'memexLogo',
}

function renderInlineIconText(params: {
    description: string
    icon: OnboardingTutorialStepIcon
}) {
    const firstQuoteIndex = params.description.indexOf('"')
    if (firstQuoteIndex < 0) {
        return params.description
    }

    const secondQuoteIndex = params.description.indexOf(
        '"',
        firstQuoteIndex + 1,
    )
    if (secondQuoteIndex < 0) {
        return params.description
    }

    const prefix = params.description.slice(0, firstQuoteIndex)
    const suffix = params.description.slice(secondQuoteIndex + 1)

    return (
        <>
            {prefix}
            <span className="inline-flex items-center justify-center mx-0.5">
                <SourceIcon
                    icon={TUTORIAL_STEP_ICONS[params.icon]}
                    size="14px"
                />
            </span>
            {suffix}
        </>
    )
}

function getDisplayStepForPage(params: {
    currentStepId: TutorialStepId | null
    tutorialStepIds: TutorialStepId[]
    steps: Partial<Record<OnboardingStepId, OnboardingResolvedStep>>
    currentHref: string
}): TutorialStepId | null {
    const pageContentType = resolveGenericOnboardingContentTypeFromUrl(
        params.currentHref,
    )
    const explicitPageStepId =
        pageContentType == null
            ? null
            : params.tutorialStepIds.find(
                  (stepId) =>
                      params.steps[stepId]?.contentType === pageContentType,
              )
    if (explicitPageStepId) {
        return explicitPageStepId
    }
    if (
        params.currentStepId != null &&
        isOnDisplayTutorialPage({
            currentHref: params.currentHref,
            displayStep: params.steps[params.currentStepId] ?? null,
        })
    ) {
        return params.currentStepId
    }
    const pageStepId =
        params.tutorialStepIds.find((stepId) => {
            const step = params.steps[stepId]
            if (!step) {
                return false
            }

            if (
                doesCurrentPageMatchTutorialUrl({
                    currentHref: params.currentHref,
                    tutorialUrl: step.url,
                })
            ) {
                return true
            }

            return step.substeps.some((substep) =>
                doesCurrentPageMatchTutorialUrl({
                    currentHref: params.currentHref,
                    tutorialUrl: substep.url,
                }),
            )
        }) ?? null

    if (pageStepId != null) {
        return pageStepId
    }

    return params.currentStepId
}

function hasVisibleTutorialSubsteps(
    step: OnboardingResolvedStep | null | undefined,
): boolean {
    return (step?.substeps.length ?? 0) > 0
}

function isOnDisplayTutorialPage(params: {
    currentHref: string
    displayStep: OnboardingResolvedStep | null
}): boolean {
    if (!params.displayStep) {
        return false
    }

    if (
        params.displayStep.url != null &&
        doesCurrentPageMatchTutorialUrl({
            currentHref: params.currentHref,
            tutorialUrl: params.displayStep.url,
        })
    ) {
        return true
    }

    return params.displayStep.substeps.some(
        (substep) =>
            substep.url != null &&
            doesCurrentPageMatchTutorialUrl({
                currentHref: params.currentHref,
                tutorialUrl: substep.url,
            }),
    )
}

const OnboardingOverlayCard: FC<{
    config: OnboardingCardConfig
    currentHref: string
    headerAction: ReactNode
    actionError?: string | null
    position?: OverlayCardPosition
    anchorPosition?: OnboardingCardAnchorPosition | null
}> = ({
    config,
    currentHref,
    headerAction,
    actionError,
    position = 'bottom-left',
    anchorPosition,
}) => {
    const { logic: dragLogic, state: dragState } = useLogic({
        LogicClass: DraggableOverlayLogic,
        deps: { browserWindow: typeof window === 'undefined' ? null : window },
    })
    const optionStateSignature = config.options
        .map((option) => `${option.id}:${option.state}:${option.url}`)
        .join('|')
    const { logic: cardLogic, state: cardState } = useLogic({
        LogicClass: OnboardingOverlayCardLogic,
        deps: {},
        inputs: { currentHref, optionStateSignature },
    })
    const resolvedExpandedOptionId =
        config.options.find(
            (option) => option.id === cardState.expandedOptionId,
        )?.id ?? getDefaultExpandedOptionId(config.options)

    return (
        <Card
            className={cn(
                'fixed bottom-12.5 w-90',
                position === 'bottom-right' ? 'right-5' : 'left-5',
            )}
            onMouseDown={dragLogic.handleMouseDown}
            style={{
                maxWidth: 'calc(100vw - 40px)',
                zIndex: ONBOARDING_PROGRESS_OVERLAY_Z_INDEX,
                ...(anchorPosition != null
                    ? {
                          left: anchorPosition.left,
                          right: 'auto',
                          top: anchorPosition.top ?? 'auto',
                          bottom: anchorPosition.bottom ?? 'auto',
                      }
                    : {}),
                transform: `translate(${dragState.offsetX}px, ${-dragState.offsetY}px)`,
            }}
        >
            <div className="flex items-start justify-between gap-4 mb-3">
                <div className="flex flex-col pl-1">
                    <h3 className="m-0 text-xl">Memex Onboarding</h3>
                </div>
                {headerAction}
            </div>
            <div className="flex flex-col gap-2.5 mb-4">
                {config.options.map((option) => {
                    const isCompleted = option.state === 'completed'
                    const isExpanded = resolvedExpandedOptionId === option.id
                    const isCurrentPage = doesCurrentPageMatchTutorialUrl({
                        currentHref,
                        tutorialUrl: option.url,
                    })

                    return (
                        <Card
                            className=""
                            data-drag-exclude="true"
                            key={option.id}
                        >
                            <Button
                                variant="ghost"
                                className="w-full justify-between mb-2"
                                aria-label={`Show ${option.title} instructions`}
                                aria-expanded={isExpanded}
                                onClick={() =>
                                    cardLogic.expandOption(option.id)
                                }
                            >
                                <div className="flex items-center gap-2.5">
                                    <span
                                        className={cn(
                                            'size-2.5 shrink-0 rounded-full',
                                            isCompleted
                                                ? 'bg-primary'
                                                : option.state === 'in_progress'
                                                  ? 'bg-primary'
                                                  : 'bg-muted',
                                        )}
                                        aria-label={
                                            isCompleted
                                                ? 'Done'
                                                : option.state === 'in_progress'
                                                  ? 'In progress'
                                                  : 'Upcoming'
                                        }
                                    />
                                    <h4 className="m-0 text-sm">
                                        {option.title}
                                    </h4>
                                </div>
                                {(isExpanded || isCompleted) &&
                                    option.hotkey != null &&
                                    option.hotkey.length > 0 && (
                                        <KeyDisplay keys={option.hotkey} />
                                    )}
                            </Button>
                            {isExpanded && (
                                <div className="flex flex-col gap-2.5">
                                    <div className="m-0">
                                        {option.instruction}
                                    </div>
                                    {!isCurrentPage && (
                                        <div className="flex justify-end">
                                            <Button
                                                variant="outline"
                                                size="xs"
                                                onClick={(event) => {
                                                    event.stopPropagation()
                                                    window.location.assign(
                                                        option.url,
                                                    )
                                                }}
                                            >
                                                {'Open'}
                                            </Button>
                                        </div>
                                    )}
                                </div>
                            )}
                        </Card>
                    )
                })}
            </div>
            {actionError && (
                <Alert variant="error">
                    <AlertDescription>{actionError}</AlertDescription>
                </Alert>
            )}
            <div
                className="flex justify-between items-center gap-2.5 mt-3 empty:hidden *:flex-none"
                data-drag-exclude="true"
            >
                {config.actions.map((action) => (
                    <div
                        className={cn(
                            'flex flex-1',
                            action.label === 'Previous'
                                ? 'justify-start'
                                : 'justify-end',
                        )}
                        key={action.label}
                    >
                        <Button
                            className="cursor-pointer"
                            variant={
                                action.variant === 'primary'
                                    ? 'default'
                                    : 'outline'
                            }
                            size={
                                action.size === 'md' ? 'default' : action.size
                            }
                            disabled={action.disabled}
                            loading={action.loading}
                            onClick={action.onClick}
                        >
                            {action.label}
                        </Button>
                    </div>
                ))}
            </div>
        </Card>
    )
}

const PausedReminderOverlayCard: FC<{
    onFinish: () => void
    onContinue: () => void
    isFinishing: boolean
    finishError: string | null
}> = ({ onFinish, onContinue, isFinishing, finishError }) => {
    const { logic: dragLogic, state: dragState } = useLogic({
        LogicClass: DraggableOverlayLogic,
        deps: { browserWindow: typeof window === 'undefined' ? null : window },
    })

    return (
        <Card
            className="fixed right-5 bottom-19 w-80 z-10003 flex flex-col"
            onMouseDown={dragLogic.handleMouseDown}
            style={{
                maxWidth: 'calc(100vw - 40px)',
                transform: `translate(${dragState.offsetX}px, ${-dragState.offsetY}px)`,
            }}
        >
            <span className="text-xs text-muted-foreground">
                Onboarding paused
            </span>
            <h4 className="m-0">Your Memex setup is still waiting</h4>
            <p className="m-0">
                Finish onboarding to unlock every feature and pick up right
                where you left off.
            </p>
            {finishError && (
                <Alert variant="error">
                    <AlertDescription>{finishError}</AlertDescription>
                </Alert>
            )}
            <div
                className="flex items-center justify-end gap-2 self-end"
                data-drag-exclude="true"
            >
                <Button
                    variant="outline"
                    size="sm"
                    loading={isFinishing}
                    onClick={onFinish}
                >
                    {'Finish'}
                </Button>
                <Button variant="default" size="sm" onClick={onContinue}>
                    {'Continue'}
                </Button>
            </div>
        </Card>
    )
}

export const OnboardingResumeOverlay: FC<Props> = ({
    showActivationIntro = false,
    suppressProgressCard = false,
    showPausedReminder = false,
    portalRoot,
}) => {
    const context = useUIContext()
    const globalState = useLogicState(context.globalLogic)
    const rawPath = globalState.user?.onboardingPath
    const userShortcutActions = globalState.user?.settings?.shortcuts?.actions
    const path = rawPath ? normalizeOnboardingPath(rawPath) : null
    const isExtensionTutorialStarted =
        path?.progress[EXTENSION_ONBOARDING_STARTED_PROGRESS_ID] != null &&
        path.progress.questionnaire != null &&
        hasMemexExtensionInjection()
    const currentHref =
        typeof window !== 'undefined' ? window.location.href : ''
    const isOnTutorialTargetPage = isOnboardingTutorialUrl(currentHref)
    const isGetStartedPage = isMemexGetStartedPage(currentHref)
    const shortcutActions =
        userShortcutActions ?? SETTINGS_CONFIG.shortcuts.actions

    const resolved =
        path != null
            ? resolveOnboardingState({
                  path,
                  runtime: ONBOARDING_RUNTIME,
              })
            : null
    const resolvedCurrentStepId = resolved?.currentStepId ?? null
    const currentStepId =
        resolved &&
        isTutorialStepId(resolvedCurrentStepId) &&
        hasVisibleTutorialSubsteps(resolved.steps[resolvedCurrentStepId])
            ? resolvedCurrentStepId
            : null
    const tutorialStepIds =
        resolved?.stepOrder.filter((stepId): stepId is TutorialStepId =>
            isTutorialStepId(stepId),
        ) ?? []
    const actionableTutorialStepIds = tutorialStepIds.filter((stepId) =>
        hasVisibleTutorialSubsteps(resolved?.steps[stepId]),
    )
    const hasNoActionableTutorialSteps =
        tutorialStepIds.length > 0 && actionableTutorialStepIds.length === 0
    const firstContentStepId =
        resolved?.stepOrder.find(
            (stepId) => resolved.steps[stepId]?.kind === 'content',
        ) ?? null
    const isActivationTargetPage =
        firstContentStepId != null &&
        isOnDisplayTutorialPage({
            currentHref,
            displayStep: resolved?.steps[firstContentStepId] ?? null,
        })
    const isActivationIntroContext =
        isExtensionTutorialStarted &&
        showActivationIntro &&
        isActivationTargetPage &&
        !isGetStartedPage
    const { logic, state } = useLogic({
        LogicClass: OnboardingResumeOverlayLogic,
        deps: {},
        inputs: {
            context,
            browserWindow: typeof window === 'undefined' ? null : window,
            currentHref,
            path,
            isActivationIntroContext,
            hasNoActionableTutorialSteps,
        },
    })
    const { setCloseButtonElement } = logic
    const displayStepId =
        state.preferredStepId ??
        getDisplayStepForPage({
            currentStepId,
            tutorialStepIds: actionableTutorialStepIds,
            steps: resolved?.steps ?? {},
            currentHref,
        })
    const displayStep =
        displayStepId != null && resolved != null
            ? (resolved.steps[displayStepId] ?? null)
            : null
    const previousTutorialStepId =
        path == null || displayStepId == null
            ? null
            : getPreviousOnboardingStepId(
                  path,
                  displayStepId,
                  ONBOARDING_RUNTIME,
              )
    const nextTutorialStepId =
        path == null || displayStepId == null
            ? null
            : getNextOnboardingStepId(path, displayStepId, ONBOARDING_RUNTIME)
    const nextStepLabel = 'Next'
    const currentStepRequiresAction =
        displayStepId != null && displayStepId === currentStepId
    const isViewingNonCurrentResolvedStep =
        displayStepId != null &&
        resolvedCurrentStepId != null &&
        displayStepId !== resolvedCurrentStepId
    const isViewingNonTutorialCurrentStep =
        isViewingNonCurrentResolvedStep &&
        resolvedCurrentStepId != null &&
        !isTutorialStepId(resolvedCurrentStepId)
    const shouldRenderBottomRightCard =
        displayStepId === 'content-youtube' ||
        displayStepId === 'content-twitter' ||
        displayStepId === 'content-linkedin'
    const shouldRenderActivationIntro =
        isActivationIntroContext || state.isActivationIntroSequenceActive
    const shouldHoldActivationStepUI =
        // Keep the progress card hidden until the activation intro has fully
        // unmounted, including its exit animation.
        shouldRenderActivationIntro ||
        (suppressProgressCard && isActivationIntroContext)
    const isOnTutorialPage = isOnDisplayTutorialPage({
        currentHref,
        displayStep,
    })
    const isPersistedPaused = path != null && isOnboardingOverlayHidden(path)
    const isPaused = state.pausedOverride ?? isPersistedPaused

    const closeMenuOverlay = useResponsiveOverlay({
        kind: 'menu',
        isOpen: state.isCloseMenuOpen,
        targetRef: state.closeButtonElement,
        placement: 'bottom-end',
        portalContainer: portalRoot,
        zIndex: ONBOARDING_PROGRESS_OVERLAY_Z_INDEX + 1,
        onClose: logic.closeCloseMenu,
    })
    const introOverlay = useOverlay({
        kind: 'dialog',
        isOpen: isActivationIntroContext,
        documentSurface: portalRoot ? 'injected' : 'owned',
        portalContainer: portalRoot,
        zIndex: 1000,
        shouldClose: () => false,
    })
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
            {typeof document !== 'undefined'
                ? ReactDOM.createPortal(
                      <div className="fixed right-2.5 bottom-2.5 w-4.5 h-4.5 pointer-events-none z-1000" />,
                      portalRoot ?? document.body,
                  )
                : null}
        </>
    ) : null

    if (!path || !isExtensionTutorialStarted) {
        return null
    }

    if (
        path.status === 'aborted' ||
        path.progress.onboarding_complete != null
    ) {
        return null
    }

    if (shouldHoldActivationStepUI) {
        return activationIntroOverlay
    }

    if (isPaused) {
        if (!showPausedReminder) {
            return activationIntroOverlay
        }

        return (
            <>
                {activationIntroOverlay}
                <PausedReminderOverlayCard
                    onFinish={() => logic.finish(path)}
                    isFinishing={state.finishState === 'running'}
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
        )
    }

    if (displayStep == null) {
        if (!hasNoActionableTutorialSteps || !isOnTutorialTargetPage) {
            return activationIntroOverlay
        }

        const recoveryCardConfig: OnboardingCardConfig = {
            options: [
                {
                    id: 'onboarding-recovery',
                    title: 'Resume onboarding',
                    instruction:
                        'This tab is out of sync with your onboarding checklist. Open Get Started to load your latest questionnaire flow.',
                    url: getMemexUrl('/get-started'),
                    state: 'in_progress',
                },
            ],
            actions: [
                {
                    label: 'Open Get Started',
                    variant: 'primary',
                    onClick: logic.openGetStarted,
                },
            ],
        }

        return (
            <>
                {activationIntroOverlay}
                <OnboardingOverlayCard
                    config={recoveryCardConfig}
                    currentHref={currentHref}
                    headerAction={null}
                />
            </>
        )
    }

    if (!isOnTutorialPage) {
        return activationIntroOverlay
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
                        <MenuItem
                            closeOnClick={false}
                            onClick={() => logic.pause(path)}
                        >
                            Pause
                        </MenuItem>
                        <MenuItem
                            closeOnClick={false}
                            onClick={() => logic.finish(path)}
                        >
                            Finish
                        </MenuItem>
                    </MenuPopup>
                </Menu>
            )}
        </>
    )

    // The search step introduces one search type per card.
    const isSearchStep = displayStepId === 'search'
    const searchSubstepIndex = isSearchStep
        ? logic.getSearchSubstepIndex(
              displayStep,
              state.viewedSearchSubstepIndex,
          )
        : 0
    const visibleSubsteps = isSearchStep
        ? displayStep.substeps.slice(searchSubstepIndex, searchSubstepIndex + 1)
        : displayStep.substeps
    const hasPreviousCard =
        (isSearchStep && searchSubstepIndex > 0) ||
        isTutorialStepId(previousTutorialStepId)
    const nextParams = {
        path,
        displayStepId,
        displayStep,
        isViewingNonTutorialCurrentStep,
        resolvedCurrentStepId,
        currentStepRequiresAction,
        nextTutorialStepId,
    }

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
            state: isSearchStep ? ('in_progress' as const) : substep.status,
        })),
        actionAlign: 'spread',
        actions: [
            ...(hasPreviousCard
                ? [
                      {
                          label: 'Previous',
                          variant: 'secondary' as const,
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
                    isSearchStep &&
                    searchSubstepIndex === displayStep.substeps.length - 1
                        ? 'Finish'
                        : isViewingNonCurrentResolvedStep
                          ? 'Next'
                          : nextStepLabel,
                variant: 'primary' as const,
                loading:
                    state.nextState === 'running' ||
                    state.searchSubstepState === 'running' ||
                    state.completeState === 'running',
                onClick: () => {
                    void (isSearchStep
                        ? logic.nextSearchSubstep(nextParams)
                        : logic.next(nextParams))
                },
            },
        ],
    }

    // On the onboarding video the card points at the Summarize button, so wait until the action bar is visible.
    if (
        displayStepId === 'content-youtube' &&
        isOnboardingYoutubeUrl(currentHref) &&
        state.youtubeSummarizeAnchor == null
    ) {
        return activationIntroOverlay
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
                position={
                    shouldRenderBottomRightCard ? 'bottom-right' : 'bottom-left'
                }
                anchorPosition={
                    displayStepId === 'content-youtube'
                        ? state.youtubeSummarizeAnchor
                        : displayStepId === 'search'
                          ? state.dashboardSearchAnchor
                          : null
                }
            />
        </>
    )
}
