import { getDashboardSearchBarLayout } from "./dashboard-search-bar-layout";
import { getDashboardSearchBarState } from "./dashboard-search-bar-state";
import { DashboardSearchToolbar } from "./dashboard-search-toolbar";
import { DashboardTopBarSearchControl } from "./dashboard-top-bar-search-control";
import { ExternalAgentConnectionGate } from "./external-agent-connection-gate";
import { FilterSidebarSlot } from "./filter-sidebar-slot";
import { SearchComponentContent } from "./search-component-content";
import { SearchComponentExternalSurfaces } from "./search-component-external-surfaces";
import type {
  SearchComponentInnerProps,
  SearchComponentProps,
} from "./search-component-props";
import { SearchComposerBody } from "./search-composer-body";
import { getDashboardLayoutFlags } from "./search-dashboard-layout-flags";
import { getSearchFilterAndShareFlags } from "./search-filter-and-share-flags";
import { getSearchFilterSidebarModel } from "./search-filter-sidebar-props";
import {
  FailedSavesControl,
  SelectionCountControl,
  SortControl,
} from "./search-toolbar-controls";
import { getSearchToolbarDropdownOptions } from "./search-toolbar-dropdown-options";
import { getUnifiedSurfaceAndPromoFlags } from "./search-unified-surface-flags";
import { normalizeArray } from "./shared-search-refinements";
import { UnifiedSearchComposer } from "./unified-search-composer";
import { useDashboardComposerOverlayHeight } from "./use-dashboard-composer-overlay-height";
import { useFilterSidebarWarmMount } from "./use-filter-sidebar-warm-mount";
import { useGridColumnDropdown } from "./use-grid-column-dropdown";
import { useLoadMoreSentinelChecks } from "./use-load-more-sentinel-checks";
import { useSearchComponentInnerCore } from "./use-search-component-inner-core";
import { useSearchDragSelection } from "./use-search-drag-selection";
import { useSearchInputFocusEffects } from "./use-search-input-focus-effects";
import { useSearchResultsKeyboardNavigation } from "./use-search-results-keyboard-navigation";
import { useSearchResultsListModel } from "./use-search-results-list-model";
import { useSearchResultsScrollReset } from "./use-search-results-scroll-reset";
import { useSearchToolbarPopovers } from "./use-search-toolbar-popovers";
import { CONTEXT_SIDEBAR_WIDTH as SEARCH_FILTER_SIDEBAR_WIDTH } from "@/features/core/ui/components/context-sidebar/types";
import { ConfirmationDialog } from "@/features/core/ui/components/confirmation-dialog";
import { useOverlay } from "@/features/core/ui/components/overlay";
import { Alert, AlertDescription } from "@/features/core/ui/coss/alert";
import { Dialog, DialogPopup } from "@/features/core/ui/coss/dialog";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { getInactiveTwitterBotDashboardViewerState } from "@/features/twitter-bot/types";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import {
  createFeatureFlagAccessContext,
  isFeatureFlagEnabled,
} from "@app/common/features/core/utils/settings/feature-flag-access";
import {
  NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID,
  SHARING_VIEWS_FEATURE_FLAG_ID,
} from "@app/common/features/feature-flags/types";
import type { SharedSearchScopeDefinition } from "@app/common/features/sharing/types";
import type { ViewListItem } from "@app/common/features/views/types";
import { useEffect, type ReactNode } from "react";

export { buildSharedSearchDefinitionFromState } from "../../utils/search-shared-definition";
export { type SearchNotesViewState } from "./search-logic-types";
export { SEARCH_CENTER_COLUMN_MAX_WIDTH } from "./constants";
export const FILTER_WIDTH = SEARCH_FILTER_SIDEBAR_WIDTH;
const EMPTY_GLOBAL_VIEWS: ViewListItem[] = [];
const INACTIVE_TWITTER_BOT_DASHBOARD_VIEWER =
  getInactiveTwitterBotDashboardViewerState();
