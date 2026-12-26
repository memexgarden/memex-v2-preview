import { ConsoleLoggerService } from "@app/common/features/core/services/console-logger-service";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { getNativeHostEnvironment } from "@/features/core/utils/host-environment";
import { postMobileWebViewReady } from "@/features/mobile-browser/ui/mobile-browser-messages";
import { MobileInstanceSelection } from "@/features/self-hosting/ui/mobile-instance-selection";
import { ThemePreferenceSwitch } from "@/features/core/ui/components/theme-preference-switch";
import { createElement, lazy } from "react";
import { SourceIcon } from "@/features/core/ui/components/source-icon";
import { MemexEditorContext } from "@/features/editor/ui/contexts";
import { DashboardSettingsOverlayLoadingFallback } from "@/features/dashboard/ui/dashboard-settings-overlay-loading-fallback";
import {
  preloadSettingsUI,
  preloadSettingsUIModule,
} from "@/features/settings/ui/preload-ui";
import {
  checkAISubscriptionSetupIfMissing,
  showAISubscriptionSetupIfMissing,
} from "@/features/ai-runtime/ui/provider-connection-required";
import { hasConnectedAIProvider } from "@/features/ai-runtime/types";
import { DASHBOARD_SEARCH_VIEW_MODE_STORAGE_KEY } from "@/features/search/storage/search-storage";
import {
  SearchSelectionController,
  useSearchSelectionValue,
} from "@/features/search/ui/search-container/selection-controller";
import { ResultCardFrame } from "@/features/search/ui/result-cards/result-card-frame";
import { dashboardServices } from "@/features/core/live/dashboard-services";
import { readStoredWebSessionHint } from "@/features/auth/utils/web-session-hint";
import { getDashboardPageLocalStorage } from "@/features/core/live/get-dashboard-page-local-storage";
import { fullScreenOverlayRegistry } from "@/features/app-runtime/ui/full-screen-overlay-registry";
import { LazyTagPicker } from "@/features/tag-picker/ui/lazy-picker";
import { ResolvedImage } from "@/features/image-support/ui/resolved-image";
import { useResolvedImageCandidateWithBgModules } from "@/features/image-support/ui/use-resolved-image-candidate";
import { isDirectUiSafeImageUrl } from "@/features/image-support/utils/allowed-remote-image-hosts";
import { MEMEX_RESULT_CARD_DRAG_MIME_TYPE } from "@/features/core/utils/obsidian-result-card-contract";
import { isObsidianHostedDashboard } from "@/features/obsidian/utils/hosted-dashboard";
import { lazySurface } from "@/features/core/ui/lazy-surface";

import {
  openFeaturebaseSupportChat,
  toggleFeaturebaseSupportChat,
} from "@/features/help/utils/open-featurebase-chat";
import {
  KINDLE_IMPORT_DEFAULT_SYNCS_PER_DAY,
  forceKindleImportSync,
  startKindleImportLoginFlow,
} from "@/features/kindle-import/ui/start-login-flow";
import { formatSyncTooltip } from "@/features/kindle-import/ui/sync-tooltip";
import { isKindleImportAuthIntent } from "@/features/kindle-import-routing/utils/auth-intent";
import {
  hslToRgb,
  parseRgb,
  rgbToHsl,
} from "@/features/core/utils/color-conversion";
import { AnnotationEditorReferenceSearchProvider } from "@/features/annotations/ui/annotation-editor/reference-search-context";
import { startLandingDemoSignup } from "@/features/demo-mode/utils/config";
import { dispatchOptimisticSharedNavigation } from "@/features/sharing/ui/optimistic-shared-navigation";
import type { AccountMenuVariant, ExtUICapabilities } from "./ui-capabilities";
import { openSearchResult } from "@/features/search/ui/search-container/open-search-result";
import {
  lazyAgentPluginSetup,
  lazyCreditPrices,
  lazyNotesList,
  lazySearchContainer,
  lazySelfHostingAdminPage,
  lazyServerUpdateNotice,
  lazyShareDisplayNameGate,
} from "./lazy-app-ui-modules";
import {
  lazyContentEntityOverlays,
  lazyEditorVoiceInput,
  lazyMarkdownContent,
  lazyMemexEditor,
  lazyMobileShareFlow,
  lazySearchResultCards,
} from "./lazy-ui-modules";
import { editorUICapabilities } from "./editor-ui-capabilities";

