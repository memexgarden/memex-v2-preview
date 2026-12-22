import {
  forwardRef,
  Suspense,
  useContext,
  type ComponentProps,
  type ComponentType,
  type FC,
  type ReactElement,
} from "react";
import type { SourceIcon } from "@/features/icons/source-icon";
import type {
  MemexEditorProps,
  MemexEditorRef,
  MemexEditorWithRuntimeProps,
  MemexEditorContext,
  MemexStaticContentProps,
} from "@/features/editor/types";
import type { SearchComponent as SearchComponentImplementation } from "@/features/search/ui/search-container";
import type { SearchComponentProps } from "@/features/search/ui/search-container/search-component-props";
import type { SearchResultCardOverrides } from "@/features/search/ui/search-container/search-result-types";
import type {
  DASHBOARD_SEARCH_VIEW_MODE_STORAGE_KEY,
  SearchResultEntity,
} from "@/features/search/ui/search-container/logic";
import type { SearchLogicDependencies } from "@/features/search/ui/search-container/search-logic-types";
import type {
  SearchSelectionController,
  useSearchSelectionValue,
} from "@/features/search/ui/search-container/selection-controller";
import type { ReferenceSearchOverlaySurfaceProps } from "@/features/search/ui/reference-search-overlay/types";
import type { ResultCardFrame } from "@/features/ui-components/ui/result-card-frame";
import type { ViewsRouteProps } from "@/features/views/types";
import type { PageLocalStorageInterface } from "@/features/dashboard/storage/types";
import type {
  NotesListProps,
  NotesSidebarSurfaceProps,
} from "@/features/notes-list/types";
import type {
  ContentEntityNotesOverlayProps,
  ContentEntityOverlayFrameProps,
} from "@/features/content-entity-actions/types";
import type {
  DashboardImportProgressButtonProps,
  DashboardServices,
} from "@/features/dashboard/types";
import { ExtUIContext, useUIContext } from "./context-provider";
import type { ErrorHandlingBackgroundRemoteInterface } from "@/features/error-handling/logic/types";
import type {
  ChatThreadShareDropdownContentProps,
  SearchShareModalProps,
} from "@/features/sharing/types";
import type { dispatchOptimisticSharedNavigation } from "@/features/sharing/ui/optimistic-shared-navigation";
import type { AgentPluginSetupProps } from "@/features/external-agent-handoff/types";
import type {
  AiSearchSetupProps,
  SelfHostingAdminPageProps,
} from "@/features/self-hosting/types";
import type {
  AddCreditsViewProps,
  MobileRestorePurchaseBridgeResult,
  SelfHostedCreditPricesProps,
} from "@/features/entitlements/types";
import type { OnboardingResumeOverlayProps } from "@/features/onboarding/types";
import type { SaveNotificationProps } from "@/features/in-page-ui/types";
import type { AutoTaggingManagerOverlayProps } from "@/features/auto-tagging/types";
import type { TagPickerProps } from "@/features/tag-picker/types";
import { useLogic } from "@/features/core/logic/use-logic";
import { Alert } from "@/features/core/ui/coss/alert";
import { LazyUIModuleLogic } from "./lazy-ui-module-logic";
import {
  lazyMemexEditor,
  lazyMemexStaticContent,
  lazySearchResultCards,
  type LazyUIModule,
} from "./lazy-ui-modules";
import type { OpenSearchResult } from "@/features/search/ui/search-container/types";
import type { BrowserDeviceInfo } from "@/features/ui-environment/device-info";
import type { resolveSelectorHighlightColorValue } from "@/features/annotation-colors/highlight-colors";
import type { ResolvedImage as ResolvedImageComponent } from "@/features/image-support/ui/resolved-image";
import type { useResolvedImageCandidateWithBgModules as useResolvedImageCandidateWithBgModulesImplementation } from "@/features/image-support/ui/use-resolved-image-candidate";
import type { isDirectUiSafeImageUrl } from "@/features/image-support/allowed-remote-image-hosts";
import type { HostEnvironment } from "@/features/ui-environment/types";
import type { MobileInstanceSelection } from "@/features/self-hosting/ui/mobile-instance-selection";
import type { ThemePreferenceSwitch } from "@/features/ui-theme/ui/theme-preference-switch";
import type { isObsidianHostedDashboard } from "@/features/obsidian/sidebar-iframe-bridge";
import type { ResultTemplateEditor as ResultTemplateEditorComponent } from "@/features/obsidian/ui/result-template-editor";
import type { Sidebar } from "@/features/in-page-ui/ui/sidebar";
import type { HighlightingTooltip as HighlightingTooltipComponent } from "@/features/in-page-ui/ui/highlighting-tooltip";
import type { YouTubeInjection as YouTubeInjectionComponent } from "@/features/in-page-ui/ui/youtube-injections";
import type { FullScreenOverlayRegistry } from "@/features/core/ui/full-screen-overlay-context";
import type { AgentChatViewProps } from "@/features/agent-chat/ui/agent-chat-view-props";
import type { hasConnectedAIProvider } from "@/features/ai-runtime/types";
import type {
  checkAISubscriptionSetupIfMissing,
  showAISubscriptionSetupIfMissing,
} from "@/features/ai-runtime/ui/provider-connection-required";
import type {
  AIChatModelPickerOverlayProps,
  AIChatModelSelectorDropdownProps,
} from "@/features/agent-chat/ui/model-controls";
import type { ProviderConnectionOverlayProps } from "@/features/agent-chat/types";
import type { MemexMenuContentProps } from "@/features/help/ui/memex-menu-content";
import type { MemexMenuOverlayProps } from "@/features/help/ui/memex-menu-overlay";
import type { FeaturebaseSupportChatAction } from "@/features/help/utils/open-featurebase-chat";
import type {
  forceKindleImportSync,
  startKindleImportLoginFlow,
} from "@/features/kindle-import/ui/start-login-flow";
import type { formatSyncTooltip } from "@/features/kindle-import/ui/sync-tooltip";
import type { isKindleImportAuthIntent } from "@/features/kindle-import/auth-intent";
import type {
  formatSkippedKindleImportBooksMessage,
  PreparedKindleDashboardImport,
  savePreparedKindleDashboardImport,
  StoredKindleClippingsImportStateForDashboard,
  updateKindleImportContentEntitySaveState,
} from "@/features/kindle-import/dashboard-import";
import type {
  hslToRgb,
  parseRgb,
  rgbToHsl,
} from "@/features/annotations/utils/color-utils";
import type {
  createKindleClippingBookEnricher,
  createKindleClippingsToolLandingLogicDependencies,
  getBookMetadataForStorage,
  KindleClippingsToolLandingLogic,
} from "@/features/kindle-clippings/ui/kindle-clippings-tool-landing-logic";
import type { KindleResultsViewer } from "@/features/kindle-clippings/ui/kindle-clippings-tool-landing";
import type { KindleResultsSkeleton } from "@/features/kindle-clippings/ui/kindle-results-toolbar";
/** The Kindle clippings tool logic, which only the import overlay uses. */
export type KindleClippingsToolModule = {
  createLandingLogicDependencies: typeof createKindleClippingsToolLandingLogicDependencies;
  LandingLogic: typeof KindleClippingsToolLandingLogic;
  createBookEnricher: typeof createKindleClippingBookEnricher;
  getBookMetadataForStorage: typeof getBookMetadataForStorage;
};
/** The Kindle dashboard import, which loads when an import starts. */
export type KindleDashboardImportModule = {
  prepareDashboardImport: (
    state: StoredKindleClippingsImportStateForDashboard,
  ) => Promise<PreparedKindleDashboardImport>;
  formatSkippedBooksMessage: typeof formatSkippedKindleImportBooksMessage;
  savePreparedDashboardImport: typeof savePreparedKindleDashboardImport;
  updateDashboardImportContentEntitySaveState: typeof updateKindleImportContentEntitySaveState;
};
/** The account menu a layout shows: the desktop popup or the phone sheet. */
export type AccountMenuVariant = "popup" | "sheet";
export type ExtUICapabilities = {
  auth: {
    getNativeHostEnvironment(windowObject: Window): HostEnvironment | undefined;
    postAuthWebViewReady(): void;
    /** Loads the reader of the token that a sign-in popup leaves. */
    loadRelayProviderTokens(): Promise<
      typeof import("@/features/auth/utils/oauth-relay-provider-token")
    >;
    MobileInstanceSelection: typeof MobileInstanceSelection;
    ThemePreferenceSwitch: typeof ThemePreferenceSwitch;
  };
  icons: {
    SourceIcon: typeof SourceIcon;
  };
  browserDeviceInfo: ExtUICapabilities["editor"]["browserDeviceInfo"];
  editor: {
    MemexEditorContext: typeof MemexEditorContext;
    TagPicker: ComponentType<TagPickerProps>;
    browserDeviceInfo: {
      subscribe(listener: () => void): () => void;
      getSnapshot(): BrowserDeviceInfo;
      getServerSnapshot(): BrowserDeviceInfo;
    };
    resolveSelectorHighlightColorValue: typeof resolveSelectorHighlightColorValue;
  };
  sharing: {
    SearchShareModal: ComponentType<SearchShareModalProps>;
    ChatThreadShareDropdownContent: ComponentType<ChatThreadShareDropdownContentProps>;
    dispatchOptimisticNavigation: typeof dispatchOptimisticSharedNavigation;
  };
  externalAgents: { AgentPluginSetup: ComponentType<AgentPluginSetupProps> };
  entitlements: {
    AddCreditsView: ComponentType<AddCreditsViewProps>;
    SelfHostedCreditPrices: ComponentType<SelfHostedCreditPricesProps>;
    BillingCreditPrices: ComponentType;
    requestRestorePurchase(request: {
      source: string;
    }): Promise<MobileRestorePurchaseBridgeResult>;
  };
  selfHosting: {
    AiSearchSetup: ComponentType<AiSearchSetupProps>;
    AdminPage: ComponentType<SelfHostingAdminPageProps>;
    ServerUpdateNotice: ComponentType<{ className?: string }>;
  };
  onboarding: { ResumeOverlay: ComponentType<OnboardingResumeOverlayProps> };
  autoTagging: {
    ManagerOverlay: ComponentType<AutoTaggingManagerOverlayProps>;
  };
  search: {
    dashboardSearchViewModeStorageKey: typeof DASHBOARD_SEARCH_VIEW_MODE_STORAGE_KEY;
    SearchComponent: typeof SearchComponentImplementation;
    openSearchResult: OpenSearchResult;
    createSelectionController: (
      persistence: ConstructorParameters<typeof SearchSelectionController>[0],
    ) => SearchSelectionController;
    useSearchSelectionValue: typeof useSearchSelectionValue;
    ReferenceSearchOverlaySurface: ComponentType<ReferenceSearchOverlaySurfaceProps>;
    ResultCardFrame: typeof ResultCardFrame;
  };
  inPageUi: {
    Sidebar: ComponentType<ComponentProps<typeof Sidebar>>;
    HighlightingTooltip: ComponentType<
      ComponentProps<typeof HighlightingTooltipComponent>
    >;
    YouTubeInjection: ComponentType<
      ComponentProps<typeof YouTubeInjectionComponent>
    >;
    fullScreenOverlayRegistry: FullScreenOverlayRegistry;
    TagPicker: ComponentType<TagPickerProps>;
    SaveNotification: ComponentType<SaveNotificationProps>;
  };
  imageSupport: {
    ResolvedImage: typeof ResolvedImageComponent;
    useResolvedImageCandidateWithBgModules: typeof useResolvedImageCandidateWithBgModulesImplementation;
    isDirectUiSafeImageUrl: typeof isDirectUiSafeImageUrl;
  };
  obsidian: {
    isObsidianHostedDashboard: typeof isObsidianHostedDashboard;
    ResultTemplateEditor: ComponentType<
      ComponentProps<typeof ResultTemplateEditorComponent>
    >;
    MEMEX_RESULT_CARD_DRAG_MIME_TYPE: typeof import("@/features/obsidian/result-card-format").MEMEX_RESULT_CARD_DRAG_MIME_TYPE;
  };
  dashboard: {
    DashboardInitialEmptyStateContent: typeof import("@/features/dashboard/ui/dashboard-initial-empty-state").DashboardInitialEmptyStateContent;
    NotesSidebarSurface: ComponentType<NotesSidebarSurfaceProps>;
    NotesList: ComponentType<NotesListProps>;
    ContentEntityNotesOverlay: ComponentType<ContentEntityNotesOverlayProps>;
    ContentEntityOverlayFrame: ComponentType<ContentEntityOverlayFrameProps>;
    ReaderSidebar: ComponentType<
      ComponentProps<
        typeof import("@/features/reader-sidebar/ui").ReaderSidebar
      >
    >;
    SettingsComponent: ComponentType<
      ComponentProps<typeof import("@/features/settings/ui").SettingsComponent>
    >;
    /** Loads the settings ahead of their first opening. */
    preloadSettings(
      errorHandling?: ErrorHandlingBackgroundRemoteInterface,
    ): void;
    ViewsRoute: ComponentType<ViewsRouteProps>;
    ImportProgressButton: ComponentType<DashboardImportProgressButtonProps>;
    startLandingDemoSignup(userId: string): Promise<void>;
    postWebViewReady(): void;
    services: DashboardServices;
    /** The page's stored dashboard values. Null where the page holds none. */
    getPageLocalStorage: () => PageLocalStorageInterface | null;
  };
  aiRuntime: {
    hasConnectedAIProvider: typeof hasConnectedAIProvider;
    checkAISubscriptionSetupIfMissing: typeof checkAISubscriptionSetupIfMissing;
    showAISubscriptionSetupIfMissing: typeof showAISubscriptionSetupIfMissing;
  };
  agentChat: {
    AgentChatView: ComponentType<AgentChatViewProps>;
    AIChatModelPickerOverlay: ComponentType<AIChatModelPickerOverlayProps>;
    AIChatModelSelectorDropdown: ComponentType<AIChatModelSelectorDropdownProps>;
    ProviderConnectionOverlay: ComponentType<ProviderConnectionOverlayProps>;
  };
  accountMenu: {
    hideSidebarAccountActions?: boolean;
    MemexMenuOverlay: ComponentType<MemexMenuOverlayProps>;
    MemexMenuContent: ComponentType<MemexMenuContentProps>;
    /** Loads one version's code ahead of its first opening. */
    preloadAccountMenu: (variant: AccountMenuVariant) => Promise<void>;
  };
  supportChat: {
    openSupportChat: FeaturebaseSupportChatAction;
    toggleSupportChat: FeaturebaseSupportChatAction;
  };
  kindleImport: {
    defaultSyncsPerDay: typeof import("@/features/kindle-import/ui/start-login-flow").KINDLE_IMPORT_DEFAULT_SYNCS_PER_DAY;
    forceSync: typeof forceKindleImportSync;
    startLoginFlow: typeof startKindleImportLoginFlow;
    formatSyncTooltip: typeof formatSyncTooltip;
    isAuthIntent: typeof isKindleImportAuthIntent;
    /** Loads the dashboard import code when an import starts. */
    loadDashboardImport(): Promise<KindleDashboardImportModule>;
  };
  kindleClippingsTool: {
    /** Loads the tool logic when the import overlay opens. */
    load(): Promise<KindleClippingsToolModule>;
    ResultsSkeleton: ComponentType<
      ComponentProps<typeof KindleResultsSkeleton>
    >;
    ResultsViewer: ComponentType<ComponentProps<typeof KindleResultsViewer>>;
  };
  annotations: {
    colorUtils: {
      hslToRgb: typeof hslToRgb;
      parseRgb: typeof parseRgb;
      rgbToHsl: typeof rgbToHsl;
    };
  };
};
export const useUICapabilities = (): ExtUICapabilities =>
  useUIContext().uiCapabilities;
