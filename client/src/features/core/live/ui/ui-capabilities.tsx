import {
  Suspense,
  useContext,
  type ComponentProps,
  type ComponentType,
  type FC,
  type ReactElement,
} from "react";
import type { SourceIcon } from "@/features/core/ui/components/source-icon";
import type {
  MemexEditorContext,
  MemexReferenceEmbedModeContext,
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
import type { ResultCardFrame } from "@/features/search/ui/result-cards/result-card-frame";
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
import type { ShareDisplayNameGateOverlayProps } from "@/features/user-profile/ui/share-display-name-gate/types";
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
import type { AnnotationEditorReferenceSearchProviderProps } from "@/features/annotations/types";
import type { OnboardingResumeOverlayProps } from "@/features/onboarding/types";
import type { SaveNotificationProps } from "@/features/in-page-ui/types";
import type { AutoTaggingManagerOverlayProps } from "@/features/auto-tagging/types";
import type { TagPickerProps } from "@/features/tag-picker/types";
import { useLogic } from "@/features/core/logic/use-logic";
import { Alert } from "@/features/core/ui/coss/alert";
import { LazyUIModuleLogic } from "./lazy-ui-module-logic";
import {
  lazyAnnotationEditor,
  lazyAnnotationVoiceInput,
  lazyEditorVoiceInput,
  lazyMarkdownContent,
  lazyMemexEditor,
  lazyMemexStaticContent,
  lazySearchResultCards,
  type LazyUIModule,
} from "./lazy-ui-modules";
import type { OpenSearchResult } from "@/features/search/ui/search-container/types";
import type { BrowserDeviceInfo } from "@/features/core/utils/device-info";
import type { resolveSelectorHighlightColorValue } from "@/features/core/utils/annotation-colors/highlight-colors";
import type { ResolvedImage as ResolvedImageComponent } from "@/features/image-support/ui/resolved-image";
import type { useResolvedImageCandidateWithBgModules as useResolvedImageCandidateWithBgModulesImplementation } from "@/features/image-support/ui/use-resolved-image-candidate";
import type { isDirectUiSafeImageUrl } from "@/features/image-support/utils/allowed-remote-image-hosts";
import type { HostEnvironment } from "@/features/ui-environment/types";
import type { MobileInstanceSelection } from "@/features/self-hosting/ui/mobile-instance-selection";
import type { ThemePreferenceSwitch } from "@/features/core/ui/components/theme-preference-switch";
import type { isObsidianHostedDashboard } from "@/features/obsidian/utils/sidebar-iframe-bridge";
import type { ResultTemplateEditor as ResultTemplateEditorComponent } from "@/features/obsidian/ui/result-template-editor";
import type { Sidebar } from "@/features/in-page-ui/ui/sidebar";
import type { HighlightingTooltip as HighlightingTooltipComponent } from "@/features/in-page-ui/ui/highlighting-tooltip";
import type { YouTubeInjection as YouTubeInjectionComponent } from "@/features/in-page-ui/ui/youtube-injections";
import type { FullScreenOverlayRegistry } from "@/features/core/ui/full-screen-overlay-context";
import type { AgentChatViewProps } from "@/features/ai-chat/ui/agent-chat-view-props";
import type { hasConnectedAIProvider } from "@/features/ai-runtime/types";
import type {
  checkAISubscriptionSetupIfMissing,
  showAISubscriptionSetupIfMissing,
} from "@/features/ai-runtime/ui/provider-connection-required";
import type {
  AIChatModelPickerOverlayProps,
  AIChatModelSelectorDropdownProps,
} from "@/features/ai-chat/ui/model-controls";
import type { ProviderConnectionOverlayProps } from "@/features/ai-chat/types";
import type { PromptTemplatesProps } from "@/features/prompt-templates/types";
import type { MemexMenuContentProps } from "@/features/help/ui/memex-menu-content";
import type { MemexMenuOverlayProps } from "@/features/help/ui/memex-menu-overlay";
import type { FeaturebaseSupportChatAction } from "@/features/help/utils/open-featurebase-chat";
import type {
  forceKindleImportSync,
  startKindleImportLoginFlow,
} from "@/features/kindle-import/ui/start-login-flow";
import type { formatSyncTooltip } from "@/features/kindle-import/ui/sync-tooltip";
import type { isKindleImportAuthIntent } from "@/features/kindle-import-routing/utils/auth-intent";
import type { KindleDashboardImportModule } from "@/features/kindle-import/types";
import type { KindleClippingsToolModule } from "@/features/kindle-clippings/types";
import type {
  hslToRgb,
  parseRgb,
  rgbToHsl,
} from "@/features/core/utils/color-conversion";
import type { KindleResultsViewer } from "@/features/kindle-clippings/ui/kindle-clippings-tool-landing";
import type { KindleResultsSkeleton } from "@/features/kindle-clippings/ui/kindle-results-toolbar";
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
    MemexReferenceEmbedModeContext: typeof MemexReferenceEmbedModeContext;
    TagPicker: ComponentType<TagPickerProps>;
    browserDeviceInfo: {
      subscribe(listener: () => void): () => void;
      getSnapshot(): BrowserDeviceInfo;
      getServerSnapshot(): BrowserDeviceInfo;
    };
    resolveSelectorHighlightColorValue: typeof resolveSelectorHighlightColorValue;
  };
  userProfile: {
    ShareDisplayNameGateOverlay: ComponentType<ShareDisplayNameGateOverlayProps>;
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
    MEMEX_RESULT_CARD_DRAG_MIME_TYPE: typeof import("@/features/obsidian/utils/result-card-format").MEMEX_RESULT_CARD_DRAG_MIME_TYPE;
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
    startLandingDemoSignup(userId: string): void;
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
  promptTemplates: { PromptTemplates: ComponentType<PromptTemplatesProps> };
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
    AnnotationEditorReferenceSearchProvider: ComponentType<AnnotationEditorReferenceSearchProviderProps>;
    colorUtils: {
      hslToRgb: typeof hslToRgb;
      parseRgb: typeof parseRgb;
      rgbToHsl: typeof rgbToHsl;
    };
  };
};
export const useUICapabilities = (): ExtUICapabilities =>
  useUIContext().uiCapabilities;