const ReferenceSearchOverlaySurface = lazySurface(
  async () =>
    (await import("@/features/app-runtime/ui/reference-search-overlay"))
      .AppReferenceSearchOverlaySurface,
);

const AutoTaggingManagerOverlay = lazySurface(
  async () =>
    (await import("@/features/auto-tagging/ui")).AutoTaggingManagerOverlay,
);

const OnboardingResumeOverlay = lazySurface(
  async () =>
    (await import("@/features/onboarding/ui/resume-overlay"))
      .OnboardingResumeOverlay,
);
const SaveNotification = lazySurface(
  async () =>
    (await import("@/features/in-page-ui/ui/save-notification"))
      .SaveNotification,
);

const SearchShareModal = lazySurface(
  async () =>
    (await import("@/features/sharing/ui/search-share-modal")).SearchShareModal,
);
const ChatThreadShareDropdownContent = lazySurface(
  async () =>
    (await import("@/features/sharing/ui/chat-thread-share-modal"))
      .ChatThreadShareDropdownContent,
);

const ShareDisplayNameGateOverlay = lazySurface(
  async () =>
    (await lazyShareDisplayNameGate.load()).ShareDisplayNameGateOverlay,
);
const AgentPluginSetup = lazySurface(
  async () => (await lazyAgentPluginSetup.load()).AppAgentPluginSetup,
);

const AiSearchSetup = lazySurface(
  async () =>
    (await import("@/features/self-hosting/ui/ai-search-setup")).AiSearchSetup,
);

const SelfHostingAdminPage = lazy(() =>
  lazySelfHostingAdminPage
    .load()
    .then((module) => ({ default: module.SelfHostingAdminPage })),
);
const ServerUpdateNotice = lazySurface(
  async () => (await lazyServerUpdateNotice.load()).ServerUpdateNotice,
);
const ProviderConnectionOverlay = lazySurface(
  async () =>
    (await import("@/features/ai-chat/ui/provider-connection-gate"))
      .ProviderConnectionOverlay,
);

const AddCreditsView = lazySurface(
  async () =>
    (await import("@/features/entitlements/ui/add-credits")).AddCreditsView,
);
const SelfHostedCreditPrices = lazySurface(
  async () => (await lazyCreditPrices.load()).SelfHostedCreditPrices,
);
const BillingCreditPrices = lazySurface(
  async () => (await lazyCreditPrices.load()).BillingCreditPrices,
);

const ViewsRoute = lazy(() =>
  import("@/features/app-runtime/ui/views-route").then((module) => ({
    default: module.AppViewsRoute,
  })),
);

// The account menu has a desktop popup and a phone sheet, each in its own
// module, so a layout downloads only the one it shows. The dashboard and the
// in-page sidebar preload that one, so the first opening does not wait for it.
const MemexMenuOverlay = lazySurface(
  async () =>
    (await import("@/features/help/ui/memex-menu-overlay")).MemexMenuOverlay,
);
const MemexMenuContent = lazySurface(
  async () =>
    (await import("@/features/help/ui/memex-menu-content")).MemexMenuContent,
);
export const preloadAccountMenu = (
  variant: AccountMenuVariant,
): Promise<void> =>
  (variant === "sheet" ? MemexMenuContent : MemexMenuOverlay).preload();

// The dashboard does not render the in-page UI, the Obsidian template editor
// or the Kindle viewer on load, so they load when first rendered.
const Sidebar = lazy(() =>
  // The sidebar shows the notice of an old server, so both load together.
  Promise.all([
    import("@/features/in-page-ui/ui/sidebar"),
    lazyServerUpdateNotice.load(),
  ]).then(([module]) => ({ default: module.Sidebar })),
);
const HighlightingTooltip = lazy(() =>
  import("@/features/in-page-ui/ui/highlighting-tooltip").then((module) => ({
    default: module.HighlightingTooltip,
  })),
);
const YouTubeInjection = lazy(() =>
  import("@/features/in-page-ui/ui/youtube-injections").then((module) => ({
    default: module.YouTubeInjection,
  })),
);
const ImportProgressButton = lazySurface(
  async () =>
    (await import("@/features/dashboard/ui/import-progress-button"))
      .DashboardImportProgressButton,
);
// Not suspending, so the dashboard's initial search surface renders at once
// instead of tripping React's 300 ms Suspense fallback throttle.
const SearchComponent = lazySurface(async () => {
  // The dashboard's search field shows the import button, so both load together.
  const [module] = await Promise.all([
    lazySearchContainer.load(),
    ImportProgressButton.preload(),
  ]);
  return module.SearchComponent;
});
export const preloadSearchComponent = (): Promise<void> =>
  SearchComponent.preload();
