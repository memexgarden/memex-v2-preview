import { DEFAULT_PROMPT_TEMPLATE_FALLBACK_TEXT } from "@/features/prompt-templates/types";
import type { DashboardDisplayContext } from "./utils/action-bar-layout";
import type {
  DashboardNotesRequest,
  DashboardRouteRequest,
  DashboardSelectorNotesRequest,
} from "./utils/event-router";
import type { DashboardImportProgressModel } from "./utils/import-progress-model";
import type { ContentType } from "@app/common/features/page-interactions/types";
import type { ViewEntity } from "@app/common/features/views/types";
import type { DashboardActionMode } from "./utils/dashboard-overlay-meta";
import type { DashboardStackRoute } from "./utils/dashboard-route-url";
import {
  type ColumnType,
  type DashboardInitialActiveSidebarState,
  type PersistedDashboardSurfaceLayoutState,
} from "./utils/dashboard-persisted-layout";
import { type DashboardSidebarShellState } from "./ui/action-bar/dashboard-action-bar-types";
import type {
  MouseEventHandler,
  ReactNode,
} from "@/features/core/logic/react-types";
import type {
  ExtUIContextType,
  DashboardRoute,
  ExtUIEvent,
} from "@/features/core/live/ui/types";
import { type ExtUICapabilities } from "@/features/core/live/ui/ui-capabilities";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { WebMcpToolRegistrationServiceInterface } from "@/features/webmcp/services/types";
import type {
  AppUpdateServiceInterface,
  InPageMcpServiceDeps,
  InPageMcpServiceInterface,
} from "./services/types";

export interface Props extends Omit<ExtUIContextType, "globalState"> {
  previewViewportWidth?: number;
  previewViewportHeight?: number;
  forceMobile?: boolean;
  context?: DashboardDisplayContext;
  initialRouteBehavior?: "default" | "actionBarOnly";
  onSidebarRouteActivated?: () => void;
  onSidebarRouteClosed?: () => void;
  isSidebarRouteVisible?: boolean;
  isSidebarRouteActivityVisible?: boolean;
  /** True when the host shows its own action buttons, so the dashboard renders no action bar. */
  hideActionBar?: boolean;
  initialRoute?: DashboardRoute;
  initialEventBatch?: {
    id: number;
    events: ExtUIEvent[];
  };
  initialSelectedDashboardViewId?: string;
  defaultSearchContentScope?: "page";
  isDirectViewRoute?: boolean;
  sidebarShellState?: DashboardSidebarShellState;
  sidebarHeaderActions?: ReactNode;
  onOpenDashboard?: () => void | Promise<void>;
  portalRoot?: HTMLElement;
  requestedRoute?: {
    id: number;
    request: DashboardRouteRequest;
  };
  routePathPrefix?: string;
}

export type DashboardInnerProps = Props & {
  deviceInfo: ExtUIContextType["globalState"]["deviceInfo"];
  /** The signed-in user's fields the dashboard reads; each is subscribed alone. */
  userId: string | undefined;
  isLandingDemoRoute: boolean;
  isLandingDemoBannerVisible: boolean;
  isLandingDemoSignupPending: boolean;
  onLandingDemoSignup: () => void;
  shouldStartActionBarOnly: boolean;
  initialActiveSidebarState: DashboardInitialActiveSidebarState;
  initialSurfaceLayoutState: PersistedDashboardSurfaceLayoutState;
  initialSearchContainerWidth: number;
  initialCollapsedFilterSections: Record<FilterSectionKey, boolean> | null;
  initialDashboardSearchState: DashboardSearchStateCache;
  initialDashboardFilterSidebarState: DashboardFilterSidebarStateCache;
  initialDashboardSideColumnWidth: number;
  initialRouteThreadRequest?: Pick<
    DashboardRouteRequest,
    "agentSessionId" | "threadId" | "messageId"
  >;
};
export type SearchSelectionController = ReturnType<
  ExtUICapabilities["search"]["createSelectionController"]
>;

export type {
  EditorCommandPostAction,
  EditorCommandRequest,
  EditorConfirmEditOptions,
  EditorOperation,
} from "./utils/editor-command-types";

export interface DashboardRouteActions {
  hideActiveSidebar: () => void;
  openActiveSidebarOverlay: () => void;
  setActiveRoute: (route: DashboardRoute) => void;
  setShowAIChat: (show: boolean) => void;
  setShowNotes: (show: boolean) => void;
  setShowSettings: (
    show: boolean,
    options?: { preserveNotes?: boolean; preserveActiveRoute?: boolean },
  ) => void;
  showNotesForDashboardRequest: (request: DashboardNotesRequest) => void;
  viewNoteForSelector: (request: DashboardSelectorNotesRequest) => void;
}

