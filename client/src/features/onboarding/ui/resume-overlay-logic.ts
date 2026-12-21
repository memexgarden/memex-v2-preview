import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import type {
    OnboardingContentStepId,
    OnboardingPathDoc,
    OnboardingResolvedStep,
    OnboardingStepId,
} from '@app/common/features/onboarding/types'
import {
    completeOnboardingStep,
    finishOnboarding,
    getNextOnboardingStepId,
    getOnboardingStepEntryUrl,
    hideOnboardingOverlay,
    isOnboardingOverlayHidden,
    resumeOnboarding,
} from '@app/common/features/onboarding/flow'
import {
    isOnboardingLinkedInUrl,
    isOnboardingMemexDomainUrl,
    ONBOARDING_DASHBOARD_SEARCH_URL,
    isOnboardingMemexWikipediaUrl,
    isOnboardingRedditUrl,
    isOnboardingTikTokUrl,
    isOnboardingTwitterUrl,
    isOnboardingYoutubeUrl,
} from '@app/common/features/onboarding/constants'
import {
    doesUrlMatchGenericOnboardingContentType,
    isGenericOnboardingContentType,
    resolveGenericOnboardingContentTypeFromUrl,
} from '@app/common/features/onboarding/content-types'
import { getOnboardingContentTypeForStepId } from '@app/common/features/onboarding/flow-definitions'
import { getMemexUrl } from '@/utils/memex-url-utils'
import type { ExtUIContextType } from '@/ui-scripts/types'

export const ACTIVATION_INTRO_EXIT_DURATION_MS = 180

export const ONBOARDING_RUNTIME = {
    platform: 'desktop' as const,
    extensionInstalled: true,
}

export type TutorialStepId = OnboardingContentStepId | 'search'

export interface OnboardingResumeOverlayLogicDependencies {
    context: ExtUIContextType
    browserWindow: Window | null
    currentHref: string
    path: OnboardingPathDoc | null
    isActivationIntroContext: boolean
    hasNoActionableTutorialSteps: boolean
}

export interface OnboardingResumeOverlayLogicState {
    pauseState: TaskState
    pauseError: string | null
    resumeState: TaskState
    resumeError: string | null
    finishState: TaskState
    finishError: string | null
    nextState: TaskState
    nextError: string | null
    searchSubstepState: TaskState
    searchSubstepError: string | null
    completeState: TaskState
    completeError: string | null
    pausedOverride: boolean | null
    preferredStepId: TutorialStepId | null
    // The search step is shown one substep per card; null follows the first unfinished one.
    viewedSearchSubstepIndex: number | null
    isCloseMenuOpen: boolean
    isActivationIntroSequenceActive: boolean
    youtubeSummarizeAnchor: OnboardingCardAnchorPosition | null
    dashboardSearchAnchor: OnboardingCardAnchorPosition | null
    closeButtonElement: HTMLButtonElement | null
}

export interface OnboardingCardAnchorPosition {
    left: number
    top?: number
    bottom?: number
}

function isSameAnchorPosition(
    a: OnboardingCardAnchorPosition | null,
    b: OnboardingCardAnchorPosition | null,
): boolean {
    return a?.left === b?.left && a?.top === b?.top && a?.bottom === b?.bottom
}

const YOUTUBE_SUMMARIZE_BUTTON_SELECTOR = '[data-action-id="youtube-summarize"]'
const DASHBOARD_SEARCH_INPUT_SELECTOR =
    '[data-testid="dashboard-search-input-frame"]'
const ANCHOR_LOOKUP_INTERVAL_MS = 500
const ANCHORED_CARD_WIDTH_PX = 360
const ANCHORED_CARD_EDGE_PX = 20
const ANCHORED_CARD_GAP_PX = 16

export class OnboardingResumeOverlayLogic extends Logic<
    Record<never, never> & {
        initialInputs: OnboardingResumeOverlayLogicDependencies
    },
    OnboardingResumeOverlayLogicState