export const useMemexEditorContext = () => {
  const { MemexEditorContext } = useUICapabilities().editor;
  return useContext(MemexEditorContext);
};
/**
 * Loads a lazy UI module on first mount without suspending, so the dashboard
 * never waits for a Suspense fallback; a loaded module renders at once.
 */
export function useLazyUIModule<Module>(
  lazyModule: LazyUIModule<Module>,
  errorContext: string,
  explicitErrorHandling?: ErrorHandlingBackgroundRemoteInterface,
) {
  const context = useContext(ExtUIContext);
  const errorHandling =
    explicitErrorHandling ?? context?.bgModules.errorHandling;
  const { state } = useLogic({
    LogicClass: LazyUIModuleLogic<Module>,
    deps: {},
    initialInputs: { lazyModule, errorHandling, errorContext },
  });
  return state;
}
/** Nothing while the module loads, the message after a failed load. */
const LoadErrorAlert = ({ error }: { error: string | null }) =>
  error == null ? null : (
    <Alert role="alert" variant="error">
      {error}
    </Alert>
  );
export const MemexEditor = forwardRef<MemexEditorRef, MemexEditorProps>(
  (props, ref) => {
    const { module, loadError } = useLazyUIModule(
      lazyMemexEditor,
      "Failed to load the editor",
    );
    if (module == null) {
      return <LoadErrorAlert error={loadError} />;
    }
    const EditorComponent = module.MemexEditor;
    return <EditorComponent {...props} ref={ref} />;
  },
);
MemexEditor.displayName = "MemexEditorCapability";
export const MemexEditorWithRuntime = forwardRef<
  MemexEditorRef,
  MemexEditorWithRuntimeProps