type LoadingRowSkeletonFrameProps = {
  children?: ReactNode;
  className?: string;
  $viewMode?: "list" | "grid";
  "data-testid"?: string;
  "data-view-mode"?: string;
};
export {
  dispatchMobileSharedImports,
  getMobileSharedItemsFromPayload,
  type MobileSharedPayloadItem,
} from "./mobile-share";
export type { DragSelectionRect } from "./search-drag-selection-logic";
export const hasSharedSearchRefinements = (params: {
  current: SharedSearchScopeDefinition;
  sharedBase: SharedSearchScopeDefinition;
}): boolean => {
  const currentTimeRange = params.current.timeRange ?? {};
  const sharedTimeRange = params.sharedBase.timeRange ?? {};
  return (
    params.current.query !== params.sharedBase.query ||
    params.current.sortBy !== params.sharedBase.sortBy ||
    currentTimeRange.start !== sharedTimeRange.start ||
    currentTimeRange.end !== sharedTimeRange.end ||
    JSON.stringify(normalizeArray(params.current.contentTypes)) !==
      JSON.stringify(normalizeArray(params.sharedBase.contentTypes)) ||
    JSON.stringify(normalizeArray(params.current.tag_ids)) !==
      JSON.stringify(normalizeArray(params.sharedBase.tag_ids))
  );
};
export const SearchComponent = (props: SearchComponentProps) => {
  const context = useUIContext();
  const globalLogic = context.globalLogic;
  const globalState = useLogicState(globalLogic);
  const settingsState = useLogicState(globalLogic.plugins.settings);
  const viewsState = useLogicState(globalLogic.plugins.views);
  const user = globalState.user;
  const deviceInfo = globalState.deviceInfo;
  const isMobile = globalState.isMobile;
  const twitterClaimDashboardNotice = globalState.twitterClaimDashboardNotice;
  const twitterBotDashboardViewer = globalState.twitterBotDashboardViewer;
  const hasAuthSession = globalState.hasAuthSession;
  const visitedSharedLinks = globalState.visitedSharedLinks;
  const searchResultDateFormat =
    settingsState.settings?.searchResultDateFormat?.config;
  const featureFlagConfig = settingsState.settings?.featureFlags?.config;
  const globalViews = viewsState.views;
  const viewsLoadState = viewsState.loadState;
  return (
    <>
      {
        <SearchComponentInner
          {...props}
          services={context.services}
          uiCapabilities={context.uiCapabilities}
          bgModules={context.bgModules}
          events={context.events}
          globalLogic={context.globalLogic}
          shadowRoot={context.shadowRoot}
          currentUserId={user?.id}
          deviceInfo={deviceInfo}
          isMobile={isMobile}
          searchResultDateFormat={searchResultDateFormat}
          twitterClaimDashboardNotice={twitterClaimDashboardNotice ?? null}
          twitterBotDashboardViewer={
            twitterBotDashboardViewer ?? INACTIVE_TWITTER_BOT_DASHBOARD_VIEWER
          }
          hasAuthSession={hasAuthSession}
          visitedSharedLinks={visitedSharedLinks}
          globalViews={globalViews ?? EMPTY_GLOBAL_VIEWS}
          globalViewsLoadState={viewsLoadState}
          canShareViews={isFeatureFlagEnabled({
            flagId: SHARING_VIEWS_FEATURE_FLAG_ID,
            config: featureFlagConfig,
            context: createFeatureFlagAccessContext({
              user,
              runtimeConfig: context.services.runtimeConfig,
            }),
          })}
          canUseNamedEntityIndexing={isFeatureFlagEnabled({
            flagId: NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID,
            config: featureFlagConfig,
            context: createFeatureFlagAccessContext({
              user,
              runtimeConfig: context.services.runtimeConfig,
            }),
          })}
        />
      }
    </>
  );
};

