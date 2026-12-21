import { Effect } from 'effect'
import { createInitialOnboardingPath } from '@app/common/features/onboarding/utils'
import { Logic } from '@app/common/features/core/logic/logic'
import type {
    OnboardingPathDoc,
    OnboardingQuestionnaire,
    OnboardingStepId,
} from '@app/common/features/onboarding/types'
import { EXTENSION_ONBOARDING_QUERY_PARAM } from '@app/common/features/onboarding/constants'
import {
    applyOnboardingQuestionnaire,
    completeOnboardingStep,
    getNextOnboardingStepId,
    syncOnboardingExtensionState,
} from '@app/common/features/onboarding/flow'
import type { TaskName, TaskState } from '@app/common/features/core/logic/logic'
import type { Location, NavigateFunction } from 'react-router-dom'
import { buildAuthRedirectPath } from '@/features/auth'
import { buildLandingDemoPricingPath } from '@app/common/features/demo-mode/landing-demo-routing'
import type { ExtUIContextType } from '@/ui-scripts/types'
import { API_DOCS_URL } from '@/features/help/docs-url'
import {
    ANDROID_PLAY_STORE_URL,
    IOS_APP_STORE_URL,
} from '@/features/onboarding'
import {
    GetStartedView,
    MOBILE_FEATURE_INTRODUCTION_PAGE_COUNT,
    type CurrentUser,
} from './get-started-view'
import {
    buildDashboardSearchPath,
    DEFAULT_QUESTIONNAIRE,
    getGetStartedHashForStep,
    getInitialGetStartedPageLogicState,
    getSavedQuestionnaire,
    SETUP_SAVE_ERROR,
    isGetStartedOnboardingStep,
    tryStep,
} from './get-started-helpers'
import type {
    GetStartedPageDeps,
    GetStartedPageLogicDependencies,
    GetStartedPageLogicState,
    OnboardingQuestionnaireValidationErrors,
    ValueUpdater,
} from './get-started-types'

export {
    MOBILE_FEATURE_INTRODUCTION_PAGE_COUNT,
    type QuestionnairePageId,
} from './get-started-view'

export type {
    GetStartedPageDeps,
    GetStartedPageLogicDependencies,
    GetStartedPageLogicState,
    OnboardingQuestionnaireValidationErrors,
} from './get-started-types'

export class GetStartedPageLogic extends Logic<
    GetStartedPageDeps & { initialInputs: GetStartedPageLogicDependencies },
    GetStartedPageLogicState