> {
    private activationIntroTimeoutId: number | null = null
    private anchorLookupIntervalId: number | null = null

    constructor(
        deps: Record<never, never> & {
            initialInputs: OnboardingResumeOverlayLogicDependencies
        },
    ) {
        const props = deps.initialInputs
        super({
            deps,
            initialState: {
                pauseState: 'pristine',
                pauseError: null,
                resumeState: 'pristine',
                resumeError: null,
                finishState: 'pristine',
                finishError: null,
                nextState: 'pristine',
                nextError: null,
                searchSubstepState: 'pristine',
                searchSubstepError: null,
                completeState: 'pristine',
                completeError: null,
                pausedOverride: null,
                preferredStepId: null,
                viewedSearchSubstepIndex: null,
                isCloseMenuOpen: false,
                isActivationIntroSequenceActive: props.isActivationIntroContext,
                youtubeSummarizeAnchor: null,
                dashboardSearchAnchor: null,
                closeButtonElement: null,
            },
        })
    }

    setCloseButtonElement = (
        closeButtonElement: HTMLButtonElement | null,
    ): void => {
        this.setState({ closeButtonElement })
    }

    protected async onInitialize(): Promise<void> {
        this.refreshOverlay()
    }

    protected onInputsChange(
        oldDeps: OnboardingResumeOverlayLogicDependencies,
    ): void {
        const newDeps = this.currentInputs
        if (
            oldDeps.currentHref === newDeps.currentHref &&
            oldDeps.path === newDeps.path &&
            oldDeps.isActivationIntroContext ===
                newDeps.isActivationIntroContext &&
            oldDeps.hasNoActionableTutorialSteps ===
                newDeps.hasNoActionableTutorialSteps
        ) {
            return
        }
        const currentHrefChanged = oldDeps.currentHref !== newDeps.currentHref
        const pathChanged =
            getPathSignature(oldDeps.path) !== getPathSignature(newDeps.path)
        const activationContextChanged =
            oldDeps.isActivationIntroContext !==
            newDeps.isActivationIntroContext
        const noActionableStepsChanged =
            oldDeps.hasNoActionableTutorialSteps !==
            newDeps.hasNoActionableTutorialSteps

        if (currentHrefChanged) {
            this.setState({
                preferredStepId: null,
                viewedSearchSubstepIndex: null,
            })
        }
        const persistedPauseChanged =
            oldDeps.path?.status !== newDeps.path?.status ||
            (oldDeps.path != null &&
                isOnboardingOverlayHidden(oldDeps.path)) !==
                (newDeps.path != null &&
                    isOnboardingOverlayHidden(newDeps.path))
        if (persistedPauseChanged) {
            this.setState({ pausedOverride: null })
        }

        if (
            currentHrefChanged ||
            pathChanged ||
            activationContextChanged ||
            noActionableStepsChanged
        ) {
            this.refreshOverlay()
        }
    }

    private refreshOverlay(): void {
        this.syncActivationIntroSequence()
        this.startAnchorLookup()
    }

    private disconnect(): void {
        if (this.activationIntroTimeoutId != null) {
            this.getBrowserWindow().clearTimeout(this.activationIntroTimeoutId)
            this.activationIntroTimeoutId = null
        }
        if (this.anchorLookupIntervalId != null) {
            this.getBrowserWindow().clearInterval(this.anchorLookupIntervalId)
            this.anchorLookupIntervalId = null
        }
    }

    protected async onCleanup(): Promise<void> {
        this.disconnect()
    }

    get isYoutubeOnboardingPage(): boolean {
        return isOnboardingYoutubeUrl(this.currentInputs.currentHref)
    }

    get isDashboardSearchPage(): boolean {
        return doesCurrentPageMatchTutorialUrl({
            currentHref: this.currentInputs.currentHref,
            tutorialUrl: ONBOARDING_DASHBOARD_SEARCH_URL,
        })
    }

    // The anchor elements mount after the overlay. Check their positions
    // every 500 ms until cleanup.
    private startAnchorLookup(): void {
        const browserWindow = this.currentInputs.browserWindow
        if (
            browserWindow == null ||
            (!this.isYoutubeOnboardingPage && !this.isDashboardSearchPage) ||
            this.anchorLookupIntervalId != null
        ) {
            return
        }
        const syncAnchors = () => {
            const youtubeSummarizeAnchor = this.isYoutubeOnboardingPage
                ? this.getAnchorPosition(
                      browserWindow,
                      YOUTUBE_SUMMARIZE_BUTTON_SELECTOR,
                      'above',
                  )
                : null
            const dashboardSearchAnchor = this.isDashboardSearchPage
                ? this.getAnchorPosition(
                      browserWindow,
                      DASHBOARD_SEARCH_INPUT_SELECTOR,
                      'below',
                  )
                : null
            if (
                !isSameAnchorPosition(
                    youtubeSummarizeAnchor,
                    this.state.youtubeSummarizeAnchor,
                ) ||
                !isSameAnchorPosition(
                    dashboardSearchAnchor,
                    this.state.dashboardSearchAnchor,
                )
            ) {
                this.setState({ youtubeSummarizeAnchor, dashboardSearchAnchor })
            }
        }
        syncAnchors()
        this.anchorLookupIntervalId = browserWindow.setInterval(
            syncAnchors,
            ANCHOR_LOOKUP_INTERVAL_MS,
        )
    }

    private getAnchorPosition(
        browserWindow: Window,
        selector: string,
        placement: 'above' | 'below',
    ): OnboardingCardAnchorPosition | null {
        const element =
            browserWindow.document.querySelector<HTMLElement>(selector)
        const rect = element?.getBoundingClientRect()
        if (
            rect == null ||
            rect.width === 0 ||
            rect.height === 0 ||
            rect.top >= browserWindow.innerHeight ||
            rect.bottom <= 0
        ) {
            return null
        }
        const centeredLeft =
            rect.left + rect.width / 2 - ANCHORED_CARD_WIDTH_PX / 2
        const maxLeft =
            browserWindow.innerWidth -
            ANCHORED_CARD_WIDTH_PX -
            ANCHORED_CARD_EDGE_PX
        const left = Math.round(
            Math.max(ANCHORED_CARD_EDGE_PX, Math.min(centeredLeft, maxLeft)),
        )
        return placement === 'above'
            ? {
                  left,
                  bottom: Math.round(
                      browserWindow.innerHeight -
                          rect.top +
                          ANCHORED_CARD_GAP_PX,
                  ),
              }
            : { left, top: Math.round(rect.bottom + ANCHORED_CARD_GAP_PX) }
    }

    toggleCloseMenu = (): void => {
        this.setState({ isCloseMenuOpen: !this.state.isCloseMenuOpen })
    }

    closeCloseMenu = (): void => {
        this.setState({ isCloseMenuOpen: false })
    }

    pause = async (path: OnboardingPathDoc | null): Promise<void> => {
        this.closeCloseMenu()
        if (path == null) {
            return
        }

        const nextPath = hideOnboardingOverlay(path, new Date().toISOString())
        await this.executeTask('pause', async () => {
            this.setState({ pausedOverride: true })

            try {
                await this.persistPath(nextPath)
            } catch (error) {
                this.setState({ pausedOverride: null })
                this.currentInputs.context.services.logger.error(
                    'Failed to persist paused onboarding state',
                    { error },
                )
                throw error
            }
        })
    }

    continue = async (params: {
        path: OnboardingPathDoc | null
        isPersistedPaused: boolean
        currentStepId: TutorialStepId | null
    }): Promise<void> => {
        await this.executeTask('resume', async () => {
            if (params.path != null && params.isPersistedPaused) {
                const nextPath = resumeOnboarding(params.path)
                this.setState({ pausedOverride: false })

                try {
                    await this.persistPath(nextPath)
                } catch (error) {
                    this.setState({ pausedOverride: null })
                    this.currentInputs.context.services.logger.error(
                        'Failed to persist resumed onboarding state',
                        { error },
                    )
                    throw error
                }
            }

            if (this.signal.aborted) return
            if (params.currentStepId != null) {
                this.goToStep(params.currentStepId, params.path)
            }
        })
    }

    finish = (path: OnboardingPathDoc | null): void => {
        this.closeCloseMenu()

        void this.executeTask('finish', async () => {
            try {
                if (path != null && path.status !== 'aborted') {
                    await this.persistPath({ ...path, status: 'aborted' })
                }
            } catch (error) {
                this.captureOnboardingError(error, 'finish')
                throw error
            }
            await this.closeCurrentTab()
        })
    }

    next = async (params: {
        path: OnboardingPathDoc | null
        displayStepId: TutorialStepId | null
        displayStep: OnboardingResolvedStep | null
        isViewingNonTutorialCurrentStep: boolean
        resolvedCurrentStepId: OnboardingStepId | null
        currentStepRequiresAction: boolean
        nextTutorialStepId: OnboardingStepId | null
    }): Promise<void> => {
        const {
            path,
            displayStepId,
            displayStep,
            isViewingNonTutorialCurrentStep,
            resolvedCurrentStepId,
            currentStepRequiresAction,
            nextTutorialStepId,
        } = params
        if (path == null || displayStepId == null || displayStep == null) {
            return
        }

        const signal = this.signal
        await this.executeTask('next', async () => {
            try {
                if (
                    isViewingNonTutorialCurrentStep &&
                    resolvedCurrentStepId != null
                ) {
                    this.goToResolvedStep(resolvedCurrentStepId, path)
                    return
                }

                if (currentStepRequiresAction && !displayStep.completedAt) {
                    const nextPath = completeOnboardingStep(
                        path,
                        displayStepId,
                        new Date().toISOString(),
                    )
                    const upcomingStepId = getNextOnboardingStepId(
                        nextPath,
                        displayStepId,
                        ONBOARDING_RUNTIME,
                    )
                    if (
                        upcomingStepId == null &&
                        nextPath.progress.onboarding_complete != null
                    ) {
                        await this.completeOnboardingAndOpenDashboard(
                            nextPath,
                            signal,
                        )
                        return
                    }

                    const persistedPath = await this.persistPath(nextPath)
                    if (signal.aborted) return
                    await this.goToNextStep(upcomingStepId, persistedPath)
                    return
                }

                await this.goToNextStep(nextTutorialStepId, path)
            } catch (error) {
                this.captureOnboardingError(error, 'next')
                throw error
            }
        })
    }

    getSearchSubstepIndex(
        step: OnboardingResolvedStep,
        viewedSearchSubstepIndex = this.state.viewedSearchSubstepIndex,
    ): number {
        if (viewedSearchSubstepIndex != null) {
            return Math.min(viewedSearchSubstepIndex, step.substeps.length - 1)
        }
        const firstUnfinishedIndex = step.substeps.findIndex(
            (substep) => substep.status !== 'completed',
        )
        return firstUnfinishedIndex >= 0
            ? firstUnfinishedIndex
            : step.substeps.length - 1
    }

    nextSearchSubstep = async (
        params: Parameters<OnboardingResumeOverlayLogic['next']>[0],
    ): Promise<void> => {
        const { path, displayStep } = params
        if (path == null || displayStep == null) {
            return
        }
        await this.executeTask('searchSubstep', async () => {
            const previousIndex = this.state.viewedSearchSubstepIndex
            const index = this.getSearchSubstepIndex(displayStep)
            try {
                if (index >= displayStep.substeps.length - 1) {
                    await this.completeOnboardingAndOpenDashboard(
                        finishOnboarding(
                            path,
                            'search',
                            new Date().toISOString(),
                        ),
                    )
                    return
                }
                this.setState({ viewedSearchSubstepIndex: index + 1 })
                const substep = displayStep.substeps[index]
                if (substep.status === 'completed') {
                    return
                }
                const { bgModules, globalLogic } = this.currentInputs.context
                const nextPath = await bgModules.onboarding.completeSubsteps({
                    substepIds: [substep.id],
                })
                if (this.signal.aborted) return
                const user = this.currentInputs.context.globalState.user
                if (nextPath != null && user != null) {
                    globalLogic.updateOnboardingPath(nextPath)
                }
            } catch (error) {
                if (this.state.viewedSearchSubstepIndex === index + 1) {
                    this.setState({ viewedSearchSubstepIndex: previousIndex })
                }
                this.captureOnboardingError(error, 'search-substep')
                throw error
            }
        })
    }

    previous = (params: {
        isSearchStep: boolean
        step: OnboardingResolvedStep
        path: OnboardingPathDoc
        previousTutorialStepId: OnboardingStepId | null
    }): void => {
        const { isSearchStep, step, path, previousTutorialStepId } = params
        const previousStepId = isTutorialStepId(previousTutorialStepId)
            ? previousTutorialStepId
            : null
        if (isSearchStep) {
            this.previousSearchSubstep({
                step,
                path,
                previousTutorialStepId: previousStepId,
            })
        } else if (previousStepId != null) {
            this.goToStep(previousStepId, path)
        }
    }

    private previousSearchSubstep = (params: {
        step: OnboardingResolvedStep
        path: OnboardingPathDoc
        previousTutorialStepId: TutorialStepId | null
    }): void => {
        const index = this.getSearchSubstepIndex(params.step)
        if (index > 0) {
            this.setState({ viewedSearchSubstepIndex: index - 1 })
            return
        }
        if (params.previousTutorialStepId != null) {
            this.goToStep(params.previousTutorialStepId, params.path)
        }
    }

    openGetStarted = (): void => {
        this.getBrowserWindow().location.assign(getMemexUrl('/get-started'))
    }

    goToStep = (
        targetStepId: TutorialStepId,
        path: OnboardingPathDoc | null,
    ): void => {
        if (path == null) {
            return
        }

        this.setState({ preferredStepId: targetStepId })
        const targetUrl = getOnboardingStepEntryUrl(
            path,
            targetStepId,
            ONBOARDING_RUNTIME,
        )
        const targetContentType =
            targetUrl == null
                ? null
                : resolveGenericOnboardingContentTypeFromUrl(targetUrl)
        const currentContentType = resolveGenericOnboardingContentTypeFromUrl(
            this.currentInputs.currentHref,
        )
        if (
            targetUrl != null &&
            ((targetContentType != null &&
                currentContentType !== targetContentType) ||
                !doesCurrentPageMatchTutorialUrl({
                    currentHref: this.currentInputs.currentHref,
                    tutorialUrl: targetUrl,
                }))
        ) {
            this.getBrowserWindow().location.assign(
                getOnboardingTutorialUrlForRuntime(targetUrl),
            )
        }
    }

    private syncActivationIntroSequence(): void {
        if (this.currentInputs.isActivationIntroContext) {
            if (this.activationIntroTimeoutId != null) {
                this.getBrowserWindow().clearTimeout(
                    this.activationIntroTimeoutId,
                )
                this.activationIntroTimeoutId = null
            }
            this.setState({ isActivationIntroSequenceActive: true })
            return
        }

        if (!this.state.isActivationIntroSequenceActive) {
            return
        }

        this.activationIntroTimeoutId = this.getBrowserWindow().setTimeout(
            () => {
                this.activationIntroTimeoutId = null
                this.setState({ isActivationIntroSequenceActive: false })
            },
            ACTIVATION_INTRO_EXIT_DURATION_MS,
        )
    }

    private async persistPath(
        nextPath: OnboardingPathDoc,
        options?: { expectedUserId: string },
        signal = this.signal,
    ): Promise<OnboardingPathDoc> {
        const { globalState, globalLogic, bgModules } =
            this.currentInputs.context
        const userId = options?.expectedUserId ?? globalState.user?.id
        if (userId == null) {
            throw new Error('Sign in to save onboarding progress')
        }

        const persistedPath =
            await bgModules.onboarding.saveCurrentOnboardingPath(
                nextPath,
                options,
            )
        if (
            !signal.aborted &&
            this.currentInputs.context.globalState.user?.id === userId
        ) {
            globalLogic.updateOnboardingPath(persistedPath)
        }
        return persistedPath
    }

    private async closeCurrentTab(): Promise<void> {
        const { onboarding } = this.currentInputs.context.bgModules
        if (typeof onboarding.closeCurrentTab === 'function') {
            try {
                await onboarding.closeCurrentTab()
                return
            } catch (error) {
                this.currentInputs.context.services.logger.error(
                    'Failed to close onboarding tab via RPC',
                    { error },
                )
            }
        }

        this.getBrowserWindow().close()
    }

    private goToResolvedStep(
        targetStepId: OnboardingStepId | null,
        path: OnboardingPathDoc,
    ): void {
        if (isTutorialStepId(targetStepId)) {
            this.goToStep(targetStepId, path)
            return
        }

        const fragmentByStepId: Partial<Record<OnboardingStepId, string>> = {
            'integrations-handoff': 'integrations',
            'mobile-app-share': 'mobile-app',
        }
        const fragment =
            targetStepId == null ? null : fragmentByStepId[targetStepId]
        this.getBrowserWindow().location.assign(
            fragment
                ? `${getMemexUrl('/get-started')}#${fragment}`
                : getMemexUrl('/get-started'),
        )
    }

    private async goToNextStep(
        targetStepId: OnboardingStepId | null,
        path: OnboardingPathDoc,
    ): Promise<void> {
        if (isTutorialStepId(targetStepId)) {
            this.goToStep(targetStepId, path)
            return
        }

        if (targetStepId == null && path.progress.onboarding_complete != null) {
            await this.completeOnboardingAndOpenDashboard()
            return
        }

        const fragmentByStepId: Partial<Record<OnboardingStepId, string>> = {
            'integrations-handoff': 'integrations',
            'mobile-app-share': 'mobile-app',
        }
        const fragment =
            targetStepId == null ? null : fragmentByStepId[targetStepId]
        if (fragment) {
            this.getBrowserWindow().location.assign(
                `${getMemexUrl('/get-started')}#${fragment}`,
            )
        }
    }

    private async completeOnboardingAndOpenDashboard(
        nextPath?: OnboardingPathDoc,
        signal = this.signal,
    ): Promise<void> {
        if (this.state.completeState === 'running') return
        const { bgModules, globalLogic, globalState } =
            this.currentInputs.context
        const userId = globalState.user?.id
        await this.executeTask('complete', async () => {
            try {
                const result =
                    await bgModules.onboarding.completeCurrentOnboarding()
                if (result == null) {
                    throw new Error('Onboarding progress is unavailable')
                }
                if (nextPath != null) {
                    if (userId == null) {
                        throw new Error('Sign in to save onboarding progress')
                    }
                    // Keep the overlay open until the completion request succeeds.
                    await this.persistPath(
                        nextPath,
                        { expectedUserId: userId },
                        signal,
                    )
                } else if (
                    !signal.aborted &&
                    this.currentInputs.context.globalState.user != null
                ) {
                    globalLogic.updateOnboardingPath(result.path)
                }
            } catch (error) {
                this.captureOnboardingError(error, 'complete')
                throw error
            }
        })
        if (
            signal.aborted ||
            this.state.completeState !== 'success' ||
            (nextPath != null &&
                this.currentInputs.context.globalState.user?.id !== userId)
        ) {
            return
        }
        // Already on the dashboard search: the card closes in place instead of reloading.
        if (this.isDashboardSearchPage) {
            return
        }
        this.getBrowserWindow().location.assign(
            getMemexUrl('/dashboard/search'),
        )
    }

    private captureOnboardingError(error: unknown, operation: string): void {
        this.currentInputs.context.bgModules.errorHandling.events.emitDetached({
            type: 'captureError',
            error: error instanceof Error ? error : new Error(String(error)),
            options: {
                context: `onboarding-resume-overlay:${operation}`,
                errorClass: 'red',
            },
        })
    }

    private getBrowserWindow(): Window {
        if (!this.currentInputs.browserWindow) {
            throw new Error(
                'Onboarding resume overlay requires a browser window',
            )
        }
        return this.currentInputs.browserWindow
    }
}