const SearchComponentInner = (props: SearchComponentInnerProps) => {
  const core = useSearchComponentInnerCore({ props });
  const { logic, containerRef, innerViewLogic, scrollContainerRef } = core;
  const setContainerElement = logic.getContainerElementRef(
    containerRef,
    props.isSurfaceActive,
  );
  const setSearchResultsScrollContainerElement =
    innerViewLogic.getScrollContainerRef(scrollContainerRef);
  const scroll = useSearchResultsScrollReset({ props, ...core });
  const layout = getDashboardLayoutFlags({ props, ...core });
  const filterFlags = getSearchFilterAndShareFlags({
    props,
    ...layout,
    ...core,
  });
  const surfaceFlags = getUnifiedSurfaceAndPromoFlags({
    props,
    ...layout,
    ...core,
    ...filterFlags,
  });
  useDashboardComposerOverlayHeight({ props, ...surfaceFlags, ...core });
  const { benchmark } = core;
  // Effect: performance marks and an animation frame that time the first frame of the mounted search view.
  useEffect(() => {
    benchmark?.mark("search-component:mounted");
    const frameId = window.requestAnimationFrame(() => {
      benchmark?.mark("search-component:first-frame");
    });
    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, [benchmark]);
  const warmMount = useFilterSidebarWarmMount({
    ...core,
    ...surfaceFlags,
    ...layout,
  });
  useSearchInputFocusEffects({ props, ...surfaceFlags, ...layout, ...core });
  const drag = useSearchDragSelection({ ...core, ...surfaceFlags });
  useSearchResultsKeyboardNavigation({ ...surfaceFlags, ...core });
  useLoadMoreSentinelChecks({ ...surfaceFlags, ...core });
  const { dragSelectionLogic } = drag;
  // Effect: window listeners of a pending drag selection start, removed on unmount.
  useEffect(
    () => () => {
      dragSelectionLogic.clearPendingDragSelectionStart();
    },
    [dragSelectionLogic],
  );
  const listModel = useSearchResultsListModel({
    props,
    ...core,
    ...layout,
    ...surfaceFlags,
  });
  const searchComposerBody = (
    <SearchComposerBody props={props} {...layout} {...core} {...surfaceFlags} />
  );
  const sidebarModel = getSearchFilterSidebarModel({
    props,
    ...layout,
    ...core,
    ...listModel,
    ...filterFlags,
  });
  const { shouldHideSearchChrome } = core;
  const {
    shouldRenderFilterSidebarAsMobileBottomSheet,
    searchFilterSidebarProps,
    usesControlledFilterSidebar,
  } = sidebarModel;
  const { shouldWarmMountFilterSidebar } = warmMount;
  const shouldRenderSearchFilterbar =
    !shouldHideSearchChrome && !shouldRenderFilterSidebarAsMobileBottomSheet;
  const searchFilterbar = shouldRenderSearchFilterbar ? (
    <FilterSidebarSlot
      sidebar={searchFilterSidebarProps}
      layout={usesControlledFilterSidebar ? "controlled" : "standalone"}
      shouldMountClosed={shouldWarmMountFilterSidebar}
    />
  ) : null;
  const barLayout = getDashboardSearchBarLayout({
    props,
    ...core,
    ...listModel,
    ...layout,
    searchComposerBody,
  });
  const dropdownOptions = getSearchToolbarDropdownOptions({
    ...barLayout,
    ...core,
    ...listModel,
    ...surfaceFlags,
  });
  const gridDropdown = useGridColumnDropdown({
    ...core,
    ...barLayout,
    ...surfaceFlags,
  });
  const barState = getDashboardSearchBarState({
    props,
    ...core,
    ...barLayout,
    ...layout,
  });
  const dashboardTopBarSearchControl = (
    <DashboardTopBarSearchControl
      props={props}
      {...barState}
      {...layout}
      {...barLayout}
      {...core}
      {...filterFlags}
    />
  );
  const popovers = useSearchToolbarPopovers({
    props,
    ...core,
    ...barState,
    ...layout,
    ...surfaceFlags,
    ...gridDropdown,
  });
  const selectionCountControl = (
    <SelectionCountControl {...core} {...layout} {...popovers} />
  );
  const failedSavesControl = <FailedSavesControl {...core} {...popovers} />;
  const sortControl = (
    <SortControl {...core} {...dropdownOptions} {...popovers} {...barState} />
  );
  const { isDashboard } = layout;
  const { showUnifiedFooter } = surfaceFlags;
  const dashboardSearchToolbar =
    (isDashboard || props.displayContext === "sidebar") && showUnifiedFooter ? (
      <DashboardSearchToolbar
        props={props}
        {...layout}
        {...barState}
        {...gridDropdown}
        {...core}
        {...popovers}
        {...filterFlags}
        {...barLayout}
        {...dropdownOptions}
        dashboardTopBarSearchControl={dashboardTopBarSearchControl}
        failedSavesControl={failedSavesControl}
        selectionCountControl={selectionCountControl}
        sortControl={sortControl}
      />
    ) : null;
  const {
    usesParentOwnedUnifiedSearchSurface,
    shouldRenderUnifiedComposerExternally,
  } = surfaceFlags;
  const unifiedSearchComposer =
    showUnifiedFooter &&
    (!usesParentOwnedUnifiedSearchSurface ||
      shouldRenderUnifiedComposerExternally) ? (
      <UnifiedSearchComposer
        props={props}
        {...layout}
        {...core}
        {...surfaceFlags}
        {...barLayout}
      />
    ) : null;
  const content = (
    <SearchComponentContent
      props={props}
      {...surfaceFlags}
      {...core}
      {...layout}
      {...sidebarModel}
      {...drag}
      {...listModel}
      {...scroll}
      {...barLayout}
      searchFilterbar={searchFilterbar}
      setContainerElement={setContainerElement}
      setSearchResultsScrollContainerElement={
        setSearchResultsScrollContainerElement
      }
    />
  );
  const { isOverlaySelect, isMobilePhoneDashboard } = layout;
  const { isUnifiedComposerActive } = surfaceFlags;
  const { state, aiSearchSetupState, aiSearchSetupWarning } = core;
  const { selfHosting, sharing } = props.uiCapabilities;
  const {
    currentSharedDefinition,
    canShareCurrentSearch,
    hasEquivalentPublicSharedLink,
  } = filterFlags;
  const searchOverlay25 = useOverlay({
    kind: "dialog",
    deferClose: true,
    isOpen: !!isOverlaySelect,
    onClose: props.onEscape,
    portalContainer: props.shadowRoot ?? undefined,
    documentSurface: props.shadowRoot ? "injected" : "owned",
  });
  if (isOverlaySelect) {
    return (
      <>
        <Dialog {...searchOverlay25.rootProps} {...searchOverlay25.modalProps}>
          <DialogPopup
            {...searchOverlay25.popupProps}
            {...searchOverlay25.focusProps}
            portalProps={searchOverlay25.portalProps}
            aria-label={"Select content"}
            showCloseButton={false}
          >
            {state.selectSummaryError && (
              <Alert variant="error">
                <AlertDescription>
                  Couldn’t load the summary. Select the result again to retry.
                </AlertDescription>
              </Alert>
            )}
            <div
              role="presentation"
              onClick={(e) => e.stopPropagation()}
              className={cn(
                "max-w-full",
                "w-full",
                "h-160",
                "max-h-full",
                "flex",
                "min-w-lg",
                "flex-col",
                "overflow-hidden",
                "fade-in-0 slide-in-from-bottom-5 zoom-in-98",
                "max-md:w-screen",
                "max-md:max-w-screen",
                "max-md:h-dvh",
                "max-md:min-h-dvh",
                undefined,
              )}
            >
              {content}
            </div>
          </DialogPopup>
        </Dialog>
        <ConfirmationDialog logic={logic.plugins.confirmation} />
      </>
    );
  }
  return (
    <>
      <SearchComponentExternalSurfaces
        props={props}
        {...surfaceFlags}
        {...core}
        {...popovers}
        {...sidebarModel}
        {...layout}
        unifiedSearchComposer={unifiedSearchComposer}
        failedSavesControl={failedSavesControl}
        sortControl={sortControl}
        selectionCountControl={selectionCountControl}
        searchFilterbar={searchFilterbar}
      />
      {props.renderUnifiedSurface
        ? props.renderUnifiedSurface({
            topBar:
              isUnifiedComposerActive && state.notesContentViewId == null
                ? dashboardSearchToolbar
                : null,
            content,
          })
        : content}
      {state.isExternalAgentConnectionGateOpen ? (
        <ExternalAgentConnectionGate
          isMobilePhone={
            isMobilePhoneDashboard || props.isDashboardToolbarAtBottom === true
          }
          shadowRoot={props.shadowRoot}
          initialAgentPlugin={
            state.externalAgentConnectionGateProvider ?? undefined
          }
          initialAgentConnectionEstablished={
            state.isExternalAgentConnectionGateSubscriptionConnected
          }
          onConnected={logic.resumeExternalAgentRequest}
          onClose={logic.closeExternalAgentConnectionGate}
        />
      ) : null}
      {state.isShareModalOpen && (
        <sharing.SearchShareModal
          isOpen={state.isShareModalOpen}
          onClose={logic.closeShareModal}
          onCreateLink={logic.createSharedSearchLink}
          onCopyLink={logic.copySharedSearchLink}
          existingLinks={state.sharedLinks}
          existingLinksLoadState={
            state.sharedLinksLoadState === "pristine"
              ? "success"
              : state.sharedLinksLoadState
          }
          existingLinksError={state.sharedLinksLoadError}
          deletingSharedResourceId={state.deletingSharedResourceId}
          buildExistingLinkUrl={logic.buildPublicSharedSearchUrlForLink}
          onCopyExistingLink={logic.copyExistingSharedSearchLink}
          onDeleteExistingLink={logic.deleteExistingSharedSearchLink}
          onUpdateExistingLink={logic.updateExistingSharedSearchLink}
          title={state.shareTitle}
          description={state.shareDescription}
          onTitleChange={logic.setShareTitle}
          onDescriptionChange={logic.setShareDescription}
          definition={currentSharedDefinition}
          canCreateLink={canShareCurrentSearch}
          hasEquivalentPublicLink={hasEquivalentPublicSharedLink}
          shareUrl={state.shareUrl}
          creationState={
            state.shareCreationState === "pristine"
              ? "idle"
              : state.shareCreationState
          }
          errorMessage={state.shareCreationError}
        />
      )}
      {aiSearchSetupState.isNeeded && (
        <selfHosting.AiSearchSetup
          services={props.services}
          bgModules={props.bgModules}
          warning={aiSearchSetupWarning}
          openRequest={aiSearchSetupState.openRequest}
          onReady={logic.refreshContentFromPullGesture}
        />
      )}
      <ConfirmationDialog logic={logic.plugins.confirmation} />
    </>
  );
};