> {
    hasUnsavedQuestionnaireChanges = false
    private refreshedMissingPathUserId: string | null = null
    private pendingQuestionnaireDraftSave: Promise<void> = Promise.resolve()
    private kindleLoginStartedForUserId: string | null = null
    private extensionTutorialStartedForUserId: string | null = null
    private pendingExtensionTutorialStart: Promise<void> | null = null
    private dashboardPreload: Promise<void> = Promise.resolve()
    private readonly pendingTasks = new Map<
        TaskName<GetStartedPageLogicState>,
        Promise<void>
    >()

    private runOnboardingTask<Result>(
        name: TaskName<GetStartedPageLogicState>,
        task: () => Promise<Result>,
    ): Promise<Result> {
        const run = async (): Promise<Result> => {
            if (this.signal.aborted) return task()
            let result!: Result
            let failure: { error: unknown } | undefined
            await this.executeTask(name, async () => {
                try {
                    result = await task()
                } catch (error) {
                    failure = { error }
                    throw error
                }
            })
            if (failure) throw failure.error
            return result
        }
        const previous = this.pendingTasks.get(name)
        const current = previous ? previous.then(run) : run()
        const settled = current.then(
            () => undefined,
            () => undefined,
        )
        this.pendingTasks.set(name, settled)
        void settled.then(() => {
            if (this.pendingTasks.get(name) === settled) {
                this.pendingTasks.delete(name)
            }
        })
        return current
    }

    constructor(
        deps: GetStartedPageDeps & {
            initialInputs: GetStartedPageLogicDependencies
        },
    ) {
        super({
            deps,

            initialState: getInitialGetStartedPageLogicState(),
        })
    }

    protected async onInitialize(): Promise<void> {
        this.dashboardPreload = this.deps.preloadDashboard()
        void this.reconcilePage()
    }

    protected onInputsChange(previous: GetStartedPageLogicDependencies): void {
        const next = this.currentInputs
        if (previous.user?.id !== next.user?.id) {
            this.hasUnsavedQuestionnaireChanges = false
        }
        if (
            previous.user !== next.user ||
            previous.hasAuthSession !== next.hasAuthSession ||
            previous.location !== next.location
        ) {
            void this.reconcilePage()
        }
    }

    /** The page's derived values for one state and inputs snapshot; render passes the subscribed ones. */
    getView(
        state: Readonly<GetStartedPageLogicState>,
        inputs: GetStartedPageLogicDependencies,
    ): GetStartedView {
        return new GetStartedView(state, inputs)
    }

    private get view(): GetStartedView {
        return this.getView(this.state, this.currentInputs)
    }

    setQuestionnaire = (
        update: ValueUpdater<OnboardingQuestionnaire>,
    ): void => {
        this.setState({
            questionnaire:
                typeof update === 'function'
                    ? update(this.state.questionnaire)
                    : update,
        })
    }

    setCurrentQuestionPage = (update: ValueUpdater<number>): void => {
        this.setState({
            currentQuestionPage:
                typeof update === 'function'
                    ? update(this.state.currentQuestionPage)
                    : update,
        })
    }

    setCurrentMobileFeatureIntroductionPage = (
        update: ValueUpdater<number>,
    ): void => {
        this.setState({
            currentMobileFeatureIntroductionPage:
                typeof update === 'function'
                    ? update(this.state.currentMobileFeatureIntroductionPage)
                    : update,
        })
    }

    setValidationErrors = (
        validationErrors: OnboardingQuestionnaireValidationErrors,
    ): void => {
        this.setState({ validationErrors })
    }

    handlePreviousMobileFeatureIntroduction = (): void => {
        this.setCurrentMobileFeatureIntroductionPage((current) =>
            Math.max(0, current - 1),
        )
    }

    handleNextMobileFeatureIntroduction = (): void => {
        if (
            this.state.currentMobileFeatureIntroductionPage ===
            MOBILE_FEATURE_INTRODUCTION_PAGE_COUNT - 1
        ) {
            this.setCurrentMobileFeatureIntroductionPage(
                MOBILE_FEATURE_INTRODUCTION_PAGE_COUNT,
            )
            return
        }
        this.setCurrentMobileFeatureIntroductionPage((current) => current + 1)
    }

    handleNext = (): Promise<void> =>
        this.executeTask('next', () => this.nextEffect())

    private nextEffect(): Effect.Effect<void, unknown> {
        let failureLog: string | null = null
        let showsSetupError = true
        return Effect.gen({ self: this }, function* () {
            const { currentQuestionPage, questionnaire } = this.state
            const { onboardingPath, stepId, currentUser } = this.view
            this.setValidationErrors({})

            if (currentQuestionPage < this.view.questionnairePageCount - 1) {
                if (onboardingPath && stepId === 'questionnaire') {
                    const nextPath = applyOnboardingQuestionnaire({
                        path: onboardingPath,
                        questionnaire,
                        now: new Date().toISOString(),
                        extensionInstalled: this.view.extensionInstalled,
                    })
                    if (onboardingPath.progress.questionnaire == null) {
                        delete nextPath.progress.questionnaire
                    }
                    this.persistQuestionnaireDraftInBackground(nextPath)
                    this.hasUnsavedQuestionnaireChanges = false
                }
                this.setCurrentQuestionPage((current) => current + 1)
                return
            }

            if (!onboardingPath || stepId !== 'questionnaire') return

            const nextPath = applyOnboardingQuestionnaire({
                path: onboardingPath,
                questionnaire,
                now: new Date().toISOString(),
                extensionInstalled: this.view.extensionInstalled,
            })

            if (
                this.view.isLandingDemoSignupConversion &&
                new URLSearchParams(this.currentInputs.location.search).get(
                    EXTENSION_ONBOARDING_QUERY_PARAM,
                ) !== '1'
            ) {
                failureLog =
                    'Failed to continue landing demo conversion onboarding'
                showsSetupError = false
                yield* tryStep(() =>
                    this.persistPath(nextPath, currentUser?.id ?? null),
                )
                if (this.view.currentUser?.id !== currentUser?.id) return
                this.hasUnsavedQuestionnaireChanges = false
                if (this.view.extensionInstalled) {
                    this.currentInputs.navigate(buildLandingDemoPricingPath(), {
                        replace: true,
                    })
                }
                return
            }

            if (this.view.isMobile) {
                failureLog = 'Failed to finish mobile onboarding'
                yield* tryStep(() => this.pendingQuestionnaireDraftSave)
                yield* tryStep(() =>
                    this.persistPath(nextPath, currentUser?.id ?? null),
                )
                if (this.view.currentUser?.id !== currentUser?.id) return
                this.hasUnsavedQuestionnaireChanges = false
                yield* this.completeOnboardingAndOpenDashboardEffect()
                return
            }

            failureLog = 'Failed to finish onboarding setup'
            yield* tryStep(() => this.pendingQuestionnaireDraftSave)
            const savedPath = yield* tryStep(() =>
                this.persistPath(nextPath, currentUser?.id ?? null),
            )
            if (this.view.currentUser?.id !== currentUser?.id) return
            this.hasUnsavedQuestionnaireChanges = false
            const tutorialUrl = this.view.getExtensionTutorialUrl(savedPath)
            if (tutorialUrl != null) {
                window.location.assign(tutorialUrl)
                return
            }
            yield* this.completeOnboardingAndOpenDashboardEffect()
        }).pipe(
            Effect.uninterruptible,
            Effect.tapError((error) =>
                Effect.sync(() => {
                    if (failureLog == null) return
                    if (showsSetupError) {
                        this.setValidationErrors({
                            features: SETUP_SAVE_ERROR,
                        })
                    }
                    console.error(failureLog, error)
                }),
            ),
        )
    }

    handlePrevious = (): void => {
        this.setValidationErrors({})
        this.setCurrentQuestionPage((current) => Math.max(0, current - 1))
    }

    handleInstallExtension = async (): Promise<void> => {
        return this.executeTask('installExtension', async () => {
            const installWindow = window.open('about:blank', '_blank')
            if (installWindow == null) {
                this.setValidationErrors({
                    features:
                        'Allow pop-ups for Memex, then try installing again.',
                })
                return
            }
            installWindow.opener = null
            const closeInstallWindow = () => installWindow.close()
            this.signal.addEventListener('abort', closeInstallWindow, {
                once: true,
            })

            try {
                const { onboardingPath: path, currentUser } = this.view
                if (
                    path != null &&
                    this.view.stepId === 'questionnaire' &&
                    this.view.currentQuestionnairePageId === 'browser-extension'
                ) {
                    const nextPath = applyOnboardingQuestionnaire({
                        path,
                        questionnaire: this.state.questionnaire,
                        now: new Date().toISOString(),
                    })
                    await this.pendingQuestionnaireDraftSave
                    await this.persistPath(nextPath, currentUser?.id ?? null)
                    if (this.view.currentUser?.id === currentUser?.id) {
                        this.hasUnsavedQuestionnaireChanges = false
                    }
                }
                installWindow.location.replace(
                    this.view.websiteDownloadInfo.href,
                )
            } catch (error) {
                installWindow?.close()
                this.setValidationErrors({
                    features: SETUP_SAVE_ERROR,
                })
                console.error(
                    'Failed to save onboarding before extension install',
                    error,
                )
                throw error
            } finally {
                this.signal.removeEventListener('abort', closeInstallWindow)
            }
        })
    }

    handleRefreshAfterInstall = (): void => {
        window.location.reload()
    }

    handleContinueMobileApp = async (): Promise<void> => {
        return this.runOnboardingTask('continueMobileApp', async () => {
            const path = this.view.onboardingPath
            if (!path || this.view.stepId !== 'mobile-app-share') return

            if (
                this.view.currentOnboardingStepId !== 'mobile-app-share' ||
                !this.view.currentUser
            ) {
                this.navigateToOnboardingStep(this.view.nextStepId)
                return
            }

            const nextPath = completeOnboardingStep(
                path,
                'mobile-app-share',
                new Date().toISOString(),
            )
            await this.currentInputs.context.bgModules.onboarding.saveCurrentOnboardingPath(
                nextPath,
            )
            this.updateLocalUser({ onboardingPath: nextPath })
            this.navigateToOnboardingStep(
                getNextOnboardingStepId(
                    nextPath,
                    'mobile-app-share',
                    this.view.onboardingRuntime,
                ),
            )
        })
    }

    handleContinueIntegrations = async (): Promise<void> => {
        return this.runOnboardingTask('continueIntegrations', () =>
            Effect.runPromise(this.continueIntegrationsEffect()),
        )
    }

    private continueIntegrationsEffect(): Effect.Effect<void, unknown> {
        return Effect.gen({ self: this }, function* () {
            const path = this.view.onboardingPath
            if (!path || this.view.stepId !== 'integrations-handoff') return

            if (path.status !== 'in_progress') {
                yield* this.openDashboard(this.view.dashboardPath)
                return
            }

            if (
                this.view.currentOnboardingStepId === 'integrations-handoff' &&
                this.view.currentUser
            ) {
                const nextPath = completeOnboardingStep(
                    path,
                    'integrations-handoff',
                    new Date().toISOString(),
                )
                yield* Effect.tryPromise({
                    try: () => this.persistPath(nextPath),
                    catch: (error) => error,
                })
            }

            yield* this.completeOnboardingAndOpenDashboardEffect()
        })
    }

    handlePreviousOnboardingWebsiteStep = (): void => {
        if (!this.view.onboardingPath || this.view.previousStepId == null)
            return
        this.navigateToOnboardingStep(this.view.previousStepId)
    }

    openIosAppStore = (): void => {
        window.open(IOS_APP_STORE_URL, '_blank', 'noopener,noreferrer')
    }

    openAndroidAppStore = (): void => {
        window.open(ANDROID_PLAY_STORE_URL, '_blank', 'noopener,noreferrer')
    }

    openApiDocs = (): void => {
        window.open(API_DOCS_URL, '_blank', 'noopener,noreferrer')
    }

    private reconcilePage(): Promise<void> {
        return Effect.runPromise(this.reconcilePageEffect())
    }

    private reconcilePageEffect(): Effect.Effect<void, unknown> {
        return Effect.gen({ self: this }, function* () {
            this.startKindleImportLoginFlowIfNeeded()
            this.syncQuestionnaireFromUser()
            this.redirectUnauthenticatedUser()
            this.recoverMissingOnboardingPath()
            yield* Effect.tryPromise({
                try: () => this.startExtensionTutorialIfNeeded(),
                catch: (error) => error,
            })
            this.syncExtensionInstallState()
            if (this.signal.aborted) return
            yield* this.syncRoute()
        })
    }

    private async startExtensionTutorialIfNeeded(): Promise<void> {
        const user = this.view.currentUser
        const path = this.view.onboardingPath
        if (
            user == null ||
            path == null ||
            path.status !== 'in_progress' ||
            path.progress.onboarding_complete != null ||
            !this.view.extensionInstalled ||
            this.view.isMobile ||
            new URLSearchParams(this.currentInputs.location.search).get(
                EXTENSION_ONBOARDING_QUERY_PARAM,
            ) !== '1'
        ) {
            return
        }

        if (this.extensionTutorialStartedForUserId === user.id) {
            await this.pendingExtensionTutorialStart
            return
        }
        this.extensionTutorialStartedForUserId = user.id
        this.pendingExtensionTutorialStart = this.runOnboardingTask(
            'extensionTutorialStart',
            async () => {
                try {
                    const startedPath =
                        await this.currentInputs.context.bgModules.onboarding.startExtensionTutorial()
                    if (
                        startedPath != null &&
                        this.view.currentUser?.id === user.id
                    ) {
                        this.updateLocalUser({ onboardingPath: startedPath })
                    }
                } catch (error) {
                    this.extensionTutorialStartedForUserId = null
                    this.setValidationErrors({
                        features:
                            'Could not start the extension tutorial. Refresh to try again.',
                    })
                    console.error('Failed to start extension onboarding', error)
                    throw error
                } finally {
                    this.pendingExtensionTutorialStart = null
                }
            },
        ).catch(() => undefined)
        await this.pendingExtensionTutorialStart
    }

    private startKindleImportLoginFlowIfNeeded(): void {
        const currentUser = this.view.currentUser
        if (
            !this.view.isKindleImportOnboarding ||
            !this.view.extensionInstalled ||
            !currentUser ||
            this.kindleLoginStartedForUserId === currentUser.id
        )
            return

        this.kindleLoginStartedForUserId = currentUser.id
        void this.runOnboardingTask('kindleLogin', () =>
            this.deps.startKindleImportLogin(this.currentInputs.context),
        )
            .catch((error) =>
                console.error('Failed to start Kindle login flow', error),
            )
            .finally(() =>
                Effect.runPromise(this.openDashboard(this.view.dashboardPath)),
            )
    }

    private syncQuestionnaireFromUser(): void {
        const currentUser = this.view.currentUser
        if (!currentUser) {
            this.hasUnsavedQuestionnaireChanges = false
            this.setQuestionnaire(DEFAULT_QUESTIONNAIRE)
            return
        }
        if (
            this.view.stepId === 'questionnaire' &&
            this.hasUnsavedQuestionnaireChanges
        )
            return
        this.setQuestionnaire(
            getSavedQuestionnaire(currentUser.onboardingPath?.questionnaire),
        )
    }

    private redirectUnauthenticatedUser(): void {
        if (this.currentInputs.context.globalState.hasAuthSession !== false)
            return
        this.currentInputs.navigate(
            buildAuthRedirectPath({
                pathname: '/get-started',
                search: this.currentInputs.location.search,
            }),
            { replace: true },
        )
    }

    private recoverMissingOnboardingPath(): void {
        const currentUser = this.view.currentUser
        if (!currentUser) {
            this.refreshedMissingPathUserId = null
            return
        }
        if (
            currentUser.onboardingPath != null ||
            this.refreshedMissingPathUserId === currentUser.id
        )
            return

        this.refreshedMissingPathUserId = currentUser.id
        void this.runOnboardingTask('recoverPath', async () => {
            const applyUser = (user: CurrentUser | null): void => {
                if (!user || this.view.currentUser?.id !== currentUser.id)
                    return
                this.currentInputs.context.globalLogic.acceptAuthenticatedUser(
                    user,
                )
            }
            try {
                const refreshedUser =
                    await this.currentInputs.context.bgModules.auth.refreshCurrentUser()
                if (refreshedUser?.onboardingPath != null) {
                    applyUser(refreshedUser)
                    return
                }
                await this.currentInputs.context.bgModules.auth.initializeUserFn()
                const initializedUser =
                    await this.currentInputs.context.bgModules.auth.refreshCurrentUser()
                if (initializedUser?.onboardingPath != null) {
                    applyUser(initializedUser)
                    return
                }
                const recoveredPath = createInitialOnboardingPath({
                    now: new Date().toISOString(),
                    platform: this.view.onboardingRuntime.platform,
                    userId: currentUser.id,
                    extensionInstalled:
                        this.view.onboardingRuntime.extensionInstalled,
                })
                await this.currentInputs.context.bgModules.onboarding.saveCurrentOnboardingPath(
                    recoveredPath,
                )
                applyUser({ ...currentUser, onboardingPath: recoveredPath })
            } catch (error) {
                console.error(
                    'Failed to recover onboarding path while loading get-started',
                    error,
                )
                throw error
            }
        }).catch(() => undefined)
    }

    private syncExtensionInstallState(): void {
        const path = this.view.onboardingPath
        if (path == null || path.status !== 'in_progress') return
        const synced = syncOnboardingExtensionState({
            path,
            extensionInstalled: this.view.extensionInstalled,
            now: new Date().toISOString(),
        })
        if (JSON.stringify(synced) !== JSON.stringify(path)) {
            void this.persistPath(synced).catch((error) => {
                console.error(
                    'Failed to save onboarding extension state',
                    error,
                )
            })
        }
    }

    private syncRoute(): Effect.Effect<void, unknown> {
        return Effect.gen({ self: this }, function* () {
            const path = this.view.onboardingPath
            if (!path) return
            if (this.view.shouldRouteLandingDemoConversionToPricing) {
                this.currentInputs.navigate(buildLandingDemoPricingPath(), {
                    replace: true,
                })
                return
            }
            if (this.view.shouldRedirectGetStartedToDashboard) {
                yield* this.openDashboard(this.view.dashboardPath)
                return
            }
            if (
                !this.view.isMobile &&
                !this.view.extensionInstalled &&
                path.progress.questionnaire != null
            ) {
                this.setCurrentQuestionPage(
                    this.view.questionnairePageCount - 1,
                )
                return
            }
            if (this.view.requestedHashStepId != null) {
                const expectedHash = getGetStartedHashForStep(
                    this.view.requestedHashStepId,
                )
                if (this.currentInputs.location.hash !== expectedHash) {
                    this.currentInputs.navigate(
                        {
                            pathname: '/get-started',
                            search: this.currentInputs.location.search,
                            hash: expectedHash,
                        },
                        { replace: true },
                    )
                }
                return
            }
            if (
                !isGetStartedOnboardingStep(this.view.currentOnboardingStepId)
            ) {
                const tutorialUrl = this.view.getExtensionTutorialUrl(path)
                if (tutorialUrl != null) {
                    window.location.assign(tutorialUrl)
                    return
                }
                if (
                    this.view.extensionInstalled &&
                    path.status === 'in_progress' &&
                    path.progress.onboarding_complete == null &&
                    path.progress['extension-tutorial-started'] == null &&
                    new URLSearchParams(this.currentInputs.location.search).get(
                        EXTENSION_ONBOARDING_QUERY_PARAM,
                    ) === '1'
                ) {
                    return
                }
                yield* this.openDashboard(this.view.dashboardPath)
                return
            }
            const expectedHash = getGetStartedHashForStep(this.view.stepId)
            if (this.currentInputs.location.hash !== expectedHash) {
                this.currentInputs.navigate(
                    {
                        pathname: '/get-started',
                        search: this.currentInputs.location.search,
                        hash: expectedHash,
                    },
                    { replace: true },
                )
            }
        })
    }

    private completeOnboardingAndOpenDashboardEffect(): Effect.Effect<
        void,
        unknown
    > {
        return Effect.gen({ self: this }, function* () {
            const result = yield* Effect.tryPromise({
                try: () =>
                    this.currentInputs.context.bgModules.onboarding.completeCurrentOnboarding(),
                catch: (error) => error,
            })
            if (result != null) {
                this.updateLocalUser({
                    onboardingPath: result.path,
                    entitlements: result.entitlements,
                })
            }
            yield* this.openDashboard(
                buildDashboardSearchPath(this.currentInputs.location.search),
            )
        })
    }

    /** The dashboard route renders nothing while its code loads, so this page stays until it is there. */
    private openDashboard(path: string): Effect.Effect<void, unknown> {
        return Effect.gen({ self: this }, function* () {
            yield* Effect.tryPromise({
                try: () => this.dashboardPreload,
                catch: (error) => error,
            })
            if (this.signal.aborted) return
            this.currentInputs.navigate(path, { replace: true })
        })
    }

    private updateLocalUser(params: {
        onboardingPath: OnboardingPathDoc
        entitlements?: CurrentUser['entitlements']
    }): void {
        const currentUser = this.view.currentUser
        if (!currentUser) return
        this.currentInputs.context.globalLogic.setCurrentUser({
            ...currentUser,
            onboardingPath: params.onboardingPath,
            ...(params.entitlements
                ? { entitlements: params.entitlements }
                : {}),
        })
    }

    private async persistPath(
        nextPath: OnboardingPathDoc,
        expectedUserId: string | null | undefined = this.view.currentUser?.id,
    ): Promise<OnboardingPathDoc> {
        if (expectedUserId == null) {
            throw new Error('Sign in to save onboarding.')
        }
        return this.runOnboardingTask('persistPath', async () => {
            const savedPath =
                await this.currentInputs.context.bgModules.onboarding.saveCurrentOnboardingPath(
                    nextPath,
                    { expectedUserId },
                )
            if (this.view.currentUser?.id === expectedUserId) {
                this.updateLocalUser({ onboardingPath: savedPath })
            }
            return savedPath
        })
    }

    private persistQuestionnaireDraftInBackground(
        nextPath: OnboardingPathDoc,
    ): void {
        const expectedUserId = this.view.currentUser?.id
        if (expectedUserId == null) return
        this.updateLocalUser({ onboardingPath: nextPath })
        const draftSave = this.pendingQuestionnaireDraftSave
            .catch(() => undefined)
            .then(() =>
                this.runOnboardingTask('questionnaireDraft', () =>
                    this.currentInputs.context.bgModules.onboarding.saveCurrentOnboardingPath(
                        nextPath,
                        { expectedUserId },
                    ),
                ),
            )
            .then(() => undefined)
            .catch((error) => {
                if (this.view.currentUser?.id === expectedUserId) {
                    this.hasUnsavedQuestionnaireChanges = true
                    console.error(
                        'Failed to persist onboarding questionnaire draft',
                        error,
                    )
                }
            })
        this.pendingQuestionnaireDraftSave = draftSave
    }

    private navigateToOnboardingStep(
        targetStepId: OnboardingStepId | null,
    ): void {
        if (this.signal.aborted || targetStepId == null) return
        if (isGetStartedOnboardingStep(targetStepId)) {
            this.currentInputs.navigate({
                pathname: '/get-started',
                search: this.currentInputs.location.search,
                hash: getGetStartedHashForStep(targetStepId),
            })
            return
        }
        this.currentInputs.navigate(this.view.dashboardPath)
    }
}
