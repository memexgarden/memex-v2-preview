import { useDomHost } from "@/features/core/logic/dom-host";
import { useOverlay } from "@/features/core/ui/components/overlay";
import { Spinner } from "@/features/core/ui/coss/spinner";
import { Button } from "@/features/core/ui/coss/button";
import Icon from "@/features/icons/icon";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { isNativeAppShell } from "@/features/ui-environment/device-info";
import { useLogic } from "@/features/core/logic/use-logic";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { KINDLE_IMPORT_FEATURE_FLAG_ID } from "@app/common/features/feature-flags";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import { useFeatureFlag } from "@/features/feature-flags/ui";
import { useUIContext } from "@/ui-scripts/context-provider";
import { useUICapabilities } from "@/ui-scripts/ui-capabilities";
import { isDashboardImportProgressFinished } from "../../import-progress-model";
import {
  DashboardActionBarLogic,
  type DashboardActionBarProps as DashboardActionBarLogicInputs,
} from "../../action-bar/logic";
import {
  selectCurrentPageHasNotes,
  selectIsCurrentPageSaved,
  useDashboardActionBarLogicInputs,
  useDashboardImportProgress,
} from "../../action-bar/global-subscriptions";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import {
  DashboardAddContentOverlay,
  DashboardImportProgressPopout,
  DashboardKindleInstallOverlay,
  DashboardAgentPluginSetupOverlay,
  DashboardKindleImportStartingOverlay,
  AutoTaggingManagerOverlay,
  TagPicker,
} from "../../action-bar/lazy-overlays";
import { PuzzleIcon, XIcon } from "@/features/icons";
import { DashboardActionBarAccountActions } from "./dashboard-action-bar-account-actions";
import { DashboardActionBarIntegrationsPopover } from "./dashboard-action-bar-integrations-popover";
import { DashboardActionBarPrimaryActions } from "./dashboard-action-bar-primary-actions";
import { DashboardActionBarSidebarViewActions } from "./dashboard-action-bar-sidebar-view-actions";
import { DashboardActionBarThemeSelector } from "./dashboard-action-bar-theme-selector";
import type { DashboardActionBarProps } from "./dashboard-action-bar-types";

export {
  DashboardAddContentOverlay,
  DashboardAddContentMenuPopout,
  DashboardImportProgressPopout,
} from "../../action-bar/lazy-overlays";

