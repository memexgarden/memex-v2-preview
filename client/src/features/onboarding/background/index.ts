import type { BackgroundModuleDeps } from '@/background-worker/common'
import { LogicWithRPC } from '@/features/web-extension-rpc/stateful-logic/logic'
import { sleep } from '@/utils/sleep'
import {
    isMemexGetStartedPage,
    isMemexUrl,
    isMemexPage,
    getMemexUrl,
} from '@/utils/memex-url-utils'
import { buildSharedExternalUrlPath } from '@app/common/features/sharing/shared-link-url'
import { detectContentType } from '@/utils/page-interactions'
import type { UsageEntitlement } from '@app/common/features/entitlements/storage/types'
import type { CompleteOnboardingOutput } from '@app/common/features/onboarding/cloud-functions/types'
import {
    applyOnboardingContentSavedEvent,
    applyOnboardingQuestionnaire,
    applyOnboardingActionEvent,
    applyOnboardingAnnotationEvent,
    applyOnboardingOfferAction,
    applyOnboardingSummarizeEvent,
    completeOnboardingSubsteps,
    ONBOARDING_OVERLAY_PAUSED_PROGRESS_ID,
    resolveOnboardingState,
    validateOnboardingQuestionnaire,
} from '@app/common/features/onboarding/flow'
import type {
    OnboardingContentType,
    OnboardingPathDoc,
    OnboardingSubstepId,
} from '@app/common/features/onboarding/types'
import { EXTENSION_ONBOARDING_QUERY_PARAM } from '@app/common/features/onboarding/extension-progress'
import { getOnboardingContentTypesForSelection } from '@app/common/features/onboarding/content-types'
import type { UserDoc } from '@app/common/features/users/types'
import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import { resolveOnboardingFlowTargetFromUrl } from '../flow-definitions'
import type {
    OnboardingBackgroundEvent,
    OnboardingBackgroundRemoteInterface,
    OnboardingBackgroundState,
} from './types'
import type { OnboardingStorage } from '../storage/onboarding-storage'

export interface Deps extends BackgroundModuleDeps {
    onboardingStorage: OnboardingStorage
    skipExtensionSetup: boolean
    updateCachedCurrentUserOnboardingPath: (
        onboardingPath: OnboardingPathDoc,
        expectedUserId?: string,
    ) => Promise<void>
}

export function setupExtensionInstallAuthNavigation({
    webExtAPIs,
    logger,
}: {
    webExtAPIs: typeof chrome
    logger: LoggerServiceInterface
}): void {
    webExtAPIs.runtime.onInstalled.addListener((details) => {
        if (details.reason !== 'install') {
            return
        }

        void openExtensionOnboarding(webExtAPIs).catch((error) => {
            logger.error('Failed to open extension onboarding', { error })
        })
    })
}

async function openExtensionOnboarding(
    webExtAPIs: typeof chrome,
): Promise<void> {
    const { tabs } = webExtAPIs
    // The auth page syncs the web login into the extension; the auth background then hands off to the tutorial.
    const onboardingUrl = getMemexUrl(
        `/auth?${EXTENSION_ONBOARDING_QUERY_PARAM}=1`,
    )
    const existingTabs = await tabs.query({})
    const getStartedTab = existingTabs.find((tab) => {
        const tabUrl = tab.url ?? tab.pendingUrl
        return (
            tab.id != null &&
            typeof tabUrl === 'string' &&
            isMemexGetStartedPage(tabUrl)
        )
    })

    if (getStartedTab?.id != null) {
        await tabs.update(getStartedTab.id, {
            url: onboardingUrl,
            active: true,
        })
        return
    }
    await tabs.create({ url: onboardingUrl, active: true })
}

