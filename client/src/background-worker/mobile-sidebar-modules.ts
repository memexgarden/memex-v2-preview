import { lazyBackgroundModule } from './lazy-module'
import { setupOffscreenRuntime } from '@/services/background/offscreen-runtime'
import { createPageInteractionsBackground } from '@/features/app-runtime/create-page-interactions-background'
import {
    createKindleClippingsStorage,
    createKindleImportServices,
} from '@/features/app-runtime/create-kindle-background-dependencies'
import { AuthBackground } from '@/features/auth/background'
import { SettingsBackground } from '@/features/settings/background/settings-background'
import { ChromeExtensionManagementService } from '@/features/settings/services/chrome-extension-management-service'
import { SettingsLocalStorage } from '@/features/settings/storage/settings-local-storage'
import { EntitlementsBackground } from '@/features/entitlements/background/entitlements-background'
import { WebExtensionCheckoutTabsService } from '@/features/entitlements/services/web-extension-checkout-tabs-service'
import type { BrowserLocalStorageInterface } from '@/features/search/storage'
import { GlobalUIBackground } from '@/features/global-ui-state/background'
import { GlobalUIStorage } from '@/features/global-ui-state/storage'
import { PermissionsBackground } from '@/features/permissions/background'
import { createImageSupportBackground } from '@/features/app-runtime/create-image-support-background'
import {
    trackOnboardingContentSaves,
    type BackgroundModuleDeps,
} from './common'
import type { CoreBackgroundModules } from './types'
import type { DashboardBackground } from '@/features/dashboard/background'
import type { SearchPersistenceBackground } from '@/features/search/background'
import type { SearchPerformanceBackground } from '@/features/search-performance/background'
import type { SearchLogic } from '@/features/search'
import { ErrorHandlingBackground } from '@/features/error-handling/background'
import { UserProfileBackground } from '@/features/user-profile/background'
import { LibraryResourcesBackground } from '@/features/library-resources/background'
import { AuthMigrationStorage } from '@/features/auth/storage/auth-migration-storage'
import { AuthMigrationBackground } from '@/features/auth/background/auth-migration-background'
import { AuthExtensionSessionLinkStorage } from '@/features/auth/storage/auth-extension-session-link-storage'
import { AuthExtensionBrowserService } from '@/features/auth/services/auth-extension-browser-service'
import { ensureExtensionOffscreenRuntime } from '@/features/offscreen-runtime'
import { AuthCurrentUserCacheStorage } from '@/features/auth/storage/current-user-cache'
import { EXPERIMENTAL_COVERAGE_RANKING_SETTING_KEY } from '@app/common/features/search/utils'

type OnDemand<Implementation extends CoreBackgroundModules[string]> = Pick<
    Implementation,
    'initialize' | 'cleanup' | 'events' | 'remoteInterface'
> &
    Implementation['remoteInterface']

/** The declared keys of a type, without those of its index signature. */
type NamedKeys<T> = keyof {
    [K in keyof T as string extends K
        ? never
        : number extends K
          ? never
          : K]: T[K]
}

/**
 * The background modules of the mobile in-app browser sidebar (the drawer
 * stage). Built like `setupCoreBackgroundModules` builds them, except:
 * - search, dashboard, search persistence and search performance load on
 *   their first call, so opening the drawer for Save or Add Tag does not load
 *   the search engine;
 * - onboarding loads on its first call, like on the web;
 * - Kindle import does not start at boot: it only schedules syncs with
 *   `chrome.alarms`, which the in-app browser does not have.
 */
export type MobileSidebarBackgroundModules = Pick<
    CoreBackgroundModules,
    Exclude<
        NamedKeys<CoreBackgroundModules>,
        'search' | 'dashboard' | 'searchPersistence' | 'searchPerformance'
    >
> &
    Record<string, CoreBackgroundModules[string]> & {
        search: OnDemand<SearchLogic>
        dashboard: OnDemand<DashboardBackground>
        searchPersistence: OnDemand<SearchPersistenceBackground>
        searchPerformance: OnDemand<SearchPerformanceBackground>
    }

/**
 * Modules the sidebar runtime's core stage already runs. The drawer stage
 * takes them over instead of building and signing in a second set.
 */
export type MobileSidebarReusedModules = Pick<
    MobileSidebarBackgroundModules,
    'auth' | 'errorHandling' | 'settings' | 'pageInteractions'
>