const KindleResultsViewer = lazy(() =>
  // The viewer shows the books as result cards, so both load together.
  Promise.all([
    import("@/features/kindle-clippings/ui/kindle-clippings-tool-landing"),
    lazySearchResultCards.load(),
  ]).then(([module]) => ({ default: module.KindleResultsViewer })),
);
const KindleResultsSkeleton = lazy(() =>
  import("@/features/kindle-clippings/ui/kindle-results-toolbar").then(
    (module) => ({
      default: module.KindleResultsSkeleton,
    }),
  ),
);
// Not suspending, so a view whose code is already loaded (warmed at boot)
// renders at once instead of after React's Suspense reveal throttle.
const AgentChatView = lazySurface(async () => {
  // The chat shows these from its first frame, so all load together.
  const [module] = await Promise.all([
    import("@/features/app-runtime/ui/agent-chat-view"),
    lazyMemexEditor.load(),
    lazyEditorVoiceInput.load(),
    lazyMobileShareFlow.load(),
    lazyMarkdownContent.load(),
    PromptTemplates.preload(),
    AIChatModelSelectorDropdown.preload(),
  ]);
  return module.AppAgentChatView;
});
export const preloadAgentChatView = (): Promise<void> =>
  AgentChatView.preload();
const PromptTemplates = lazySurface(
  async () => (await import("@/features/prompt-templates/ui")).PromptTemplates,
);
const AIChatModelPickerOverlay = lazySurface(
  async () =>
    (await import("@/features/ai-chat/ui/model-controls"))
      .AIChatModelPickerOverlay,
);
const AIChatModelSelectorDropdown = lazySurface(
  async () =>
    (await import("@/features/ai-chat/ui/model-controls"))
      .AIChatModelSelectorDropdown,
);

const supportChatLogger = new ConsoleLoggerService({ minLevel: "debug" });

const DashboardInitialEmptyStateContent = lazySurface(
  async () =>
    (await import("@/features/dashboard/ui/dashboard-initial-empty-state"))
      .DashboardInitialEmptyStateContent,
);
const SettingsComponent = lazySurface(
  async () => (await preloadSettingsUIModule()).SettingsComponent,
  { fallback: createElement(DashboardSettingsOverlayLoadingFallback) },
);
const NotesSidebarSurface = lazySurface(
  async () => (await lazyNotesList.load()).NotesSidebarSurface,
);
const NotesList = lazy(() =>
  lazyNotesList.load().then((module) => ({ default: module.NotesList })),
);
const ContentEntityNotesOverlay = lazySurface(
  async () =>
    (await lazyContentEntityOverlays.load()).ContentEntityNotesOverlay,
);
const ContentEntityOverlayFrame = lazySurface(
  async () =>
    (await lazyContentEntityOverlays.load()).ContentEntityOverlayFrame,
);
const ReaderSidebar = lazy(() =>
  import("@/features/reader-sidebar/ui").then((module) => ({
    default: module.ReaderSidebar,
  })),
);