function resolvePdfSourceUrlFromTabUrl(tabUrl: string): string | null {
    const trimmedUrl = tabUrl.trim()
    if (!trimmedUrl) {
        return null
    }

    if (detectContentType(trimmedUrl) === 'pdf') {
        return trimmedUrl
    }

    try {
        const parsedUrl = new URL(trimmedUrl)
        const pathname = parsedUrl.pathname.toLowerCase()

        if (parsedUrl.hostname.toLowerCase() === 'arxiv.org') {
            if (pathname.startsWith('/pdf/')) {
                return trimmedUrl
            }
        }

        const embeddedPdfSrc =
            parsedUrl.protocol === 'chrome-extension:'
                ? parsedUrl.searchParams.get('src')
                : null
        if (embeddedPdfSrc?.trim()) {
            const decodedPdfSrc = decodeURIComponent(embeddedPdfSrc.trim())
            return resolvePdfSourceUrlFromTabUrl(decodedPdfSrc)
        }
    } catch {
        return null
    }

    return null
}

export function resolvePdfViewerRedirectUrlForAction(params: {
    tabUrl?: string
}): string | null {
    const trimmedUrl = params.tabUrl?.trim()
    if (!trimmedUrl) {
        return null
    }

    const pdfSourceUrl = resolvePdfSourceUrlFromTabUrl(trimmedUrl)
    if (!pdfSourceUrl) {
        return null
    }

    try {
        const parsedUrl = new URL(pdfSourceUrl)
        if (
            isMemexUrl(pdfSourceUrl) &&
            parsedUrl.pathname.replace(/\/$/, '') === '/read'
        ) {
            return null
        }
    } catch {
        return null
    }

    return getMemexUrl(
        buildSharedExternalUrlPath({ url: pdfSourceUrl, mode: 'notes' }),
    )
}

export class OnboardingBackground extends LogicWithRPC<
    Deps,
    OnboardingBackgroundState,
    OnboardingBackgroundEvent,
    OnboardingBackgroundRemoteInterface