export interface DashboardColumnActions {
  activateDashboardRoute: (route: DashboardStackRoute) => boolean;
  clearInactiveRouteStateForRouteSwitch: () => void;
  readColumns: () => {
    primaryColumn: ColumnType;
    secondaryColumn: ColumnType | null;
  };
  isDashboardColumnVisible: (column: ColumnType) => boolean;
  persistDashboardSurfaceLayout: (params: {
    primaryColumn: ColumnType;
    secondaryColumn: ColumnType | null;
    focusedColumn: ColumnType;
  }) => void;
  persistSingleDashboardRoute: (route: DashboardRoute) => void;
  setAskSearchMode: (mode: DashboardActionMode) => void;
  setIsSettingsOverlayRequested: (requested: boolean) => void;
  setPrimaryColumn: (column: ColumnType) => void;
  setShouldForceNotesRoutePresentation: (force: boolean) => void;
  showColumns: (primary: ColumnType, secondary: ColumnType | null) => void;
  syncDashboardUrl: (params: {
    route: DashboardRoute;
    primaryColumn: ColumnType;
    secondaryColumn: ColumnType | null;
    focusedColumn: ColumnType;
    syncUrl?: boolean;
  }) => void;
}

export interface DashboardNavigationActions {
  openAgentChatRoute: (
    request?: DashboardInnerProps["initialRouteThreadRequest"],
    options?: {
      syncUrl?: boolean;
      openInSideColumn?: boolean;
      skipProviderCheck?: boolean;
    },
  ) => void;
  openSearchRoute: (
    searchQuery?: string,
    options?: { syncUrl?: boolean; view?: ViewEntity },
  ) => void;
}

/** The Services and factories the runtime gives to the dashboard. */
export interface DashboardServices {
  appUpdate: AppUpdateServiceInterface;
  /** Each mounted dashboard serves its own tools. */
  createInPageMcp(deps: InPageMcpServiceDeps): InPageMcpServiceInterface;
  createWebMcpToolRegistration(deps: {
    document: Document;
    logger: LoggerServiceInterface;
  }): WebMcpToolRegistrationServiceInterface;
}

export type {
  DashboardOrientation,
  DashboardViewType,
} from "@/features/core/utils/dashboard-view-state";

export type DashboardSearchMode = "lexical" | "hybrid";
type DashboardSearchDepthMode = "fast" | "thorough";
export type DashboardSearchViewMode = "list" | "grid";
export type FilterSectionKey =
  | "relevance"
  | "sort"
  | "favorites"
  | "views"
  | "viewMode"
  | "searchTerms"
  | "timeRange"
  | "contentTypes"
  | "domains"
  | "namedEntities"
  | "tags";
export type FilterSidebarGroupKey = "library" | "filters";
export type SearchFilterRelativeTimeRange =
  | "all-time"
  | "today"
  | "last-48h"
  | "last-30d"
  | "last-week"
  | "last-month"
  | "last-year"
  | `last-${number}-${"days" | "weeks" | "months"}`;
export type TagFilterMatchMode = "all" | "any" | "notAll" | "notAny";
export type DashboardContentScope = "library" | "views" | "all";
export type DashboardFilterSidebarMode = "locked" | "overlay";

export type DashboardSearchFiltersCache = {
  startDate?: number;
  endDate?: number;
  relativeTimeRange: SearchFilterRelativeTimeRange;
  contentTypes: ContentType[];
  excludedContentTypes: ContentType[];
  selectedTagIds: string[];
  tagFilterMode: TagFilterMatchMode;
};

export type DashboardSearchStateCache = {
  query: string;
  searchMode: DashboardSearchMode;
  searchDepthMode: DashboardSearchDepthMode;
  viewMode: DashboardSearchViewMode;
  /** The grid column limit, so the first render lays out the grid with it; null for automatic. */
  gridMaxColumnCount: number | null;
  selectedViewId?: string;
  contentScope: DashboardContentScope;
  filters: DashboardSearchFiltersCache;
};

export type DashboardFilterSidebarStateCache = {
  isOpen: boolean;
  mode: DashboardFilterSidebarMode;
  collapsedGroups: Record<FilterSidebarGroupKey, boolean> | null;
  collapsedSections: Record<FilterSectionKey, boolean> | null;
};

export const ASK_INSTANT_EXECUTE_FALLBACK_PROMPT =
  DEFAULT_PROMPT_TEMPLATE_FALLBACK_TEXT;

export interface DashboardImportProgressButtonProps {
  progress: DashboardImportProgressModel | null | undefined;
  isImportActive?: boolean;
  label?: ReactNode;
  ariaLabel: string;
  /**
   * Accessible description while a finished import shows, for a button
   * whose press then only hides that import's summary.
   */
  finishedAriaDescription?: string;
  actionId?: string;
  tooltip?: string;
  tooltipPlacement?: "top" | "bottom" | "left" | "right";
  onClick?: MouseEventHandler<HTMLButtonElement>;
  showPrimaryChrome?: boolean;
  fullWidth?: boolean;
  /** The round glass button of the mobile top bar. */
  isGlass?: boolean;
}