>((props, ref) => {
  const { module, loadError } = useLazyUIModule(
    lazyMemexEditor,
    "Failed to load the editor",
  );
  if (module == null) {
    return <LoadErrorAlert error={loadError} />;
  }
  const EditorComponent = module.MemexEditorWithRuntime;
  return <EditorComponent {...props} ref={ref} />;
});
MemexEditorWithRuntime.displayName = "MemexEditorWithRuntimeCapability";
/**
 * A note or highlight document without an editor. Its renderer (tiptap,
 * ProseMirror) loads only when such content shows; the search results hold
 * their cards until it is there, so cards do not change height when it comes.
 */
export const MemexStaticContent = (
  props: MemexStaticContentProps,
): ReactElement | null => {
  const { module, loadError } = useLazyUIModule(
    lazyMemexStaticContent,
    "Failed to load the note content",
    props.runtime.bgModules.errorHandling,
  );
  if (module == null) {
    return <LoadErrorAlert error={loadError} />;
  }
  const StaticContentComponent = module.MemexStaticContent;
  return <StaticContentComponent {...props} />;
};
export const TagPicker: FC<TagPickerProps> = (props) => {
  const TagPicker = useUICapabilities().editor.TagPicker;
  return <TagPicker {...props} />;
};
export const SearchComponent: FC<SearchComponentProps> = (props) => {
  const SearchComponent = useUICapabilities().search.SearchComponent;
  return <SearchComponent {...props} />;
};
export const UniversalResultCard: FC<
  ComponentProps<
    typeof import("@/features/search/ui/result-cards").UniversalResultCard
  >
