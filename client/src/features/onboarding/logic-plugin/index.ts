import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import type { RpcEvent } from '@/features/web-extension-rpc/types'
import { LogicPlugin } from '@app/common/features/core/logic/logic-plugin'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type { ExtUIEvent } from '@/ui-scripts/types'
import type {
    OnboardingContentType,
    OnboardingPathDoc,
    OnboardingSubstepId,
} from '@app/common/features/onboarding/types'
import {
    EXTENSION_ONBOARDING_STARTED_PROGRESS_ID,
    isOnboardingTutorialUrl,
} from '@app/common/features/onboarding/constants'
import {
    doesUrlMatchGenericOnboardingContentType,
    isGenericOnboardingContentType,
    isOnboardingContentType,
} from '@app/common/features/onboarding/content-types'
import { isOnboardingOverlayHidden } from '@app/common/features/onboarding/utils'
import { hasMemexExtensionInjection } from '@/features/auth/utils/has-extension-injection'
import type {
    OnboardingBackgroundEvent,
    OnboardingBackgroundRemoteInterface,
} from '../background/types'

export interface OnboardingGlobalLogicPluginState {
    refreshPathState: TaskState
    refreshPathError: string | null
    isActiveOnboardingPage: boolean
    currentUrl: string | null
}

type OnboardingPluginEvent = Extract<
    ExtUIEvent,
    | { type: 'page_urlChanged' }
    | { type: 'onboarding_completeSubsteps' }
    | { type: 'entityCreated' }
    | { type: 'entityUpdated' }
>

type OnboardingRemote = Pick<
    OnboardingBackgroundRemoteInterface,
    'completeSubsteps' | 'getCurrentOnboardingPath' | 'trackContentSaved'
> & {
    events: {
        listen(
            listener: (event: OnboardingBackgroundEvent | RpcEvent) => void,
        ): () => void
    }
}

export interface OnboardingGlobalLogicPluginDependencies {
    logger: LoggerServiceInterface
    events: {
        listen(listener: (event: OnboardingPluginEvent) => void): () => void
    }
    onboarding: OnboardingRemote
    getCurrentUrl(): string
    getCurrentUserId(): string | undefined
    /**
     * The onboarding path in the signed-in user's profile, or undefined
     * before the profile has loaded.
     */
    getUserOnboardingPath(): OnboardingPathDoc | null | undefined
    applyTrackedOnboardingPath(onboardingPath: OnboardingPathDoc | null): void
}

export class OnboardingGlobalLogicPlugin extends LogicPlugin<
    OnboardingGlobalLogicPluginDependencies,
    OnboardingGlobalLogicPluginState
