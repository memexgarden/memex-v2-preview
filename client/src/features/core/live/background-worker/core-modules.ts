import { lazyBackgroundModule } from "./lazy-module";
import { createPageInteractionsBackground } from "@/features/core/live/create-page-interactions-background";
import {
  createKindleClippingsStorage,
  createKindleImportServices,
} from "@/features/core/live/create-kindle-background-dependencies";
import { AuthBackgroundLogic } from "@/features/auth/logic/auth-background-logic";
import { setupOffscreenRuntime } from "@/features/core/live/services/background/offscreen-runtime";
import { SettingsBackgroundLogic } from "@/features/settings/logic/settings-background-logic";
import { ChromeExtensionManagementService } from "@/features/settings/services/chrome-extension-management-service";
import { SettingsLocalStorage } from "@/features/settings/storage/settings-local-storage";
import { EntitlementsBackgroundLogic } from "@/features/entitlements/logic/entitlements-background-logic";
import { WebExtensionCheckoutTabsService } from "@/features/entitlements/services/web-extension-checkout-tabs-service";
import { DashboardBackgroundLogic } from "@/features/dashboard/logic/dashboard-background-logic";
import { DashboardStorage } from "@/features/dashboard/storage/dashboard-storage";
import { SearchPersistenceBackgroundLogic } from "@/features/search/logic/search-persistence-background-logic";
import { SearchPerformanceBackgroundLogic } from "@/features/search-performance/logic/search-performance-background-logic";
import { BrowserPageLifecycleService } from "@/features/search-performance/services/browser-page-lifecycle-service";
import {
  SearchStorage,
  type BrowserLocalStorageInterface,
} from "@/features/search/storage/search-storage";
import { GlobalUIBackgroundLogic } from "@/features/global-ui-state/logic/global-ui-background-logic";
import { GlobalUIStorage } from "@/features/global-ui-state/storage/global-ui-storage";
import { PermissionsBackgroundLogic } from "@/features/permissions/logic/permissions-background-logic";
import { createImageSupportBackground } from "@/features/core/live/create-image-support-background";
import {
  isExtensionServiceWorker,
  trackOnboardingContentSaves,
  type BackgroundModuleDeps,
} from "./common";
import type { CoreBackgroundModules } from "./types";
import { ErrorHandlingBackgroundLogic } from "@/features/error-handling/logic/error-handling-background-logic";
import { SearchBackgroundLogic } from "@/features/search/logic/search-background-logic";
import { UserProfileBackgroundLogic } from "@/features/user-profile/logic/user-profile-background-logic";
import { LibraryResourcesBackgroundLogic } from "@/features/library-resources/logic/library-resources-background-logic";
import { AuthExtensionSessionLinkStorage } from "@/features/auth/storage/auth-extension-session-link-storage";
import { AuthExtensionBrowserService } from "@/features/auth/services/auth-extension-browser-service";
import { ensureExtensionOffscreenRuntime } from "@/features/offscreen-runtime/utils/extension-offscreen-runtime";
import { AuthCurrentUserCacheStorage } from "@/features/auth/storage/auth-current-user-cache-storage";
import { EXPERIMENTAL_COVERAGE_RANKING_SETTING_KEY } from "@app/common/features/search/utils";

/**
 * Instantiates background modules that are safe to share with non-extension runtimes.
 */
