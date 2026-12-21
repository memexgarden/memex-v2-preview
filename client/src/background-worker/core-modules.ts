import { lazyBackgroundModule } from './lazy-module'
import { createPageInteractionsBackground } from '@/features/app-runtime/create-page-interactions-background'
import {
    createKindleClippingsStorage,
    createKindleImportServices,
} from '@/features/app-runtime/create-kindle-background-dependencies'
import { AuthBackground } from '@/features/auth/background'
import { setupOffscreenRuntime } from '@/services/background/offscreen-runtime'
import { SettingsBackground } from '@/features/settings/background/settings-background'
import { ChromeExtensionManagementService } from '@/features/settings/services/chrome-extension-management-service'
import { SettingsLocalStorage } from '@/features/settings/storage/settings-local-storage'
import { EntitlementsBackground } from '@/features/entitlements/background/entitlements-background'
import { WebExtensionCheckoutTabsService } from '@/features/entitlements/services/web-extension-checkout-tabs-service'
import { DashboardBackground } from '@/features/dashboard/background'
import { DashboardStorage } from '@/features/dashboard/storage'
import { SearchPersistenceBackground } from '@/features/search/background'
import { SearchPerformanceBackground } from '@/features/search-performance/background'
import { BrowserPageLifecycleService } from '@/features/search-performance/services/browser-page-lifecycle-service'
import {
    SearchStorage,
    type BrowserLocalStorageInterface,
} from '@/features/search/storage'
import { GlobalUIBackground } from '@/features/global-ui-state/background'
import { GlobalUIStorage } from '@/features/global-ui-state/storage'
import { PermissionsBackground } from '@/features/permissions/background'
import { createImageSupportBackground } from '@/features/app-runtime/create-image-support-background'
import {
    isExtensionServiceWorker,
    trackOnboardingContentSaves,
    type BackgroundModuleDeps,
} from './common'
import type { CoreBackgroundModules } from './types'
import { ErrorHandlingBackground } from '@/features/error-handling/background'
import { SearchLogic } from '@/features/search'
import { UserProfileBackground } from '@/features/user-profile/background'
import { LibraryResourcesBackground } from '@/features/library-resources/background'
import { AuthMigrationStorage } from '@/features/auth/storage/auth-migration-storage'
import { AuthMigrationBackground } from '@/features/auth/background/auth-migration-background'
import { AuthExtensionSessionLinkStorage } from '@/features/auth/storage/auth-extension-session-link-storage'
import { AuthExtensionBrowserService } from '@/features/auth/services/auth-extension-browser-service'
import { ensureExtensionOffscreenRuntime } from '@/features/offscreen-runtime'
import { AuthCurrentUserCacheStorage } from '@/features/auth/storage/current-user-cache'
import { EXPERIMENTAL_COVERAGE_RANKING_SETTING_KEY } from '@app/common/features/search/utils'

/**
 * Instantiates background modules that are safe to share with non-extension runtimes.
 */