> {
    remoteInterface!: OnboardingBackgroundRemoteInterface
    private inFlightInjectChecks = new Map<number, Promise<void>>()
    private pendingPathUpdate: Promise<unknown> = Promise.resolve()
    private hasReloadCommandListener = false

    constructor(deps: Deps) {
        super({ deps, initialState: {} })
        this.remoteInterface = {
            events: this.events,
            openOptionsPage: this.openOptionsPage,
            getCurrentOnboardingPath: this.getCurrentOnboardingPath,
            saveCurrentOnboardingPath: this.saveCurrentOnboardingPath,
            completeSubsteps: this.completeSubsteps,
            trackAction: this.trackAction,
            trackContentSaved: this.trackContentSaved,
            startExtensionTutorial: this.startExtensionTutorial,
            trackAnnotationSave: this.trackAnnotationSave,
            trackTwitterInteraction: this.trackTwitterInteraction,
            trackSummarizeStart: this.trackSummarizeStart,
            applyCurrentOfferAction: this.applyCurrentOfferAction,
            completeCurrentOnboarding: this.completeCurrentOnboarding,
            getTabId: this.getTabId,
            closeCurrentTab: this.closeCurrentTab,
            simulateUpdate: this.simulateUpdate,
            requestAutoUpdatePermission: this.requestAutoUpdatePermission,
            onAutoUpdatePermissionGranted: this.onAutoUpdatePermissionGranted,
        }
    }

    getCurrentOnboardingPath = async (): Promise<OnboardingPathDoc | null> => {
        const userId = (await this.deps.services.auth.getCurrentUser())?.uid
        if (!userId) {
            return null
        }

        const user = await this.deps.storage.user.getUser(userId)
        const path = user?.onboardingPath
        if (
            path == null ||
            path.status !== 'in_progress' ||
            path.progress.onboarding_complete != null ||
            path.progress.questionnaire == null ||
            path.progress['extension-tutorial-started'] == null
        ) {
            return path ?? null
        }

        const resolved = resolveOnboardingState({ path })
        const step =
            resolved.currentStepId == null
                ? null
                : resolved.steps[resolved.currentStepId]
        const contentType = step?.contentType
        if (
            contentType == null ||
            !step?.substeps.some((substep) =>
                substep.id.startsWith('save-content-'),
            )
        ) {
            return path
        }

        const startedAt = Date.parse(
            path.progress['extension-tutorial-started'],
        )
        if (!Number.isFinite(startedAt)) return path
        const contentTypes = getOnboardingContentTypesForSelection(contentType)
        if (contentTypes.length === 0) return path
        const savedContent =
            await this.deps.storage.pageInteractions.getLatestContentEntities(
                {
                    limit: 1,
                    filters: {
                        tag_ids: [],
                        contentTypes,
                        timeRange: { start: startedAt },
                    },
                },
                userId,
            )
        if (savedContent.length === 0) return path
        return (await this.trackContentSaved({ contentType })) ?? path
    }

    private withCurrentOnboardingPath = async <T>(params: {
        update: (context: {
            userId: string
            path: OnboardingPathDoc
            entitlements: UsageEntitlement | null
        }) => Promise<{
            path: OnboardingPathDoc
            entitlements?: UsageEntitlement | null
            result: T
        } | null>
    }): Promise<T | null> => {
        const update = this.pendingPathUpdate
            .catch(() => undefined)
            .then(() => this.updateCurrentOnboardingPath(params))
        this.pendingPathUpdate = update
        return update
    }

    private updateCurrentOnboardingPath = async <T>(params: {
        update: (context: {
            userId: string
            path: OnboardingPathDoc
            entitlements: UsageEntitlement | null
        }) => Promise<{
            path: OnboardingPathDoc
            entitlements?: UsageEntitlement | null
            result: T
        } | null>
    }): Promise<T | null> => {
        const authUser = await this.deps.services.auth.getCurrentUser()
        if (!authUser?.uid) {
            throw new Error('User ID is required')
        }

        const user = await this.deps.storage.user.getUser(authUser.uid)
        if (!user?.onboardingPath) {
            return null
        }

        const updateResult = await params.update({
            userId: authUser.uid,
            path: user.onboardingPath,
            entitlements: user.entitlements ?? null,
        })
        if (!updateResult) {
            return null
        }

        const updates: Partial<UserDoc> = {
            onboardingPath: updateResult.path,
        }
        if (updateResult.entitlements !== undefined) {
            updates.entitlements = updateResult.entitlements ?? undefined
        }
        await this.deps.storage.user.updateUser(authUser.uid, updates)
        await this.deps.updateCachedCurrentUserOnboardingPath(updateResult.path)
        this.events.emitDetached({
            type: 'onboardingPathChanged',
            onboardingPath: updateResult.path,
        })
        return updateResult.result
    }

    saveCurrentOnboardingPath = (
        path: OnboardingPathDoc,
        options?: { expectedUserId: string },
    ): Promise<OnboardingPathDoc> => {
        const save = this.pendingPathUpdate
            .catch(() => undefined)
            .then(() => this.persistCurrentOnboardingPath(path, options))
        this.pendingPathUpdate = save
        return save
    }

    private async persistCurrentOnboardingPath(
        path: OnboardingPathDoc,
        options?: { expectedUserId: string },
    ): Promise<OnboardingPathDoc> {
        const userId = (await this.deps.services.auth.getCurrentUser())?.uid
        if (!userId) {
            throw new Error('User ID is required')
        }
        if (options && options.expectedUserId !== userId) {
            throw new Error('The account changed before saving onboarding.')
        }

        const currentUser = await this.deps.storage.user.getUser(userId)
        const currentProgress = currentUser?.onboardingPath?.progress ?? {}
        // UI contexts can hold a stale path (e.g. a poll that resolved after a save), so
        // recorded progress is never dropped. Only the pause flag is meant to be removed.
        const preservedProgress = Object.fromEntries(
            Object.entries(currentProgress).filter(
                ([progressId, completedAt]) =>
                    progressId !== ONBOARDING_OVERLAY_PAUSED_PROGRESS_ID &&
                    completedAt != null &&
                    path.progress[progressId as keyof typeof path.progress] ==
                        null,
            ),
        )
        if (Object.keys(preservedProgress).length > 0) {
            path = {
                ...path,
                progress: { ...path.progress, ...preservedProgress },
            }
        }

        await this.deps.storage.user.updateUser(userId, {
            onboardingPath: path,
        })
        await this.deps.updateCachedCurrentUserOnboardingPath(path, userId)
        this.events.emitDetached({
            type: 'onboardingPathChanged',
            onboardingPath: path,
            userId,
        })

        return path
    }

    completeSubsteps = async (params: {
        substepIds: OnboardingSubstepId[]
    }): Promise<OnboardingPathDoc | null> => {
        return this.withCurrentOnboardingPath({
            update: async ({ path }) => {
                const nextPath = completeOnboardingSubsteps({
                    path,
                    substepIds: params.substepIds,
                    now: new Date().toISOString(),
                })

                return {
                    path: nextPath,
                    result: nextPath,
                }
            },
        })
    }

    trackAnnotationSave = async (params: {
        newSelectors: Array<{
            id: string
            metadata: Record<string, unknown>
            targetContentId: string
        }>
    }): Promise<OnboardingPathDoc | null> => {
        return this.withCurrentOnboardingPath({
            update: async ({ path, userId }) => {
                let nextPath = path

                for (const selector of params.newSelectors) {
                    const selectorType =
                        typeof selector.metadata.selector_type === 'string'
                            ? selector.metadata.selector_type
                            : null
                    const [targetEntityByContentId] =
                        await this.deps.storage.pageInteractions.getContentEntitiesByIds(
                            [selector.targetContentId],
                            { user_id: userId },
                        )
                    const targetEntity =
                        targetEntityByContentId ??
                        (await this.deps.storage.pageInteractions.getContentEntityByUserLibraryId(
                            selector.targetContentId,
                            userId,
                        ))
                    const targetUrl =
                        targetEntity && 'url' in targetEntity
                            ? String(targetEntity.url ?? '')
                            : ''

                    if (
                        selectorType === 'text_selector' &&
                        resolveOnboardingFlowTargetFromUrl(targetUrl) === 'web'
                    ) {
                        nextPath = applyOnboardingAnnotationEvent({
                            path: nextPath,
                            event: {
                                kind: 'page-highlight',
                                url: targetUrl,
                            },
                            now: new Date().toISOString(),
                        })
                        continue
                    }

                    if (selectorType === 'media_range') {
                        nextPath = applyOnboardingAnnotationEvent({
                            path: nextPath,
                            event: {
                                kind: 'youtube-note',
                                selectorType: 'media_range',
                                startTime:
                                    typeof selector.metadata.start_time ===
                                    'number'
                                        ? selector.metadata.start_time
                                        : undefined,
                                endTime:
                                    typeof selector.metadata.end_time ===
                                    'number'
                                        ? selector.metadata.end_time
                                        : null,
                            },
                            now: new Date().toISOString(),
                        })
                        continue
                    }

                    if (selectorType === 'video_screenshot') {
                        nextPath = applyOnboardingAnnotationEvent({
                            path: nextPath,
                            event: {
                                kind: 'youtube-note',
                                selectorType: 'video_screenshot',
                            },
                            now: new Date().toISOString(),
                        })
                    }
                }

                return {
                    path: nextPath,
                    result: nextPath,
                }
            },
        })
    }

    trackAction = async (params: {
        action: 'save-page' | 'tag-page' | 'open-search' | 'save-image'
        url?: string
    }): Promise<OnboardingPathDoc | null> => {
        return this.withCurrentOnboardingPath({
            update: async ({ path }) => {
                const nextPath = applyOnboardingActionEvent({
                    path,
                    event: {
                        kind: params.action,
                        url: params.url,
                    },
                    now: new Date().toISOString(),
                })

                return {
                    path: nextPath,
                    result: nextPath,
                }
            },
        })
    }

    trackContentSaved = async (params: {
        contentType: OnboardingContentType
    }): Promise<OnboardingPathDoc | null> => {
        return this.withCurrentOnboardingPath({
            update: async ({ path }) => {
                const nextPath = applyOnboardingContentSavedEvent({
                    path,
                    contentType: params.contentType,
                    now: new Date().toISOString(),
                })
                if (JSON.stringify(nextPath) === JSON.stringify(path)) {
                    return null
                }
                return { path: nextPath, result: nextPath }
            },
        })
    }

    startExtensionTutorial = async (): Promise<OnboardingPathDoc | null> => {
        return this.withCurrentOnboardingPath({
            update: async ({ path }) => {
                if (
                    path.status !== 'in_progress' ||
                    path.progress.onboarding_complete != null
                ) {
                    return null
                }
                const now = new Date().toISOString()
                const completedQuestionnairePath =
                    validateOnboardingQuestionnaire(path.questionnaire).isValid
                        ? applyOnboardingQuestionnaire({
                              path,
                              questionnaire: path.questionnaire,
                              now,
                          })
                        : path
                const nextPath = {
                    ...completedQuestionnairePath,
                    progress: {
                        ...completedQuestionnairePath.progress,
                        'extension-tutorial-started':
                            path.progress['extension-tutorial-started'] ?? now,
                    },
                }
                return { path: nextPath, result: nextPath }
            },
        })
    }

    trackTwitterInteraction = async (params: {
        url: string
        interaction: 'save' | 'like' | 'bookmark' | 'retweet'
    }): Promise<OnboardingPathDoc | null> => {
        return this.withCurrentOnboardingPath({
            update: async ({ path }) => {
                const nextPath = applyOnboardingAnnotationEvent({
                    path,
                    event: {
                        kind: 'twitter-interaction',
                        url: params.url,
                        interaction: params.interaction,
                    },
                    now: new Date().toISOString(),
                })

                return {
                    path: nextPath,
                    result: nextPath,
                }
            },
        })
    }

    trackSummarizeStart = async (params: {
        url: string
    }): Promise<OnboardingPathDoc | null> => {
        return this.withCurrentOnboardingPath({
            update: async ({ path }) => {
                const target = resolveOnboardingFlowTargetFromUrl(params.url)
                if (!target) {
                    return null
                }

                const nextPath = applyOnboardingSummarizeEvent({
                    path,
                    event: {
                        kind: 'summarize-thread-started',
                        target,
                    },
                    now: new Date().toISOString(),
                })

                return {
                    path: nextPath,
                    result: nextPath,
                }
            },
        })
    }

    applyCurrentOfferAction = (params: {
        action: 'dismiss' | 'checkout-start' | 'checkout-success'
    }) => {
        const update = this.pendingPathUpdate
            .catch(() => undefined)
            .then(() => this.applyOfferAction(params))
        this.pendingPathUpdate = update
        return update
    }

    private async applyOfferAction(params: {
        action: 'dismiss' | 'checkout-start' | 'checkout-success'
    }): Promise<{
        path: OnboardingPathDoc | null
        entitlements:
            | ReturnType<typeof applyOnboardingOfferAction>['entitlements']
            | null
    }> {
        const authUser = await this.deps.services.auth.getCurrentUser()
        if (!authUser?.uid) {
            throw new Error('User ID is required')
        }

        const user = await this.deps.storage.user.getUser(authUser.uid)
        if (!user?.onboardingPath || !user.entitlements) {
            return {
                path: user?.onboardingPath ?? null,
                entitlements: user?.entitlements ?? null,
            }
        }

        const result = applyOnboardingOfferAction({
            path: user.onboardingPath,
            entitlements: user.entitlements,
            userId: authUser.uid,
            now: new Date().toISOString(),
            action: params.action,
        })

        await this.deps.storage.user.updateUser(authUser.uid, {
            onboardingPath: result.path,
        })
        await this.deps.updateCachedCurrentUserOnboardingPath(result.path)
        this.events.emitDetached({
            type: 'onboardingPathChanged',
            onboardingPath: result.path,
        })

        return result
    }

    completeCurrentOnboarding =
        async (): Promise<CompleteOnboardingOutput | null> => {
            const authUser = await this.deps.services.auth.getCurrentUser()
            if (!authUser?.uid) {
                throw new Error('User ID is required')
            }

            const user = await this.deps.storage.user.getUser(authUser.uid)
            if (!user?.onboardingPath) {
                return null
            }

            const result = await this.deps.services.cloudFunctions.callFunction(
                'complete-onboarding',
                {},
            )
            await this.deps.updateCachedCurrentUserOnboardingPath(result.path)

            this.events.emitDetached({
                type: 'onboardingPathChanged',
                onboardingPath: result.path,
            })

            return result
        }

    private async handleActionClick(
        tab: chrome.tabs.Tab,
        onboardingUrl: string,
    ) {
        const user = await this.deps.services.auth.getCurrentUser()
        if (!user) {
            await this.deps.webExtAPIs.tabs.create({ url: onboardingUrl })
            return
        }

        if (!tab.id) {
            return
        }

        const viewerRedirectUrl = resolvePdfViewerRedirectUrlForAction({
            tabUrl: tab.url ?? tab.pendingUrl,
        })
        if (viewerRedirectUrl) {
            await this.deps.webExtAPIs.tabs.update(tab.id, {
                url: viewerRedirectUrl,
            })
            return
        }

        this.deps
            .contentScriptRpcClient({ tabId: tab.id })
            .ui.toggleSidebar({
                forceOpen: true,
            })
            .catch(() => {
                // Ignore errors if content script is not ready or tab is not accessible
            })
    }

    private setupUpdateManagement() {
        const { webExtAPIs } = this.deps
        const backgroundEvent1 = webExtAPIs.runtime.onUpdateAvailable
        const backgroundListener1: Parameters<
            NonNullable<typeof backgroundEvent1>['addListener']
        >[0] = (details) => {
            this.simulateUpdate({
                newVersion: details.version,
                reason: 'updateAnnouncement',
            })
        }
        backgroundEvent1.addListener(backgroundListener1)
        this.registerCleanup(() =>
            backgroundEvent1.removeListener(backgroundListener1),
        )

        const backgroundEvent2 = webExtAPIs.tabs.onActivated
        const backgroundListener2: Parameters<
            NonNullable<typeof backgroundEvent2>['addListener']
        >[0] = async (activeInfo) => {
            await this.checkAndInject(activeInfo.tabId)
        }
        backgroundEvent2.addListener(backgroundListener2)
        this.registerCleanup(() =>
            backgroundEvent2.removeListener(backgroundListener2),
        )

        const backgroundEvent3 = webExtAPIs.tabs.onUpdated
        const backgroundListener3: Parameters<
            NonNullable<typeof backgroundEvent3>['addListener']
        >[0] = async (tabId, changeInfo) => {
            if (changeInfo.status === 'complete') {
                await this.checkAndInject(tabId)
            }
        }
        backgroundEvent3.addListener(backgroundListener3)
        this.registerCleanup(() =>
            backgroundEvent3.removeListener(backgroundListener3),
        )

        webExtAPIs.tabs.query({ active: true }, async (tabs) => {
            for (const tab of tabs) {
                if (tab.id) {
                    await this.checkAndInject(tab.id)
                }
            }
        })
    }

    async simulateUpdate(params: {
        newVersion?: string
        reason?: 'update' | 'updateAnnouncement'
    }) {
        const { webExtAPIs, contentScriptRpcClient, services } = this.deps
        const hasPermissions = await services.permissions.hasScriptingAccess()
        const windows = await webExtAPIs.windows.getAll({ populate: true })
        const tabs = windows.flatMap((win) => win.tabs || [])
        const version =
            params.newVersion || webExtAPIs.runtime.getManifest().version

        await Promise.allSettled(
            tabs.map(async (tab) => {
                const url = tab.url || tab.pendingUrl
                if (
                    tab.id &&
                    url &&
                    !url.startsWith('chrome://') &&
                    !url.startsWith('about:') &&
                    !url.startsWith('edge://') &&
                    !url.startsWith('https://chrome.google.com/webstore') &&
                    !isMemexPage(url)
                ) {
                    try {
                        await contentScriptRpcClient({
                            tabId: tab.id,
                            timeoutMs: 1000,
                            extraRetries: 0,
                        }).lifecycle.unload({
                            newVersion: version,
                            canReinject: hasPermissions,
                        })
                    } catch (e) {
                        // Script might already be invalidated or not present
                    }

                    if (hasPermissions) {
                        try {
                            await webExtAPIs.scripting.executeScript({
                                target: { tabId: tab.id },
                                files: ['content-script.js'],
                            })
                        } catch (error) {
                            this.deps.services.logger.error(
                                'Failed to reinject content script into tab',
                                { tabId: tab.id, error },
                            )
                        }
                    }
                }
            }),
        )

        if (params.reason === 'updateAnnouncement') {
            webExtAPIs.runtime.reload()
        }
    }

    private async checkAndInject(tabId: number) {
        const existingRun = this.inFlightInjectChecks.get(tabId)
        if (existingRun) {
            await existingRun
            return
        }

        const run = this.runCheckAndInject(tabId)
        this.inFlightInjectChecks.set(tabId, run)
        try {
            await run
        } finally {
            this.inFlightInjectChecks.delete(tabId)
        }
    }

    private async runCheckAndInject(tabId: number) {
        const { webExtAPIs, services, contentScriptRpcClient } = this.deps
        try {
            const [hasPermissions, tab] = await Promise.all([
                services.permissions.hasScriptingAccess(),
                webExtAPIs.tabs.get(tabId).catch(() => null),
            ])

            if (!hasPermissions || !tab) {
                return
            }

            const url = tab.url || tab.pendingUrl
            if (
                !url ||
                url.startsWith('chrome://') ||
                url.startsWith('about:') ||
                url.startsWith('edge://') ||
                url.startsWith('https://chrome.google.com/webstore') ||
                isMemexPage(url)
            ) {
                return
            }

            try {
                // Allow for occasional startup delays before deciding the script is missing.
                await contentScriptRpcClient({
                    tabId,
                    timeoutMs: 1500,
                    extraRetries: 1,
                }).lifecycle.checkLoaded()
                return // Script is already loaded and responsive, stop here.
            } catch (e) {
                // If the check fails, we proceed to inject the script.
                // This covers cases where the script is missing, the port is disconnected,
                // or the extension context was invalidated.
            }

            await webExtAPIs.scripting.executeScript({
                target: { tabId },
                files: ['content-script.js'],
            })
        } catch (e) {
            this.deps.services.logger.error(
                'Failed to inject content script into tab',
                { tabId, error: e },
            )
        }
    }

    async openOptionsPage(params: { requestAutoUpdate?: boolean }) {
        const { webExtAPIs } = this.deps
        let url = webExtAPIs.runtime.getURL('options.html')
        if (params.requestAutoUpdate) {
            url += '?request_auto_update=true'
        }
        await webExtAPIs.tabs.create({ url })
    }

    async getTabId() {
        return this.rpcContext?.callingTabId ?? null
    }

    closeCurrentTab = async (): Promise<void> => {
        const tabId = this.rpcContext?.callingTabId
        if (tabId == null) {
            return
        }

        await this.deps.webExtAPIs.tabs.remove(tabId)
    }

    requestAutoUpdatePermission = async () => {
        const { webExtAPIs } = this.deps
        const tabId = this.rpcContext?.callingTabId
        let url = webExtAPIs.runtime.getURL(
            'options.html?request_permissions=auto-update',
        )
        if (tabId) {
            url += `&tabId=${tabId}`
        }

        await webExtAPIs.windows.create({
            url,
            type: 'popup',
            width: 450,
            height: 350,
            focused: true,
        })
    }

    onAutoUpdatePermissionGranted = async () => {
        // Once permission is granted, we should try to inject into all tabs that are missing the script
        await this.simulateUpdate({ reason: 'update' })
    }

    async setupEasyExtReload() {
        if (this.hasReloadCommandListener || this.signal.aborted) return

        const { webExtAPIs } = this.deps
        const onCommand = (command: string) => {
            if (command === 'reload') {
                this.deps.onboardingStorage.setReloadTabFlag(() => {
                    webExtAPIs.runtime.reload()
                })
            }
        }
        webExtAPIs.commands.onCommand.addListener(onCommand)
        this.hasReloadCommandListener = true
        this.registerCleanup(() => {
            webExtAPIs.commands.onCommand.removeListener(onCommand)
            this.hasReloadCommandListener = false
        })

        const shouldReloadTab =
            await this.deps.onboardingStorage.takeReloadTabFlag()
        if (!this.signal.aborted && shouldReloadTab) {
            webExtAPIs.tabs.query(
                { active: true, currentWindow: true },
                (tabs) => {
                    if (tabs[0]?.id) {
                        webExtAPIs.tabs.reload(tabs[0].id)
                    }
                },
            )
        }
    }

    protected async onInitialize(): Promise<void> {
        // `trackOnboardingContentSaves` in background-worker/common.ts tracks
        // saved content, so this module can load on first use.
        if (this.deps.skipExtensionSetup) {
            return
        }

        const { webExtAPIs } = this.deps
        const onboardingUrl = getMemexUrl('/auth')

        this.setupUpdateManagement()

        const backgroundEvent1 = webExtAPIs.runtime.onInstalled
        const backgroundListener1: Parameters<
            NonNullable<typeof backgroundEvent1>['addListener']
        >[0] = (details) => {
            if (details.reason === 'update') {
                void this.simulateUpdate({
                    newVersion: details.previousVersion,
                    reason: 'update',
                })
            }
        }
        backgroundEvent1.addListener(backgroundListener1)
        this.registerCleanup(() =>
            backgroundEvent1.removeListener(backgroundListener1),
        )

        const backgroundEvent2 = webExtAPIs.action.onClicked
        const backgroundListener2: Parameters<
            NonNullable<typeof backgroundEvent2>['addListener']
        >[0] = (tab) => this.handleActionClick(tab, onboardingUrl)
        backgroundEvent2.addListener(backgroundListener2)
        this.registerCleanup(() =>
            backgroundEvent2.removeListener(backgroundListener2),
        )

        webExtAPIs.contextMenus.removeAll(() => {
            webExtAPIs.contextMenus.create({
                id: 'memex-add-highlight',
                title: 'Add highlight',
                contexts: ['selection'],
            })

            webExtAPIs.contextMenus.create({
                id: 'memex-add-note',
                title: 'Add Note',
                contexts: ['selection'],
            })

            webExtAPIs.contextMenus.create({
                id: 'memex-ask-ai',
                title: 'Ask AI',
                contexts: ['selection'],
            })

            webExtAPIs.contextMenus.create({
                id: 'memex-save-image',
                title: 'Save Image',
                contexts: ['image', 'selection'],
            })
        })

        const backgroundEvent3 = webExtAPIs.contextMenus.onClicked
        const backgroundListener3: Parameters<
            NonNullable<typeof backgroundEvent3>['addListener']
        >[0] = (info, tab) => {
            if (!tab?.id) {
                return
            }
            const csRpcClient = this.deps.contentScriptRpcClient({
                tabId: tab.id,
            })

            if (info.menuItemId === 'memex-add-highlight') {
                csRpcClient.contextMenu.addHighlight()
            } else if (info.menuItemId === 'memex-add-note') {
                csRpcClient.contextMenu.addNote()
            } else if (info.menuItemId === 'memex-ask-ai') {
                csRpcClient.contextMenu.askAI()
            } else if (info.menuItemId === 'memex-save-image') {
                if (info.srcUrl) {
                    csRpcClient.contextMenu.saveImage({ imageUrl: info.srcUrl })
                }
            } else {
                return
            }
        }
        backgroundEvent3.addListener(backgroundListener3)
        this.registerCleanup(() =>
            backgroundEvent3.removeListener(backgroundListener3),
        )
    }
}