export function setupMobileSidebarBackgroundModules(
    deps: BackgroundModuleDeps,
    reused?: MobileSidebarReusedModules,
): MobileSidebarBackgroundModules {
    const { errorHandling } = deps.services
    const skipExtensionSetup = Boolean(
        import.meta.env.VITE_IS_WEB_APP || import.meta.env.VITE_IS_OBSIDIAN,
    )
    const offscreenDocuments =
        deps.offscreenDocuments ??
        setupOffscreenRuntime({ browser: deps.webExtAPIs })
    const createAuth = () =>
        new AuthBackground(
            {
                ...deps,
                extensionBrowser: new AuthExtensionBrowserService(
                    deps.webExtAPIs,
                    () => ensureExtensionOffscreenRuntime(offscreenDocuments),
                ),
                extensionSessionLinkStorage:
                    new AuthExtensionSessionLinkStorage(
                        deps.webExtAPIs.storage.local,
                    ),
                isWebApp: Boolean(import.meta.env.VITE_IS_WEB_APP),
                isObsidian: Boolean(import.meta.env.VITE_IS_OBSIDIAN),
            },
            new AuthMigrationBackground({
                services: deps.services,
                storage: new AuthMigrationStorage({
                    storage: deps.webExtAPIs.storage.local,
                    getLastError: () => deps.webExtAPIs.runtime.lastError,
                    logger: deps.services.logger,
                }),
            }),
            new AuthCurrentUserCacheStorage(deps.webExtAPIs.storage.local),
            deps.storage.auth,
        )
    const auth = reused?.auth ?? createAuth()
    const pageInteractions =
        reused?.pageInteractions ?? createPageInteractionsBackground(deps)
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
        settings:
            reused?.settings ??
            new SettingsBackground({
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
        search: lazyBackgroundModule(
            errorHandling,
            async () => {
                const { SearchLogic } = await import('@/features/search')
                return new SearchLogic({
                    ...deps,
                    getExperimentalCoverageRankingEnabled: async () =>
                        (await localSettingsStorage.get(
                            EXPERIMENTAL_COVERAGE_RANKING_SETTING_KEY,
                        )) === true,
                })
            },
            {
                searchContent: 'call',
                createSharedSearchScope: 'call',
                ensureSharedLibraryEntryLink: 'call',
                createSharedLibraryEntryInvite: 'call',
                claimSharedResourceInvite: 'call',
                resolveSharedInvite: 'call',
                executeSharedSearch: 'call',
                getSharedResource: 'call',
                getSharedSearchScope: 'call',
                listSharedLibraryEntryLinks: 'call',
                listSharedNoteSourcesForContent: 'call',
                listSharedResourceGrants: 'call',
                listSharedSearchLinks: 'call',
                listVisitedSharedSearchLinks: 'call',
                deleteSharedLibraryEntryLink: 'call',
                deleteSharedResourceGrant: 'call',
                deleteSharedSearchLink: 'call',
                updateSharedLibraryEntryLinkMetadata: 'call',
                updateSharedLibraryEntryLinkPermission: 'call',
                updateSharedSearchLinkMetadata: 'call',
                deleteVisitedSharedSearchLink: 'call',
                updateVisitedSharedSearchLinkAlias: 'call',
                createView: 'call',
                updateView: 'call',
                deleteView: 'call',
                getView: 'call',
                joinView: 'call',
                listViews: 'call',
                shareView: 'call',
                deleteSharedViewLink: 'call',
                streamSearchContent: 'stream',
                warmUpSearch: 'call',
                enrichSearchResultsRelatedContent: 'call',
                getNamedEntityFilterOptions: 'call',
                getWebDomainFilterOptions: 'call',
                submitNamedEntityFeedback: 'call',
                loadSearchRelatedAnnotationsForResults: 'call',
                loadSearchResultNotePresence: 'call',
                loadSearchAnnotationRelatedEntities: 'call',
                loadSearchExtraEntities: 'call',
                getNonPrivateContentEntitiesByIds: 'call',
                getLatestEntities: 'call',
            },
        ).module,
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
        errorHandling:
            reused?.errorHandling ?? new ErrorHandlingBackground(deps),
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
        dashboard: lazyBackgroundModule(
            errorHandling,
            async () => {
                const [{ DashboardBackground }, { DashboardStorage }] =
                    await Promise.all([
                        import('@/features/dashboard/background'),
                        import('@/features/dashboard/storage'),
                    ])
                return new DashboardBackground({
                    ...deps,
                    dashboardStorage: new DashboardStorage(
                        deps.webExtAPIs.storage.local,
                    ),
                })
            },
            {
                persistStateCachePatch: 'call',
                persistBootSearchParams: 'call',
                getPersistedValue: 'call',
                setPersistedValue: 'call',
                removePersistedValue: 'call',
            },
        ).module,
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
        searchPersistence: lazyBackgroundModule(
            errorHandling,
            async () => {
                const [{ SearchPersistenceBackground }, { SearchStorage }] =
                    await Promise.all([
                        import('@/features/search/background'),
                        import('@/features/search/storage'),
                    ])
                return new SearchPersistenceBackground({
                    storage: new SearchStorage(
                        deps.webExtAPIs.storage.local,
                        (
                            globalThis as {
                                localStorage?: BrowserLocalStorageInterface
                            }
                        ).localStorage ?? null,
                    ),
                })
            },
            {
                getGridMaxColumnCount: 'call',
                setGridMaxColumnCount: 'call',
                getSelectedContentIds: 'call',
                setSelectedContentIds: 'call',
                getPendingMobileSharePayload: 'call',
                removePendingMobileSharePayload: 'call',
            },
        ).module,
        searchPerformance: lazyBackgroundModule(
            errorHandling,
            async () => {
                const [
                    { SearchPerformanceBackground },
                    { BrowserPageLifecycleService },
                ] = await Promise.all([
                    import('@/features/search-performance/background'),
                    import('@/features/search-performance/services/browser-page-lifecycle-service'),
                ])
                return new SearchPerformanceBackground({
                    ...deps,
                    pageLifecycle: new BrowserPageLifecycleService(
                        globalThis.window,
                    ),
                })
            },
            {
                recordSearchPerformanceEvent: 'call',
                getMySearchPerformanceSummary: 'call',
                getMyRecentSearches: 'call',
            },
        ).module,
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
        // Without `chrome.alarms` there is no sync schedule to reconcile.
        kindleImport: Object.assign(kindleImport.module, {
            refreshForCurrentUser: async () => {},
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