export function setupCoreBackgroundModules(
    deps: BackgroundModuleDeps,
): CoreBackgroundModules {
    const { errorHandling } = deps.services
    const skipExtensionSetup = Boolean(
        import.meta.env.VITE_IS_WEB_APP || import.meta.env.VITE_IS_OBSIDIAN,
    )
    const offscreenDocuments =
        deps.offscreenDocuments ??
        setupOffscreenRuntime({ browser: deps.webExtAPIs })
    const authMigrationBackground = new AuthMigrationBackground({
        services: deps.services,
        storage: new AuthMigrationStorage({
            storage: deps.webExtAPIs.storage.local,
            getLastError: () => deps.webExtAPIs.runtime.lastError,
            logger: deps.services.logger,
        }),
    })
    const auth = new AuthBackground(
        {
            ...deps,
            extensionBrowser: new AuthExtensionBrowserService(
                deps.webExtAPIs,
                () => ensureExtensionOffscreenRuntime(offscreenDocuments),
            ),
            extensionSessionLinkStorage: new AuthExtensionSessionLinkStorage(
                deps.webExtAPIs.storage.local,
            ),
            isWebApp: Boolean(import.meta.env.VITE_IS_WEB_APP),
            isObsidian: Boolean(import.meta.env.VITE_IS_OBSIDIAN),
        },
        authMigrationBackground,
        new AuthCurrentUserCacheStorage(deps.webExtAPIs.storage.local),
        deps.storage.auth,
    )
    const pageInteractions = createPageInteractionsBackground(deps)
    const localSettingsStorage = new SettingsLocalStorage(
        deps.webExtAPIs.storage.local,
        typeof window === 'undefined' ? null : window.localStorage,
    )

    const onboarding = lazyBackgroundModule(
        errorHandling,
        async () => {
            const { OnboardingBackground } =
                await import('@/features/onboarding/background')
            const { OnboardingStorage } =
                await import('@/features/onboarding/storage/onboarding-storage')
            return new OnboardingBackground({
                ...deps,
                skipExtensionSetup,
                onboardingStorage: new OnboardingStorage(
                    deps.webExtAPIs.storage.local,
                ),
                updateCachedCurrentUserOnboardingPath: (
                    onboardingPath,
                    userId,
                ) =>
                    auth.updateCachedCurrentUserOnboardingPath(
                        onboardingPath,
                        userId,
                    ),
            })
        },
        {
            openOptionsPage: 'call',
            getCurrentOnboardingPath: 'call',
            saveCurrentOnboardingPath: 'call',
            completeSubsteps: 'call',
            trackAction: 'call',
            trackContentSaved: 'call',
            startExtensionTutorial: 'call',
            trackAnnotationSave: 'call',
            trackTwitterInteraction: 'call',
            trackSummarizeStart: 'call',
            applyCurrentOfferAction: 'call',
            completeCurrentOnboarding: 'call',
            getTabId: 'call',
            closeCurrentTab: 'call',
            simulateUpdate: 'call',
            requestAutoUpdatePermission: 'call',
            onAutoUpdatePermissionGranted: 'call',
        },
        // The extension registers install, update, action and context menu
        // listeners at boot. Elsewhere it loads on its first call.
        { initializeOnBoot: isExtensionServiceWorker },
    )
    trackOnboardingContentSaves({
        pageInteractions,
        onboarding: onboarding.module,
        errorHandling,
    })
    const kindleImport = lazyBackgroundModule(
        errorHandling,
        async () => {
            const [{ KindleImportBackground }, kindleImportServices] =
                await Promise.all([
                    import('@/features/kindle-import/background'),
                    createKindleImportServices(deps.webExtAPIs),
                ])
            return new KindleImportBackground({
                ...deps,
                getCurrentUserProfile: () =>
                    auth.getCurrentUser(false, { refreshIfStale: false }),
                ...kindleImportServices,
            })
        },
        {
            getStatus: 'call',
            startLoginFlow: 'call',
            manualSync: 'call',
            manualSyncFromNotebookDom: 'call',
            updateSettings: 'call',
            enrichClippingBookMetadata: 'call',
            pause: 'call',
            resume: 'call',
        },
        // Only the extension has `chrome.alarms` to schedule syncs with and
        // receives the Kindle login window's messages. Elsewhere it loads on
        // its first call, as in mobile-sidebar-modules.ts.
        { initializeOnBoot: isExtensionServiceWorker },
    )

    return {
        pageInteractions,
        chatgptComposer: lazyBackgroundModule(
            errorHandling,
            async () => {
                const { ChatGptComposerBackground } =
                    await import('@/features/chatgpt-composer/background')
                return new ChatGptComposerBackground({
                    composerService: deps.composerService,
                })
            },
            {
                hasHostConnection: 'call',
                isAvailable: 'call',
                addReference: 'call',
            },
        ).module,
        youtubeTranscripts: lazyBackgroundModule(
            errorHandling,
            async () => {
                const { YoutubeTranscriptBackground } =
                    await import('@/features/youtube/background')
                return new YoutubeTranscriptBackground(deps)
            },
            {
                fetchTranscript: 'call',
                generateTranscriptFromAudio: 'call',
                setPagePlaybackRate: 'call',
            },
        ).module,
        auth,
        settings: new SettingsBackground({
            ...deps,
            localSettingsStorage,
            extensionManagement: new ChromeExtensionManagementService(
                deps.webExtAPIs,
            ),
            getCachedCurrentUser: () => auth.getCachedCurrentUser(),
            updateCachedCurrentUserSettings: (params) =>
                auth.updateCachedCurrentUserSettings(params),
        }),
        onboarding: Object.assign(onboarding.module, {
            setupEasyExtReload: async () =>
                (await onboarding.construct()).setupEasyExtReload(),
        }),
        twitter: lazyBackgroundModule(
            errorHandling,
            async () => {
                const { TwitterBackground } =
                    await import('@/features/twitter/background')
                return new TwitterBackground(deps)
            },
            {
                fetchTweetById: 'call',
            },
        ).module,
        mediaTranscription: lazyBackgroundModule(
            errorHandling,
            async () => {
                const { MediaTranscriptionBackground } =
                    await import('@/features/media-transcription/background')
                return new MediaTranscriptionBackground(deps)
            },
            {
                transcribeMedia: 'call',
                processVoiceInput: 'call',
                findExistingTranscription: 'call',
            },
        ).module,
        search: new SearchLogic({
            ...deps,
            getExperimentalCoverageRankingEnabled: async () =>
                (await localSettingsStorage.get(
                    EXPERIMENTAL_COVERAGE_RANKING_SETTING_KEY,
                )) === true,
        }),
        favicons: lazyBackgroundModule(
            errorHandling,
            async () => {
                const { FaviconsBackground } =
                    await import('@/features/favicons/background')
                return new FaviconsBackground(deps)
            },
            {
                getFaviconDataUrlForDomain: 'call',
            },
        ).module,
        promptTemplates: lazyBackgroundModule(
            errorHandling,
            async () => {
                const { PromptTemplatesBackground } =
                    await import('@/features/prompt-templates/background')
                return new PromptTemplatesBackground(deps)
            },
            {
                savePromptTemplate: 'call',
                getPromptTemplates: 'call',
                getCachedPromptTemplates: 'call',
                syncPromptTemplates: 'call',
                deletePromptTemplate: 'call',
            },
        ).module,
        imageSupport: lazyBackgroundModule(
            errorHandling,
            () => createImageSupportBackground(deps),
            {
                uploadImage: 'call',
                fetchImage: 'call',
                invalidateImage: 'call',
            },
        ).module,
        entitlements: new EntitlementsBackground({
            ...deps,
            checkoutTabs: new WebExtensionCheckoutTabsService(
                deps.webExtAPIs.tabs,
            ),
            getCachedCurrentUser: () => auth.getCachedCurrentUser(),
        }),
        errorHandling: new ErrorHandlingBackground(deps),
        tagPicker: lazyBackgroundModule(
            errorHandling,
            async () => {
                const [
                    { TagPickerBackground },
                    { TagPickerPreferencesStorage },
                ] = await Promise.all([
                    import('@/features/tag-picker/background/tag-picker-background'),
                    import('@/features/tag-picker/storage/tag-picker-preferences-storage'),
                ])
                return new TagPickerBackground({
                    ...deps,
                    preferencesStorage: new TagPickerPreferencesStorage(
                        deps.webExtAPIs.storage.local,
                    ),
                })
            },
            {
                createFolder: 'call',
                renameFolder: 'call',
                deleteFolder: 'call',
                getTagFolders: 'call',
                reorderFolderChild: 'call',
                addViewToFolder: 'call',
                removeFolderMember: 'call',
                getPreferences: 'call',
                setListMode: 'call',
                setRecentTagIds: 'call',
                searchUserTags: 'call',
            },
        ).module,
        dashboard: new DashboardBackground({
            ...deps,
            dashboardStorage: new DashboardStorage(
                deps.webExtAPIs.storage.local,
            ),
        }),
        instagram: lazyBackgroundModule(
            errorHandling,
            async () => {
                const [
                    { InstagramBackground },
                    { InstagramVideoMutedPreferenceStorage },
                ] = await Promise.all([
                    import('@/features/instagram/background/instagram-background'),
                    import('@/features/instagram/storage/instagram-video-muted-preference-storage'),
                ])
                return new InstagramBackground({
                    ...deps,
                    videoMutedPreferenceStorage:
                        new InstagramVideoMutedPreferenceStorage(
                            deps.webExtAPIs.scripting,
                        ),
                })
            },
            {
                getVideoMutedPreference: 'call',
                setVideoMutedPreference: 'call',
            },
        ).module,
        searchPersistence: new SearchPersistenceBackground({
            storage: new SearchStorage(
                deps.webExtAPIs.storage.local,
                (globalThis as { localStorage?: BrowserLocalStorageInterface })
                    .localStorage ?? null,
            ),
        }),
        searchPerformance: new SearchPerformanceBackground({
            ...deps,
            pageLifecycle: new BrowserPageLifecycleService(globalThis.window),
        }),
        globalUI: new GlobalUIBackground({
            ...deps,
            globalUIStorage: new GlobalUIStorage(deps.webExtAPIs.storage.local),
        }),
        kindleClippingsTool: lazyBackgroundModule(
            errorHandling,
            async () => {
                const [
                    { KindleClippingsToolBackground },
                    kindleClippingsStorage,
                ] = await Promise.all([
                    import('@/features/kindle-clippings/background'),
                    createKindleClippingsStorage({
                        webExtAPIs: deps.webExtAPIs,
                        logger: deps.services.logger,
                    }),
                ])
                return new KindleClippingsToolBackground({
                    ...deps,
                    kindleClippingsStorage,
                })
            },
            {
                getLastSuccessfulParseTime: 'call',
                storeLastSuccessfulParseTime: 'call',
                getLastImportState: 'call',
                saveLastImportState: 'call',
                deleteLastImportState: 'call',
                getLastManualImportStartedAt: 'call',
                saveLastManualImportStartedAt: 'call',
            },
        ).module,
        tutorial: lazyBackgroundModule(
            errorHandling,
            async () => {
                const { TutorialBackground } =
                    await import('@/features/tutorial/background')
                return new TutorialBackground(deps)
            },
            {
                setupTutorialSession: 'call',
            },
        ).module,
        permissions: new PermissionsBackground(deps),
        webExtension: lazyBackgroundModule(
            errorHandling,
            async () => {
                const [
                    { WebExtensionBackground },
                    { PageElementService },
                    { WebExtensionNavigationService },
                ] = await Promise.all([
                    import('@/features/web-extension-api/background'),
                    import('@/features/web-extension-api/services/page-element-service'),
                    import('@/features/web-extension-api/services/web-extension-navigation-service'),
                ])
                return new WebExtensionBackground({
                    ...deps,
                    navigationService: new WebExtensionNavigationService({
                        runtime: deps.webExtAPIs.runtime,
                        tabs: deps.webExtAPIs.tabs,
                    }),
                    pageElementService: new PageElementService(
                        deps.webExtAPIs.scripting,
                    ),
                })
            },
            {
                openOptionsPage: 'call',
                openTab: 'call',
                notifyWhenCustomElementDefined: 'call',
            },
        ).module,
        userProfile: new UserProfileBackground(deps),
        libraryResources: new LibraryResourcesBackground(deps),
        // Outside the extension the alarms API is a no-op mock, so there is
        // no sync schedule to reconcile.
        kindleImport: Object.assign(kindleImport.module, {
            refreshForCurrentUser: async () => {
                if (!isExtensionServiceWorker) return
                await (await kindleImport.load()).refreshForCurrentUser()
            },
        }),
        aiExecutions: lazyBackgroundModule(
            errorHandling,
            async () => {
                const { AiExecutionsBackground } =
                    await import('@/features/ai-runtime/background')
                return new AiExecutionsBackground(deps)
            },
            {
                resolveTaskSelection: 'call',
                listConnections: 'call',
                listConnectionModels: 'call',
                refreshConnectionModels: 'call',
                createApiKeyConnection: 'call',
                startSubscription: 'call',
                getSubscription: 'call',
                streamSubscription: 'stream',
                cancelSubscription: 'call',
                submitSubscriptionCode: 'call',
                validateConnection: 'call',
                deleteConnection: 'call',
                getTaskPreference: 'call',
                updateTaskPreference: 'call',
                startExecution: 'call',
                getExecution: 'call',
                streamExecution: 'stream',
                decideApproval: 'call',
                steerExecution: 'call',
                cancelExecution: 'call',
            },
        ).module,
        aiChat: lazyBackgroundModule(
            errorHandling,
            async () => {
                const [
                    { AgentChatBackground },
                    { AgentChatPreferencesStorage },
                ] = await Promise.all([
                    import('@/features/agent-chat/background'),
                    import('@/features/agent-chat/storage/agent-chat-preferences-storage'),
                ])
                return new AgentChatBackground({
                    ...deps,
                    preferencesStorage: new AgentChatPreferencesStorage(
                        deps.webExtAPIs.storage.local,
                    ),
                })
            },
            {
                saveThread: 'call',
                getThreadEntity: 'call',
                getThreadReferences: 'call',
                getThread: 'call',
                getThreads: 'call',
                deleteThread: 'call',
                isDebugAskAIEnabled: 'call',
                prepareProviderRuntimeReferences: 'call',
            },
        ).module,
    }
}