export const createAppUICapabilities = (): ExtUICapabilities => ({
  auth: {
    getNativeHostEnvironment,
    postAuthWebViewReady: () => postMobileWebViewReady("auth"),
    loadRelayProviderTokens: () =>
      import("@/features/auth/utils/oauth-relay-provider-token"),
    MobileInstanceSelection,
    ThemePreferenceSwitch,
  },
  editor: editorUICapabilities,
  search: {
    dashboardSearchViewModeStorageKey: DASHBOARD_SEARCH_VIEW_MODE_STORAGE_KEY,
    SearchComponent,
    openSearchResult,
    createSelectionController: (persistence) =>
      new SearchSelectionController(persistence),
    useSearchSelectionValue,
    ReferenceSearchOverlaySurface,
    ResultCardFrame,
  },
  icons: { SourceIcon },
  userProfile: { ShareDisplayNameGateOverlay },
  sharing: {
    SearchShareModal,
    ChatThreadShareDropdownContent,
    dispatchOptimisticNavigation: dispatchOptimisticSharedNavigation,
  },
  externalAgents: { AgentPluginSetup },
  entitlements: {
    AddCreditsView,
    SelfHostedCreditPrices,
    BillingCreditPrices,
    requestRestorePurchase: async (request) =>
      (
        await import("@/features/entitlements/ui/restore-purchase-flow")
      ).requestRestorePurchaseFlow(request),
  },
  selfHosting: {
    AiSearchSetup,
    AdminPage: SelfHostingAdminPage,
    ServerUpdateNotice,
  },
  onboarding: { ResumeOverlay: OnboardingResumeOverlay },
  autoTagging: { ManagerOverlay: AutoTaggingManagerOverlay },
  browserDeviceInfo: editorUICapabilities.browserDeviceInfo,
  inPageUi: {
    Sidebar,
    HighlightingTooltip,
    YouTubeInjection,
    fullScreenOverlayRegistry,
    TagPicker: LazyTagPicker,
    SaveNotification,
  },
  imageSupport: {
    ResolvedImage,
    useResolvedImageCandidateWithBgModules,
    isDirectUiSafeImageUrl,
  },
  obsidian: {
    isObsidianHostedDashboard,
    MEMEX_RESULT_CARD_DRAG_MIME_TYPE,
  },
  dashboard: {
    DashboardInitialEmptyStateContent,
    NotesSidebarSurface,
    NotesList,
    ContentEntityNotesOverlay,
    ContentEntityOverlayFrame,
    ReaderSidebar,
    SettingsComponent,
    preloadSettings: preloadSettingsUI,
    ViewsRoute,
    ImportProgressButton,
    startLandingDemoSignup,
    postWebViewReady: () => postMobileWebViewReady("dashboard"),
    services: dashboardServices,
    getPageLocalStorage: getDashboardPageLocalStorage,
    getStoredUserId: () => readStoredWebSessionHint()?.userId,
  },
  aiRuntime: {
    hasConnectedAIProvider,
    checkAISubscriptionSetupIfMissing,
    showAISubscriptionSetupIfMissing,
  },
  promptTemplates: { PromptTemplates },
  agentChat: {
    AgentChatView,
    AIChatModelPickerOverlay,
    AIChatModelSelectorDropdown,
    ProviderConnectionOverlay,
  },
  accountMenu: {
    MemexMenuOverlay,
    MemexMenuContent,
    preloadAccountMenu,
  },
  supportChat: {
    openSupportChat: (params) =>
      openFeaturebaseSupportChat(supportChatLogger, params),
    toggleSupportChat: (params) =>
      toggleFeaturebaseSupportChat(supportChatLogger, params),
  },
  kindleImport: {
    defaultSyncsPerDay: KINDLE_IMPORT_DEFAULT_SYNCS_PER_DAY,
    forceSync: forceKindleImportSync,
    startLoginFlow: startKindleImportLoginFlow,
    formatSyncTooltip,
    isAuthIntent: isKindleImportAuthIntent,
    loadDashboardImport: () =>
      Promise.all([
        import("@/features/kindle-import/utils/dashboard-import"),
        import("@/features/kindle-clippings/utils/kindle-clippings"),
        import("@/features/kindle-import/utils/skipped-kindle-books-message"),
      ]).then(([module, clippings, message]) => ({
        prepareDashboardImport: (params) =>
          runBoundaryEffect(
            module.prepareKindleDashboardImport({
              ...params,
              buildBookExport: clippings.buildKindleClippingsBookExport,
            }),
          ),
        formatSkippedBooksMessage:
          message.formatSkippedKindleImportBooksMessage,
        savePreparedDashboardImport: (params) =>
          runBoundaryEffect(module.savePreparedKindleDashboardImport(params)),
        updateDashboardImportContentEntitySaveState:
          module.updateKindleImportContentEntitySaveState,
      })),
  },
  kindleClippingsTool: {
    // The import's result cards show the highlights in the editor, so it
    // loads with the tool and the cards render complete.
    load: () =>
      Promise.all([
        import("@/features/kindle-clippings/ui/kindle-clippings-tool-landing-logic"),
        lazyMemexEditor.load(),
      ]).then(([module]) => ({
        createLandingLogicDependencies:
          module.createKindleClippingsToolLandingLogicDependencies,
        LandingLogic: module.KindleClippingsToolLandingLogic,
        createBookEnricher: module.createKindleClippingBookEnricher,
        getBookMetadataForStorage: module.getBookMetadataForStorage,
      })),
    ResultsSkeleton: KindleResultsSkeleton,
    ResultsViewer: KindleResultsViewer,
  },
  annotations: {
    AnnotationEditorReferenceSearchProvider,
    colorUtils: {
      hslToRgb,
      parseRgb,
      rgbToHsl,
    },
  },
});