> {
    private unsubscribeUIEvents: (() => void) | null = null
    private unsubscribeBackgroundEvents: (() => void) | null = null
    private currentPath: OnboardingPathDoc | null = null
    private pollIntervalId: ReturnType<typeof setInterval> | null = null

    applyViewerBridgeSnapshot(
        update: Partial<OnboardingGlobalLogicPluginState>,
    ): void {
        this.setState(update)
    }

    constructor(
        private readonly dependencies: OnboardingGlobalLogicPluginDependencies,
    ) {
        super({
            deps: dependencies,
            initialState: {
                refreshPathState: 'pristine',
                refreshPathError: null,
                isActiveOnboardingPage: false,
                currentUrl: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.unsubscribeUIEvents = this.listen(
            this.dependencies.events,
            (event) => {
                if (event.type === 'page_urlChanged') {
                    void this.syncForCurrentPage(event.url)
                    return
                }

                if (event.type === 'onboarding_completeSubsteps') {
                    void this.completeSubsteps(event.substepIds)
                    return
                }

                if (
                    (event.type === 'entityCreated' ||
                        event.type === 'entityUpdated') &&
                    isOnboardingContentType(event.entity.type)
                ) {
                    void this.trackContentSaved(event.entity.type).catch(
                        (error) => {
                            this.deps.logger.error(
                                'Failed to track saved onboarding content',
                                { error },
                            )
                        },
                    )
                }
            },
        )

        this.unsubscribeBackgroundEvents = this.listen(
            this.dependencies.onboarding.events,
            (rpcEvent: OnboardingBackgroundEvent | RpcEvent) => {
                const event = (
                    rpcEvent.type === 'RPC_EVENT' ? rpcEvent.args[0] : rpcEvent
                ) as OnboardingBackgroundEvent

                if (
                    event.type === 'onboardingPathChanged' &&
                    (event.userId == null ||
                        event.userId === this.dependencies.getCurrentUserId())
                ) {
                    this.applyPath(event.onboardingPath)
                }
            },
        )
    }

    protected async onCleanup(): Promise<void> {
        this.unsubscribeUIEvents?.()
        this.unsubscribeUIEvents = null
        this.unsubscribeBackgroundEvents?.()
        this.unsubscribeBackgroundEvents = null
        this.stopPolling()
        this.currentPath = null
    }

    /** Re-evaluates the current page after the signed-in user's onboarding state changed. */
    async refreshForCurrentPage(): Promise<void> {
        await this.syncForCurrentPage(this.dependencies.getCurrentUrl())
    }

    async completeSubsteps(
        substepIds: OnboardingSubstepId[],
    ): Promise<OnboardingPathDoc | null> {
        if (!this.state.isActiveOnboardingPage || substepIds.length === 0) {
            return null
        }

        const signal = this.signal
        const nextPath = await this.dependencies.onboarding
            .completeSubsteps({
                substepIds,
            })
            .catch((error) => {
                this.deps.logger.error(
                    'Failed to complete onboarding substeps',
                    { error },
                )
                return null
            })

        if (nextPath && !signal.aborted) {
            this.applyPath(nextPath)
        }
        return nextPath
    }

    private async trackContentSaved(
        contentType: OnboardingContentType,
    ): Promise<void> {
        if (!this.state.isActiveOnboardingPage) {
            return
        }
        const signal = this.signal
        const { applyOnboardingContentSavedEvent } =
            await import('@app/common/features/onboarding/flow')
        if (!signal.aborted && !this.state.isActiveOnboardingPage) {
            return
        }
        if (!signal.aborted && this.currentPath) {
            this.applyPath(
                applyOnboardingContentSavedEvent({
                    path: this.currentPath,
                    contentType,
                    now: new Date().toISOString(),
                }),
            )
        }
        const nextPath = await this.dependencies.onboarding.trackContentSaved({
            contentType,
        })
        if (nextPath && !signal.aborted) {
            this.applyPath(nextPath)
        }
    }

    private async syncForCurrentPage(url: string): Promise<void> {
        if (this.signal.aborted) return
        const nextUrl = url.trim()
        const isTutorialPage = isOnboardingTutorialUrl(nextUrl)

        this.setState({
            isActiveOnboardingPage: isTutorialPage && this.isStartedTutorial(),
            currentUrl: nextUrl.length > 0 ? nextUrl : null,
        })

        this.updatePolling()
        if (!isTutorialPage) {
            return
        }

        // The profile carries the path, and path changes arrive as events.
        // Only an active extension tutorial can move on the server (it checks
        // for saved content), so any other path needs no second read.
        const userPath = this.dependencies.getUserOnboardingPath()
        if (
            userPath !== undefined &&
            !isActiveExtensionTutorialPath(userPath)
        ) {
            this.applyPath(userPath, { fromUserProfile: true })
            return
        }

        await this.refreshPath()
    }

    private async refreshPath(): Promise<void> {
        const signal = this.signal
        if (signal.aborted) return
        await this.executeTask('refreshPath', async () => {
            try {
                const onboardingPath =
                    await this.dependencies.onboarding.getCurrentOnboardingPath()
                if (!signal.aborted) {
                    this.applyPath(onboardingPath)
                }
            } catch (error) {
                if (!signal.aborted) {
                    this.deps.logger.error('Failed to sync onboarding state', {
                        error,
                    })
                    this.applyPath(null)
                }
                throw error
            }
        })
    }

    private applyPath(
        path: OnboardingPathDoc | null,
        options: { fromUserProfile?: boolean } = {},
    ): void {
        if (this.signal.aborted) return
        this.currentPath = path
        this.setState({
            isActiveOnboardingPage:
                this.isStartedTutorial() &&
                isOnboardingTutorialUrl(this.state.currentUrl ?? ''),
        })
        if (!options.fromUserProfile) {
            this.dependencies.applyTrackedOnboardingPath(path)
        }
        this.updatePolling()
    }

    private isStartedTutorial(): boolean {
        return (
            this.currentPath != null &&
            this.currentPath.status === 'in_progress' &&
            this.currentPath.progress[
                EXTENSION_ONBOARDING_STARTED_PROGRESS_ID
            ] != null &&
            this.currentPath.progress.questionnaire != null &&
            this.currentPath.progress.onboarding_complete == null &&
            !isOnboardingOverlayHidden(this.currentPath) &&
            hasMemexExtensionInjection()
        )
    }

    private async updatePolling(): Promise<void> {
        if (!this.state.isActiveOnboardingPage) {
            this.stopPolling()
            return
        }
        const signal = this.signal
        const { resolveOnboardingState } =
            await import('@app/common/features/onboarding/flow')
        if (signal.aborted || !this.state.isActiveOnboardingPage) return
        const resolved =
            this.currentPath != null
                ? resolveOnboardingState({ path: this.currentPath })
                : null
        const currentStep =
            resolved?.currentStepId != null
                ? resolved.steps[resolved.currentStepId]
                : null
        const contentType = currentStep?.contentType
        const shouldPoll =
            this.state.isActiveOnboardingPage &&
            contentType != null &&
            isGenericOnboardingContentType(contentType) &&
            doesUrlMatchGenericOnboardingContentType({
                url: this.state.currentUrl ?? '',
                contentType,
            })
        if (!shouldPoll) {
            this.stopPolling()
            return
        }
        if (this.pollIntervalId == null) {
            this.pollIntervalId = setInterval(() => {
                void this.refreshPath()
            }, 3000)
        }
    }

    private stopPolling(): void {
        if (this.pollIntervalId != null) {
            clearInterval(this.pollIntervalId)
            this.pollIntervalId = null
        }
    }
}

/** Mirrors the paths the background's getCurrentOnboardingPath can advance. */
function isActiveExtensionTutorialPath(
    path: OnboardingPathDoc | null,
): boolean {
    return (
        path != null &&
        path.status === 'in_progress' &&
        path.progress.onboarding_complete == null &&
        path.progress.questionnaire != null &&
        path.progress[EXTENSION_ONBOARDING_STARTED_PROGRESS_ID] != null
    )
}