> = (props) => {
  const { module, loadError } = useLazyUIModule(
    lazySearchResultCards,
    "Failed to load the result card",
  );
  if (module == null) {
    return <LoadErrorAlert error={loadError} />;
  }
  const UniversalResultCard = module.UniversalResultCard;
  return <UniversalResultCard {...props} />;
};
export const InPageSidebar: typeof import("@/features/in-page-ui/ui/sidebar").Sidebar =
  (props) => {
    const Sidebar = useUICapabilities().inPageUi.Sidebar;
    return (
      <Suspense fallback={null}>
        <Sidebar {...props} />
      </Suspense>
    );
  };
export const HighlightingTooltip: typeof import("@/features/in-page-ui/ui/highlighting-tooltip").HighlightingTooltip =
  (props) => {
    const Tooltip = useUICapabilities().inPageUi.HighlightingTooltip;
    return (
      <Suspense fallback={null}>
        <Tooltip {...props} />
      </Suspense>
    );
  };
export const YouTubeInjection: typeof import("@/features/in-page-ui/ui/youtube-injections").YouTubeInjection =
  (props) => {
    const Injection = useUICapabilities().inPageUi.YouTubeInjection;
    return (
      <Suspense fallback={null}>
        <Injection {...props} />
      </Suspense>
    );
  };
export const ResolvedImage: typeof import("@/features/image-support/ui/resolved-image").ResolvedImage =
  (props) => {
    const Component = useUICapabilities().imageSupport.ResolvedImage;
    return <Component {...props} />;
  };
// Re-exported directly: a hook read from context breaks the rules of hooks.
export { useResolvedImageCandidateWithBgModules } from "@/features/image-support/ui/use-resolved-image-candidate";
export type { UnavailableImageRetryOptions } from "@/features/image-support/ui/use-resolved-image-candidate";
export type { SearchSelectionController } from "@/features/search/ui/search-container/selection-controller";
export type { SearchResultEntity } from "@/features/search/ui/search-container/logic";
export type { SearchLogicDependencies } from "@/features/search/ui/search-container/search-logic-types";
export type { SearchResultCardOverrides } from "@/features/search/ui/search-container/search-result-types";
export const useObsidianCapabilities = () => useUICapabilities().obsidian;
export const ResultTemplateEditor: typeof import("@/features/obsidian/ui/result-template-editor").ResultTemplateEditor =
  (props) => {
    const Component = useUICapabilities().obsidian.ResultTemplateEditor;
    return (
      <Suspense fallback={null}>
        <Component {...props} />
      </Suspense>
    );
  };