export const DashboardActionBar = ({
  activeMode,
  activeModes,
  activeRoute,
  legalPageQuery,
  onOpenSettings,
  onOpenFileDropOverlay,
  onCreateView,
  onLogout,
  onCloseActiveSidebarRoute,
  onCloseMode,
  onSelectMode,
  canOpenSideColumn = true,
  isMobile = false,
  shouldUseMobileSafeArea = false,
  hasInstalledExtension,
  context: displayContext = "dashboard",
  showAskAction = true,
  showAddContentAction = true,
  searchFilterSidebar,
  sidebarShellState,
}: DashboardActionBarProps) => {
  const context = useUIContext();
  const { globalLogic } = context;
  const baseLogicInputs = useDashboardActionBarLogicInputs(context);
  const globalState = useLogicState(globalLogic);
  const settingsState = useLogicState(globalLogic.plugins.settings);
  const userEntitlements = globalState.user?.entitlements ?? null;
  const colorThemePreference = globalState.colorThemePreference;
  const currentColorTheme = globalState.colorTheme;
  const userId = globalState.user?.id;
  const userName = globalState.user?.name;
  const userEmail = globalState.user?.email;
  const featurebaseJwtToken = globalState.user?.featurebaseJwtToken;
  const pageHasNotes = selectCurrentPageHasNotes(globalState);
  const isPageSaved = selectIsCurrentPageSaved(globalState);
  const shortcutSettings =
    settingsState.settings?.shortcuts ?? SETTINGS_CONFIG.shortcuts;
  const dashboardImportProgress = useDashboardImportProgress(globalLogic);
  const { kindleImport } = useUICapabilities();
  const canUseKindleImport = useFeatureFlag(KINDLE_IMPORT_FEATURE_FLAG_ID);
  const isAuthenticated = userId != null;
  const shouldShowPrimaryActionButton =
    isAuthenticated && (sidebarShellState != null || showAddContentAction);
  const ownedLogicInputs1: DashboardActionBarLogicInputs = {
    ...baseLogicInputs,
    canUseKindleImport,
    hasInstalledExtension,
    activeRoute,
    isMobileSidebarContext: displayContext === "sidebar" && isMobile,
    canOpenSideColumn,
    canUseAddContentShortcuts:
      shouldShowPrimaryActionButton && sidebarShellState == null,
    dashboardImportProgress,
    onOpenFileDropOverlay,
    onCreateView,
    onCloseActiveSidebarRoute,
    onCloseMode,
    onSelectMode,
  };
  const { logic, state } = useLogic({
    LogicClass: DashboardActionBarLogic,
    deps: {
      services: context.services,
      globalLogic: context.globalLogic,
      bgModules: context.bgModules,
      storage: context.storage,
      connectsShortcuts: true,
    },
    inputs: ownedLogicInputs1,
  });
  const addContentMenuTargetElement = useDomHost(
    logic.addContentMenuAnchor,
    state.isAddContentMenuOpen,
  );
  const { attach: setAddContentMenuTargetElement } = logic.addContentMenuAnchor;
  const themeSelectorTargetElement = useDomHost(
    logic.themeSelectorAnchor,
    state.hasThemeSelectorMounted,
  );
  const { attach: setThemeSelectorTargetElement } = logic.themeSelectorAnchor;
  const downloadTargetElement = useDomHost(
    logic.downloadAnchor,
    state.hasDownloadMenuMounted,
  );
  const { attach: setDownloadTargetElement } = logic.downloadAnchor;
  const profileTargetElement = useDomHost(
    logic.profileAnchor,
    state.hasProfileMenuMounted,
  );
  const { attach: setProfileTargetElement } = logic.profileAnchor;
  const currentThemePreference = colorThemePreference ?? "system";
  const isMobileSidebarContext = displayContext === "sidebar" && isMobile;
  const sidebarActionSize =
    displayContext === "sidebar" ? "icon-xl" : "icon-sm";
  const sidebarActionFootprint =
    displayContext === "sidebar" ? "size-11 sm:size-10" : undefined;
  const sidebarActionGlyph =
    displayContext === "sidebar" ? "size-4.5 sm:size-4" : undefined;
  const mcpConnectedProviders = settingsState.settings?.mcpConnected;
  const settingsIsActive =
    displayContext === "sidebar" && activeRoute === "settings";
  const tooltipPlacement = displayContext === "sidebar" ? "left" : "right";
  const popoutPlacement =
    displayContext === "sidebar" ? "left-end" : "right-end";
  const sidebarToggleClosesSidebar =
    displayContext === "sidebar" &&
    sidebarShellState != null &&
    sidebarShellState.canCloseSidebar !== false;
  const shouldShowKindleImportAlert =
    canUseKindleImport &&
    state.kindleImportNeedsAttention &&
    !state.kindleImportAlertDismissed;
  const sidebarToggleClosesRoute =
    isMobileSidebarContext &&
    activeRoute != null &&
    onCloseActiveSidebarRoute != null;
  const shouldShowIntegrationsLoading =
    canUseKindleImport &&
    displayContext === "sidebar" &&
    state.isKindleImportSyncing;
  const isDashboardImportFinished = isDashboardImportProgressFinished(
    dashboardImportProgress,
  );
  const hideDashboardImportProgress = () => logic.hideDashboardImportProgress();
  const popoverBinding3 = useOverlay({
    kind: "popover",
    isOpen: state.isThemeSelectorOpen,
    targetRef: themeSelectorTargetElement,
    placement: popoutPlacement,
    offset: 12,
    onClose: logic.closeThemeSelector,
  });
  const popoverBinding2 = useOverlay({
    kind: "popover",
    isOpen: state.isDownloadMenuOpen,
    targetRef: downloadTargetElement,
    placement: popoutPlacement,
    offset: 12,
    onClose: logic.closeDownloadMenu,
  });
  return (
    <>
      <nav
        aria-label="Dashboard actions"
        className={cn(
          "relative z-1200 flex-none h-full box-border flex flex-col justify-between items-center border-sidebar-border text-sidebar-foreground",
          displayContext === "sidebar"
            ? "border-l bg-sidebar"
            : "border-r bg-background",
          isMobileSidebarContext
            ? "basis-11.25 w-11.25 min-w-11.25 px-0 *:w-full"
            : "basis-14 w-14 min-w-14 px-2",
          !shouldUseMobileSafeArea && "pt-3",
        )}
        style={{
          paddingBottom: isNativeAppShell()
            ? "calc(var(--memex-native-safe-area-inset-bottom, 0px) + 12px)"
            : "calc(env(safe-area-inset-bottom, 0px) + 12px)",
          ...(shouldUseMobileSafeArea
            ? {
                paddingTop: "calc(env(safe-area-inset-top, 0px) + 12px)",
              }
            : undefined),
        }}
      >
        <div className="flex w-full min-h-0 flex-1 flex-col items-center gap-2">
          <div
            className={cn(
              "flex items-center justify-start gap-1 min-h-8",
              displayContext === "sidebar" ? "flex-row-reverse" : "flex-row",
            )}
          >
            <div
              aria-hidden="true"
              className={cn(
                "flex flex-none items-center justify-center",
                sidebarActionFootprint ?? "size-8",
              )}
            >
              <Icon icon="memexLogoSolid" size="24px" />
            </div>
          </div>
          {sidebarToggleClosesSidebar ? (
            <div
              data-dashboard-sidebar-toggle="true"
              className={cn(
                "flex flex-none items-center justify-center",
                sidebarActionFootprint ?? "w-10 min-h-8",
              )}
            >
              <LazyTooltip
                render={
                  <Button
                    onClick={() =>
                      context.events.emitDetached({
                        type: "dashboardSidebarCloseRequested",
                      })
                    }
                    variant={"ghost"}
                    size={sidebarActionSize}
                    aria-label="Close sidebar"
                  >
                    <XIcon className={cn("shrink-0", sidebarActionGlyph)} />
                  </Button>
                }
                side={tooltipPlacement}
                align="center"
                sideOffset={4}
                content={"Close sidebar"}
              />
            </div>
          ) : null}
          {sidebarShellState?.headerActions}
          <DashboardActionBarPrimaryActions
            logic={logic}
            state={state}
            displayContext={displayContext}
            isMobileSidebarContext={isMobileSidebarContext}
            activeMode={activeMode}
            activeModes={activeModes}
            activeRoute={activeRoute}
            canOpenSideColumn={canOpenSideColumn}
            showAskAction={showAskAction}
            searchFilterSidebar={searchFilterSidebar}
            sidebarShellState={sidebarShellState}
            shouldShowPrimaryActionButton={shouldShowPrimaryActionButton}
            sidebarActionSize={sidebarActionSize}
            sidebarActionFootprint={sidebarActionFootprint}
            sidebarActionGlyph={sidebarActionGlyph}
            tooltipPlacement={tooltipPlacement}
            shortcutSettings={shortcutSettings}
            isPageSaved={isPageSaved}
            pageHasNotes={pageHasNotes}
            dashboardImportProgress={dashboardImportProgress}
            addContentMenuTargetElement={addContentMenuTargetElement}
            setAddContentMenuTargetElement={setAddContentMenuTargetElement}
          />
        </div>
        <div
          className={cn(
            "flex shrink-0 flex-col items-center",
            displayContext === "sidebar" ? "gap-1" : "gap-1.5",
          )}
        >
          {sidebarToggleClosesRoute ? (
            <div
              data-dashboard-sidebar-toggle="true"
              className={cn(
                "flex items-center justify-center",
                sidebarActionFootprint ?? "w-10 min-h-8",
              )}
            >
              <LazyTooltip
                render={
                  <Button
                    onClick={onCloseActiveSidebarRoute}
                    variant={"ghost"}
                    size={sidebarActionSize}
                    aria-label="Close route"
                  >
                    <XIcon className={cn("shrink-0", sidebarActionGlyph)} />
                  </Button>
                }
                side={tooltipPlacement}
                align="center"
                sideOffset={4}
                content={"Close route"}
              />
            </div>
          ) : null}
          {!isMobileSidebarContext ? (
            <div
              data-kindle-import-attention={
                shouldShowKindleImportAlert ? "true" : undefined
              }
              className={cn(
                "relative flex items-center justify-center",
                sidebarActionFootprint ?? "w-10 min-h-10",
              )}
            >
              <LazyTooltip
                render={
                  <Button
                    onClick={logic.toggleDownloadMenu}
                    variant={"ghost"}
                    size="icon-xl"
                    aria-label="Integrations"
                    aria-expanded={state.isDownloadMenuOpen}
                    aria-pressed={state.isDownloadMenuOpen}
                    ref={setDownloadTargetElement}
                  >
                    {shouldShowIntegrationsLoading ? (
                      <Spinner role="status" aria-label="Loading" />
                    ) : undefined}
                    {!shouldShowIntegrationsLoading ? (
                      <PuzzleIcon className="shrink-0 size-4.5 sm:size-4" />
                    ) : null}
                  </Button>
                }
                side={tooltipPlacement}
                align="center"
                sideOffset={4}
                content={
                  shouldShowIntegrationsLoading
                    ? "Kindle books & highlights syncing..."
                    : "Integrations"
                }
              />
              {shouldShowKindleImportAlert && (
                <span
                  aria-hidden="true"
                  className={
                    "absolute top-1 right-1 size-2 bg-destructive pointer-events-none"
                  }
                />
              )}
            </div>
          ) : null}
          {displayContext === "sidebar" &&
          sidebarShellState &&
          !isMobileSidebarContext ? (
            <DashboardActionBarSidebarViewActions
              sidebarShellState={sidebarShellState}
              sidebarActionSize={sidebarActionSize}
              sidebarActionGlyph={sidebarActionGlyph}
              tooltipPlacement={tooltipPlacement}
            />
          ) : null}
          {!isMobileSidebarContext &&
            (state.isDownloadMenuOpen || state.hasDownloadMenuMounted) &&
            downloadTargetElement && (
              <DashboardActionBarIntegrationsPopover
                popoverBinding={popoverBinding2}
                downloadTargetElement={downloadTargetElement}
                logic={logic}
                state={state}
                kindleImport={kindleImport}
                canUseKindleImport={canUseKindleImport}
                shouldShowKindleImportAlert={shouldShowKindleImportAlert}
                tooltipPlacement={tooltipPlacement}
                mcpConnectedProviders={mcpConnectedProviders}
              />
            )}
          {!isMobileSidebarContext ? (
            <DashboardActionBarThemeSelector
              logic={logic}
              state={state}
              currentColorTheme={currentColorTheme}
              currentThemePreference={currentThemePreference}
              tooltipPlacement={tooltipPlacement}
              themeSelectorTargetElement={themeSelectorTargetElement}
              setThemeSelectorTargetElement={setThemeSelectorTargetElement}
              popoverBinding={popoverBinding3}
            />
          ) : null}
          <DashboardActionBarAccountActions
            logic={logic}
            state={state}
            displayContext={displayContext}
            isMobileSidebarContext={isMobileSidebarContext}
            tooltipPlacement={tooltipPlacement}
            popoutPlacement={popoutPlacement}
            userId={userId}
            userName={userName}
            userEmail={userEmail}
            featurebaseJwtToken={featurebaseJwtToken}
            userEntitlements={userEntitlements}
            hasAuthSession={globalState.hasAuthSession}
            currentColorTheme={currentColorTheme}
            currentThemePreference={currentThemePreference}
            settingsIsActive={settingsIsActive}
            legalPageQuery={legalPageQuery}
            onOpenSettings={onOpenSettings}
            onLogout={onLogout}
            profileTargetElement={profileTargetElement}
            setProfileTargetElement={setProfileTargetElement}
          />
        </div>
        {state.isAddContentOpen && (
          <DashboardAddContentOverlay
            isMobile={isMobile}
            logic={logic}
            state={state}
          />
        )}
        {state.isKindleInstallOverlayOpen && (
          <DashboardKindleInstallOverlay logic={logic} state={state} />
        )}
        {state.activeAgentPluginSetup != null && (
          <DashboardAgentPluginSetupOverlay
            isMobile={isMobile}
            logic={logic}
            state={state}
          />
        )}
        {state.isKindleImportStartingOverlayOpen && (
          <DashboardKindleImportStartingOverlay logic={logic} state={state} />
        )}
        {state.isAutoTaggingManagerOpen && (
          <AutoTaggingManagerOverlay
            isOpen={state.isAutoTaggingManagerOpen}
            initialCreateRule
            renderAsBottomSheet={isMobile}
            portalContainer={document.body}
            renderTagPicker={TagPicker}
            onClose={logic.closeAutoTaggingManager}
          />
        )}
      </nav>
      {/* The progress popout opens on hover over the Add button and
                would cover the open Add menu's items. */}
      {dashboardImportProgress && !state.isAddContentMenuOpen ? (
        <DashboardImportProgressPopout
          progress={dashboardImportProgress}
          onToggleFailures={
            context.globalLogic.toggleSaveContentBulkImportFailures
          }
          onHide={hideDashboardImportProgress}
        />
      ) : null}
    </>
  );
};