export function isTutorialStepId(
    stepId: OnboardingStepId | null,
): stepId is TutorialStepId {
    return (
        stepId != null &&
        (getOnboardingContentTypeForStepId(stepId) != null ||
            stepId === 'search')
    )
}

export function getOnboardingTutorialUrlForRuntime(url: string): string {
    if (!isOnboardingMemexDomainUrl(url)) {
        return url
    }
    const parsedUrl = new URL(url)
    return getMemexUrl(
        `${parsedUrl.pathname}${parsedUrl.search}${parsedUrl.hash}`,
    )
}

function getPathSignature(path: OnboardingPathDoc | null): string | null {
    return path == null ? null : JSON.stringify(path)
}

export function doesCurrentPageMatchTutorialUrl(params: {
    currentHref: string
    tutorialUrl: string | null
}): boolean {
    if (!params.tutorialUrl) {
        return false
    }

    const genericContentType = resolveGenericOnboardingContentTypeFromUrl(
        params.tutorialUrl,
    )
    if (
        genericContentType != null &&
        isGenericOnboardingContentType(genericContentType)
    ) {
        return doesUrlMatchGenericOnboardingContentType({
            url: params.currentHref,
            contentType: genericContentType,
        })
    }

    const isDirectPrefixMatch = params.currentHref
        .trim()
        .toLowerCase()
        .startsWith(params.tutorialUrl.trim().toLowerCase())
    if (isDirectPrefixMatch) {
        return true
    }

    // Memex pages run on the runtime origin (e.g. localhost), so they match by path.
    if (isOnboardingMemexDomainUrl(params.tutorialUrl)) {
        return isSameMemexPagePath(params.currentHref, params.tutorialUrl)
    }

    if (isOnboardingMemexWikipediaUrl(params.tutorialUrl)) {
        return isOnboardingMemexWikipediaUrl(params.currentHref)
    }
    if (isOnboardingYoutubeUrl(params.tutorialUrl)) {
        return isOnboardingYoutubeUrl(params.currentHref)
    }
    if (isOnboardingTwitterUrl(params.tutorialUrl)) {
        return isOnboardingTwitterUrl(params.currentHref)
    }
    if (isOnboardingRedditUrl(params.tutorialUrl)) {
        return isOnboardingRedditUrl(params.currentHref)
    }
    if (isOnboardingTikTokUrl(params.tutorialUrl)) {
        return isOnboardingTikTokUrl(params.currentHref)
    }
    if (isOnboardingLinkedInUrl(params.tutorialUrl)) {
        return isOnboardingLinkedInUrl(params.currentHref)
    }

    return false
}

function isSameMemexPagePath(
    currentHref: string,
    tutorialUrl: string,
): boolean {
    try {
        const currentUrl = new URL(currentHref)
        const runtimeUrl = new URL(
            getOnboardingTutorialUrlForRuntime(tutorialUrl),
        )
        return (
            currentUrl.origin === runtimeUrl.origin &&
            currentUrl.pathname.replace(/\/$/, '') ===
                runtimeUrl.pathname.replace(/\/$/, '')
        )
    } catch {
        return false
    }
}