/** A component from the capabilities: nothing while its code loads. */
const suspendedCapability = <Props extends object>(
  select: (capabilities: ExtUICapabilities) => ComponentType<Props>,
): FC<Props> =>
  function SuspendedCapability(props) {
    const Component = select(useUICapabilities());
    return (
      <Suspense fallback={null}>
        <Component {...props} />
      </Suspense>
    );
  };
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
/** A component of a lazy module: nothing while it loads, the message after a failed load. */
function lazyModuleComponent<Module, Props extends object>(
  lazyModule: LazyUIModule<Module>,
  errorContext: string,
  select: (module: Module) => ComponentType<Props>,
): FC<Props> {
  return function LazyModuleComponent(props) {
    const { module, loadError } = useLazyUIModule(lazyModule, errorContext);
    if (module == null) {
      return <LoadErrorAlert error={loadError} />;
    }
    const Component = select(module);
    return <Component {...props} />;
  };
}
const VOICE_INPUT_LOAD_ERROR = "Failed to load the voice input";
export const MemexEditor = lazyModuleComponent(
  lazyMemexEditor,
  "Failed to load the editor",
  (module) => module.MemexEditor,
);
export const AnnotationEditor = lazyModuleComponent(
  lazyAnnotationEditor,
  "Failed to load the note editor",
  (module) => module.AnnotationEditor,
);
export const MemexEditorWithRuntime = lazyModuleComponent(
  lazyMemexEditor,
  "Failed to load the editor",
  (module) => module.MemexEditorWithRuntime,
);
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
export const UniversalResultCard = lazyModuleComponent(
  lazySearchResultCards,
  "Failed to load the result card",
  (module) => module.UniversalResultCard,
);
export const MarkdownContent = lazyModuleComponent(
  lazyMarkdownContent,
  "Failed to load the markdown text",
  (module) => module.MarkdownContent,
);
export const EditorVoiceInput = lazyModuleComponent(
  lazyEditorVoiceInput,
  VOICE_INPUT_LOAD_ERROR,
  (module) => module.EditorVoiceInput,
);
export const EditorVoiceInputTrigger = lazyModuleComponent(
  lazyEditorVoiceInput,
  VOICE_INPUT_LOAD_ERROR,
  (module) => module.EditorVoiceInputTrigger,
);
export const EditorVoiceInputFooter = lazyModuleComponent(
  lazyEditorVoiceInput,
  VOICE_INPUT_LOAD_ERROR,
  (module) => module.EditorVoiceInputFooter,
);
export const AnnotationVoiceInput = lazyModuleComponent(
  lazyAnnotationVoiceInput,
  VOICE_INPUT_LOAD_ERROR,
  (module) => module.AnnotationVoiceInput,
);
export const MemexReferenceChip = lazyModuleComponent(
  lazyMemexEditor,
  "Failed to load the editor",
  (module) => module.MemexReferenceChip,
);
export const InPageSidebar = suspendedCapability(
  (capabilities) => capabilities.inPageUi.Sidebar,
);
export const HighlightingTooltip = suspendedCapability(
  (capabilities) => capabilities.inPageUi.HighlightingTooltip,
);
export const YouTubeInjection = suspendedCapability(
  (capabilities) => capabilities.inPageUi.YouTubeInjection,
);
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
export const ResultTemplateEditor = suspendedCapability(
  (capabilities) => capabilities.obsidian.ResultTemplateEditor,
);