export function setupCoreBackgroundModules(
  deps: BackgroundModuleDeps,
): CoreBackgroundModules {
  const { errorHandling } = deps.services;
  const skipExtensionSetup = Boolean(
    import.meta.env.VITE_IS_WEB_APP || import.meta.env.VITE_IS_OBSIDIAN,
  );
  const offscreenDocuments =
    deps.offscreenDocuments ??
    setupOffscreenRuntime({ browser: deps.webExtAPIs });
  const auth = new AuthBackgroundLogic({
    ...deps,
    extensionBrowser: new AuthExtensionBrowserService({
      browser: deps.webExtAPIs,
      ensureOffscreenRuntime: () =>
        ensureExtensionOffscreenRuntime(offscreenDocuments),
    }),
    extensionSessionLinkStorage: new AuthExtensionSessionLinkStorage({
      storage: deps.webExtAPIs.storage.local,
    }),
    currentUserCacheStorage: new AuthCurrentUserCacheStorage({
      storage: deps.webExtAPIs.storage.local,
    }),
    getActiveBackendProfile: async () => {
      const { getActiveBackendProfile } =
        await import("@/features/self-hosting/utils/extension/backend-profiles");
      return getActiveBackendProfile();
    },
    isWebApp: Boolean(import.meta.env.VITE_IS_WEB_APP),
    isObsidian: Boolean(import.meta.env.VITE_IS_OBSIDIAN),
  });
  const globalUIStorage = new GlobalUIStorage({
    storage: deps.webExtAPIs.storage.local,
    locks: navigator.locks,
  });
  const pageInteractions = createPageInteractionsBackground({
    ...deps,
    annotationBackups: globalUIStorage,
  });
  const localSettingsStorage = new SettingsLocalStorage({
    storage: deps.webExtAPIs.storage.local,
    originLocalStorage:
      typeof window === "undefined" ? null : window.localStorage,
  });

  const onboarding = lazyBackgroundModule(
    errorHandling,
    async () => {
      const { OnboardingBackgroundLogic } =
        await import("@/features/onboarding/logic/onboarding-background-logic");
      const { OnboardingStorage } =
        await import("@/features/onboarding/storage/onboarding-storage");
      return new OnboardingBackgroundLogic({
        ...deps,
        skipExtensionSetup,
        onboardingStorage: new OnboardingStorage({
          storage: deps.webExtAPIs.storage.local,
        }),
        updateCachedCurrentUserOnboardingPath: (onboardingPath, userId) =>
          auth.updateCachedCurrentUserOnboardingPath(onboardingPath, userId),
      });
    },
    {
      openOptionsPage: "call",
      getCurrentOnboardingPath: "call",
      saveCurrentOnboardingPath: "call",
      completeSubsteps: "call",
      trackAction: "call",
      trackContentSaved: "call",
      startExtensionTutorial: "call",
      trackAnnotationSave: "call",
      trackTwitterInteraction: "call",
      trackSummarizeStart: "call",
      applyCurrentOfferAction: "call",
      completeCurrentOnboarding: "call",
      getTabId: "call",
      closeCurrentTab: "call",
      simulateUpdate: "call",
      requestAutoUpdatePermission: "call",
      onAutoUpdatePermissionGranted: "call",
    },
    // The extension registers install, update, action and context menu
    // listeners at boot. Elsewhere it loads on its first call.
    { initializeOnBoot: isExtensionServiceWorker },
  );
  trackOnboardingContentSaves({
    pageInteractions,
    onboarding: onboarding.module,
    errorHandling,
  });
  const kindleImport = lazyBackgroundModule(
    errorHandling,
    async () => {
      const [{ KindleImportBackgroundLogic }, kindleImportServices] =
        await Promise.all([
          import("@/features/kindle-import/logic/kindle-import-background-logic"),
          createKindleImportServices(deps),
        ]);
      return new KindleImportBackgroundLogic({
        ...deps,
        getCurrentUserProfile: () =>
          auth.getCurrentUser(false, { refreshIfStale: false }),
        ...kindleImportServices,
      });
    },
    {
      getStatus: "call",
      startLoginFlow: "call",
      manualSync: "call",
      manualSyncFromNotebookDom: "call",
      updateSettings: "call",
      enrichClippingBookMetadata: "call",
      pause: "call",
      resume: "call",
    },
    // Only the extension has `chrome.alarms` to schedule syncs with and
    // receives the Kindle login window's messages. Elsewhere it loads on
    // its first call.
    { initializeOnBoot: isExtensionServiceWorker },
  );

  return {
    pageInteractions,
    chatgptComposer: lazyBackgroundModule(
      errorHandling,
      async () => {
        const { ChatGptComposerBackgroundLogic } =
          await import("@/features/chatgpt-composer/logic/chat-gpt-composer-background-logic");
        return new ChatGptComposerBackgroundLogic({
          composerService: deps.composerService,
        });
      },
      {
        hasHostConnection: "call",
        isAvailable: "call",
        addReference: "call",
      },
    ).module,
    youtubeTranscripts: lazyBackgroundModule(
      errorHandling,
      async () => {
        const { YoutubeTranscriptBackgroundLogic } =
          await import("@/features/youtube/logic/youtube-transcript-background-logic");
        return new YoutubeTranscriptBackgroundLogic(deps);
      },
      {
        fetchTranscript: "call",
        generateTranscriptFromAudio: "call",
        setPagePlaybackRate: "call",
      },
    ).module,
    auth,
    settings: new SettingsBackgroundLogic({
      ...deps,
      localSettingsStorage,
      extensionManagement: new ChromeExtensionManagementService({
        browser: deps.webExtAPIs,
      }),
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
        const { TwitterBackgroundLogic } =
          await import("@/features/twitter/logic/twitter-background-logic");
        return new TwitterBackgroundLogic(deps);
      },
      {
        fetchTweetById: "call",
      },
    ).module,
    mediaTranscription: lazyBackgroundModule(
      errorHandling,
      async () => {
        const { MediaTranscriptionBackgroundLogic } =
          await import("@/features/media-transcription/logic/media-transcription-background-logic");
        return new MediaTranscriptionBackgroundLogic(deps);
      },
      {
        transcribeMedia: "call",
        processVoiceInput: "call",
        findExistingTranscription: "call",
      },
    ).module,
    search: new SearchBackgroundLogic({
      ...deps,
      getExperimentalCoverageRankingEnabled: async () =>
        (await localSettingsStorage.get(
          EXPERIMENTAL_COVERAGE_RANKING_SETTING_KEY,
        )) === true,
    }),
    favicons: lazyBackgroundModule(
      errorHandling,
      async () => {
        const { FaviconsBackgroundLogic } =
          await import("@/features/favicons/logic/favicons-background-logic");
        return new FaviconsBackgroundLogic(deps);
      },
      {
        getFaviconDataUrlForDomain: "call",
      },
    ).module,
    promptTemplates: lazyBackgroundModule(
      errorHandling,
      async () => {
        const { PromptTemplatesBackgroundLogic } =
          await import("@/features/prompt-templates/logic/prompt-templates-background-logic");
        return new PromptTemplatesBackgroundLogic(deps);
      },
      {
        savePromptTemplate: "call",
        getPromptTemplates: "call",
        getCachedPromptTemplates: "call",
        syncPromptTemplates: "call",
        deletePromptTemplate: "call",
      },
    ).module,
    imageSupport: lazyBackgroundModule(
      errorHandling,
      () => createImageSupportBackground(deps),
      {
        uploadImage: "call",
        fetchImage: "call",
        invalidateImage: "call",
      },
    ).module,
    entitlements: new EntitlementsBackgroundLogic({
      ...deps,
      checkoutTabs: new WebExtensionCheckoutTabsService({
        tabs: deps.webExtAPIs.tabs,
      }),
      getCachedCurrentUser: () => auth.getCachedCurrentUser(),
    }),
    errorHandling: new ErrorHandlingBackgroundLogic(deps),
    tagPicker: lazyBackgroundModule(
      errorHandling,
      async () => {
        const [{ TagPickerBackgroundLogic }, { TagPickerPreferencesStorage }] =
          await Promise.all([
            import("@/features/tag-picker/logic/tag-picker-background-logic"),
            import("@/features/tag-picker/storage/tag-picker-preferences-storage"),
          ]);
        return new TagPickerBackgroundLogic({
          ...deps,
          folderLocks: navigator.locks,
          preferencesStorage: new TagPickerPreferencesStorage({
            storage: deps.webExtAPIs.storage.local,
          }),
        });
      },
      {
        createFolder: "call",
        renameFolder: "call",
        deleteFolder: "call",
        getTagFolders: "call",
        reorderFolderChild: "call",
        addViewToFolder: "call",
        removeFolderMember: "call",
        getPreferences: "call",
        setListMode: "call",
        setRecentTagIds: "call",
        searchUserTags: "call",
      },
    ).module,
    dashboard: new DashboardBackgroundLogic({
      ...deps,
      dashboardStorage: new DashboardStorage({
        storageArea: deps.webExtAPIs.storage.local,
      }),
    }),
    instagram: lazyBackgroundModule(
      errorHandling,
      async () => {
        const [
          { InstagramBackgroundLogic },
          { InstagramVideoMutedPreferenceStorage },
        ] = await Promise.all([
          import("@/features/instagram/logic/instagram-background-logic"),
          import("@/features/instagram/storage/instagram-video-muted-preference-storage"),
        ]);
        return new InstagramBackgroundLogic({
          ...deps,
          videoMutedPreferenceStorage: new InstagramVideoMutedPreferenceStorage(
            { scripting: deps.webExtAPIs.scripting },
          ),
        });
      },
      {
        getVideoMutedPreference: "call",
        setVideoMutedPreference: "call",
      },
    ).module,
    searchPersistence: new SearchPersistenceBackgroundLogic({
      errorHandling,
      storage: new SearchStorage({
        storage: deps.webExtAPIs.storage.local,
        browserLocalStorage:
          (globalThis as { localStorage?: BrowserLocalStorageInterface })
            .localStorage ?? null,
      }),
    }),
    searchPerformance: new SearchPerformanceBackgroundLogic({
      ...deps,
      pageLifecycle: new BrowserPageLifecycleService({
        window: globalThis.window,
      }),
    }),
    globalUI: new GlobalUIBackgroundLogic({
      ...deps,
      globalUIStorage,
    }),
    kindleClippingsTool: lazyBackgroundModule(
      errorHandling,
      async () => {
        const [{ KindleClippingsToolBackgroundLogic }, kindleClippingsStorage] =
          await Promise.all([
            import("@/features/kindle-clippings/logic/kindle-clippings-tool-background-logic"),
            createKindleClippingsStorage({
              webExtAPIs: deps.webExtAPIs,
              logger: deps.services.logger,
            }),
          ]);
        return new KindleClippingsToolBackgroundLogic({
          ...deps,
          kindleClippingsStorage,
        });
      },
      {
        getLastSuccessfulParseTime: "call",
        storeLastSuccessfulParseTime: "call",
        getLastImportState: "call",
        saveLastImportState: "call",
        deleteLastImportState: "call",
        getLastManualImportStartedAt: "call",
        saveLastManualImportStartedAt: "call",
      },
    ).module,
    tutorial: lazyBackgroundModule(
      errorHandling,
      async () => {
        const { TutorialBackgroundLogic } =
          await import("@/features/tutorial/logic/tutorial-background-logic");
        return new TutorialBackgroundLogic(deps);
      },
      {
        setupTutorialSession: "call",
      },
    ).module,
    permissions: new PermissionsBackgroundLogic(deps),
    webExtension: lazyBackgroundModule(
      errorHandling,
      async () => {
        const [
          { WebExtensionBackgroundLogic },
          { PageElementService },
          { WebExtensionNavigationService },
        ] = await Promise.all([
          import("@/features/web-extension-api/logic/web-extension-background-logic"),
          import("@/features/web-extension-api/services/page-element-service"),
          import("@/features/web-extension-api/services/web-extension-navigation-service"),
        ]);
        return new WebExtensionBackgroundLogic({
          ...deps,
          navigationService: new WebExtensionNavigationService({
            runtime: deps.webExtAPIs.runtime,
            tabs: deps.webExtAPIs.tabs,
          }),
          pageElementService: new PageElementService({
            scripting: deps.webExtAPIs.scripting,
          }),
        });
      },
      {
        openOptionsPage: "call",
        openTab: "call",
        notifyWhenCustomElementDefined: "call",
      },
    ).module,
    userProfile: new UserProfileBackgroundLogic(deps),
    libraryResources: new LibraryResourcesBackgroundLogic(deps),
    // Outside the extension the alarms API is a no-op mock, so there is
    // no sync schedule to reconcile.
    kindleImport: Object.assign(kindleImport.module, {
      refreshForCurrentUser: async () => {
        if (!isExtensionServiceWorker) return;
        await (await kindleImport.load()).refreshForCurrentUser();
      },
    }),
    aiExecutions: lazyBackgroundModule(
      errorHandling,
      async () => {
        const { AiExecutionsBackgroundLogic } =
          await import("@/features/ai-runtime/logic/ai-executions-background-logic");
        return new AiExecutionsBackgroundLogic(deps);
      },
      {
        resolveTaskSelection: "call",
        listConnections: "call",
        listConnectionModels: "call",
        refreshConnectionModels: "call",
        createApiKeyConnection: "call",
        startSubscription: "call",
        getSubscription: "call",
        streamSubscription: "stream",
        cancelSubscription: "call",
        submitSubscriptionCode: "call",
        validateConnection: "call",
        deleteConnection: "call",
        getTaskPreference: "call",
        updateTaskPreference: "call",
        startExecution: "call",
        getExecution: "call",
        streamExecution: "stream",
        decideApproval: "call",
        steerExecution: "call",
        cancelExecution: "call",
      },
    ).module,
    aiChat: lazyBackgroundModule(
      errorHandling,
      async () => {
        const [{ AgentChatBackgroundLogic }, { AgentChatPreferencesStorage }] =
          await Promise.all([
            import("@/features/ai-chat/logic/agent-chat-background-logic"),
            import("@/features/ai-chat/storage/agent-chat-preferences-storage"),
          ]);
        return new AgentChatBackgroundLogic({
          ...deps,
          preferencesStorage: new AgentChatPreferencesStorage({
            storage: deps.webExtAPIs.storage.local,
          }),
        });
      },
      {
        saveThread: "call",
        getThreadEntity: "call",
        getThreadReferences: "call",
        getThread: "call",
        getThreads: "call",
        deleteThread: "call",
        isDebugAskAIEnabled: "call",
        prepareProviderRuntimeReferences: "call",
      },
    ).module,
  };
}
