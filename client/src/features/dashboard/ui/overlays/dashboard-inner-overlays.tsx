import type { ReactNode } from "react";
import DashboardMobileSheet from "../dashboard-mobile-sheet";
import { DashboardAccountMenuSheetBody } from "../dashboard-account-menu-sheet-body";
import { DashboardSettingsOverlay } from "./dashboard-settings-overlay";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { useUIContext } from "@/ui-scripts/context-provider";
import { SaveAnywherePrompt } from "../../save-anywhere-prompt";
import { lazySurface } from "@/features/global-ui-state/ui/full-screen-overlay/lazy-surface";
import { lazyContentEntityOverlays } from "@/ui-scripts/lazy-ui-modules";
import type { DashboardInnerProps } from "../../types";
import { getDashboardColumnActionMode } from "../../utils/dashboard-initial-layout";
import { DashboardFullScreenOverlayHost } from "./dashboard-full-screen-overlay-host";
import type { DashboardInnerRouteState } from "../state/use-dashboard-inner-route-state";
import type { DashboardInnerOverlayState } from "../state/use-dashboard-inner-overlay-state";

const DashboardUnsavedSettingsDialog = lazySurface(
  async () =>
    (await import("./dashboard-unsaved-settings-dialog"))
      .DashboardUnsavedSettingsDialog,
);
const DashboardDroppedKindleImportDialog = lazySurface(
  async () =>
    (await import("./dashboard-dropped-kindle-import-dialog"))
      .DashboardDroppedKindleImportDialog,
);
const DashboardReferenceSearchDialog = lazySurface(
  async () =>
    (await import("./dashboard-reference-search-overlay"))
      .DashboardReferenceSearchDialog,
);
const DashboardReferenceSearchMobileSheet = lazySurface(
  async () =>
    (await import("./dashboard-reference-search-sheet"))
      .DashboardReferenceSearchMobileSheet,
);
const DashboardRouteOverlays = lazySurface(async () => {
  // The route overlays show a notes overlay or frame at once, so both load together.
  const [module] = await Promise.all([
    import("./dashboard-route-overlays"),
    lazyContentEntityOverlays.load(),
  ]);
  return module.DashboardRouteOverlays;
});
const DashboardViewsEditorHost = lazySurface(
  async () =>
    (await import("../routes/dashboard-views-editor-host"))
      .DashboardViewsEditorHost,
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
const DashboardSaveNotificationHost = () => {
  const uiContext = useUIContext();
  const globalState = useLogicState(uiContext.globalLogic);
  const saveNotification = globalState.saveNotification;
  if (!saveNotification) return null;
  return (
    <SaveNotification
      notification={saveNotification}
      onClose={() => uiContext.globalLogic.hideSaveNotification()}
      onAddCredits={() => uiContext.globalLogic.openAddCreditsFromReminder()}
    />
  );
};

export const DashboardInnerOverlays = ({
  props,
  routeModel,
  overlayModel,
  renderNotesRouteSurface,
}: {
  props: DashboardInnerProps;
  routeModel: DashboardInnerRouteState;
  overlayModel: DashboardInnerOverlayState;
  renderNotesRouteSurface: () => ReactNode;
}) => {
  const {
    uiContext,
    dashboardContext,
    viewportSize,
    dashboardOrientation,
    dashboardViewType,
    isMobilePhone,
    shouldUseSingleRouteLayout,
    hasMobileTopBar,
    shouldUseReferenceSearchMobileSheet,
    logic,
    state,
    askSearchMode,
    primaryColumn,
    secondaryColumn,
    isViewsEditorHostMounted,
    viewsRouteOpenRequest,
    settingsSearchQuery,
    settingsInitialRoute,
    transcriptContent,
    shouldUseDashboardSettingsOverlaySheet,
    selectedNotesContentId,
    shouldRenderNotesAsSheet,
    activeOverlayType,
    legalPageQuery,
    selectedOverlayContentTitle,
    hasInstalledExtension,
    shouldShowOnboardingResumeOverlay,
  } = routeModel;
  const {
    overlaysLogic,
    setSettingsHandle,
    isMobileAccountMenuOpen,
    isMobileAccountMenuFullHeight,
    referenceSearchRequest,
    showUnsavedSettingsPrompt,
    isSavingSettingsBeforeClose,
    dashboardContainerElement,
    selectUnifiedMode,
    clearViewsRouteOpenRequest,
    openSettingsFromMobileAccountMenu,
    closeReferenceSearch,
    discardUnsavedSettingsAndClose,
    saveUnsavedSettingsAndClose,
    closeActiveOverlay,
    shouldCloseActiveOverlay,
    fileDropLogic,
    droppedKindleImport,
  } = overlayModel;
  return (
    <>
      {shouldRenderNotesAsSheet && (
        <DashboardMobileSheet
          isOpen
          ariaLabel="Notes"
          portalContainer={dashboardContainerElement}
          panelHeight="95vh"
          scrollable={false}
          onClose={() =>
            selectUnifiedMode(getDashboardColumnActionMode(primaryColumn), {
              openInSideColumn: false,
              preserveSearchSource: true,
            })
          }
          shouldClose={() => !logic.isNotesEditorDirty()}
        >
          {/* The top inset clears the sheet's drag bar. */}
          <div className="absolute inset-x-0 top-6 bottom-0">
            {renderNotesRouteSurface()}
          </div>
        </DashboardMobileSheet>
      )}
      {shouldUseSingleRouteLayout && isMobileAccountMenuOpen && (
        <DashboardMobileSheet
          isOpen
          ariaLabel="Account menu"
          portalContainer={dashboardContainerElement}
          panelHeight={isMobileAccountMenuFullHeight ? "95vh" : undefined}
          scrollable={false}
          onClose={() => overlaysLogic.setIsMobileAccountMenuOpen(false)}
        >
          <DashboardAccountMenuSheetBody
            legalPageQuery={legalPageQuery}
            onClose={() => overlaysLogic.setIsMobileAccountMenuOpen(false)}
            onOpenSettings={openSettingsFromMobileAccountMenu}
            onLogout={() => logic.logout()}
            onFullHeightChange={overlaysLogic.setIsMobileAccountMenuFullHeight}
          />
        </DashboardMobileSheet>
      )}
      {shouldUseReferenceSearchMobileSheet &&
        referenceSearchRequest != null && (
          <DashboardReferenceSearchMobileSheet
            request={referenceSearchRequest}
            portalContainer={dashboardContainerElement}
            dashboardOrientation={dashboardOrientation}
            dashboardViewType={dashboardViewType}
            dashboardViewportWidth={viewportSize.width}
            onClose={closeReferenceSearch}
          />
        )}
      {isViewsEditorHostMounted ? (
        <DashboardViewsEditorHost
          dashboardProps={props}
          openRequest={viewsRouteOpenRequest}
          onOpenRequestHandled={clearViewsRouteOpenRequest}
        />
      ) : null}
      {!shouldUseReferenceSearchMobileSheet &&
        referenceSearchRequest != null && (
          <DashboardReferenceSearchDialog
            request={referenceSearchRequest}
            dashboardProps={props}
            dashboardOrientation={dashboardOrientation}
            dashboardViewType={dashboardViewType}
            dashboardViewportWidth={viewportSize.width}
            onClose={closeReferenceSearch}
          />
        )}
      {showUnsavedSettingsPrompt && (
        <DashboardUnsavedSettingsDialog
          isOpen={showUnsavedSettingsPrompt}
          isSaving={isSavingSettingsBeforeClose}
          onClose={overlaysLogic.closeUnsavedSettingsPrompt}
          onDiscard={discardUnsavedSettingsAndClose}
          onSave={() => {
            void saveUnsavedSettingsAndClose();
          }}
        />
      )}
      {droppedKindleImport != null && (
        <DashboardDroppedKindleImportDialog
          droppedKindleImport={droppedKindleImport}
          onClose={fileDropLogic.closeDroppedKindleImport}
        />
      )}
      {shouldShowOnboardingResumeOverlay ? <OnboardingResumeOverlay /> : null}
      {dashboardContext !== "sidebar" ? (
        <SaveAnywherePrompt
          hasInstalledExtension={hasInstalledExtension}
          isAskVisible={
            askSearchMode === "ask" ||
            primaryColumn === "agent-chat" ||
            secondaryColumn === "agent-chat" ||
            state.activeRoute === "agent-chat"
          }
          isMobileLayout={isMobilePhone || shouldUseSingleRouteLayout}
        />
      ) : null}
      {activeOverlayType === "settings" && (
        <DashboardSettingsOverlay
          shadowRoot={uiContext.shadowRoot}
          dashboardContext={dashboardContext}
          shouldUseSettingsSheet={shouldUseDashboardSettingsOverlaySheet}
          portalContainer={dashboardContainerElement}
          settingsHandleHolder={setSettingsHandle}
          settingsSearchQuery={settingsSearchQuery}
          settingsInitialRoute={settingsInitialRoute}
          onClose={closeActiveOverlay}
          shouldClose={shouldCloseActiveOverlay}
        />
      )}
      {activeOverlayType != null && activeOverlayType !== "settings" && (
        <DashboardRouteOverlays
          dashboardProps={props}
          logic={logic}
          activeOverlayType={activeOverlayType}
          shouldUseSingleRouteLayout={shouldUseSingleRouteLayout}
          selectedNotesContentId={selectedNotesContentId}
          selectedOverlayContentTitle={selectedOverlayContentTitle}
          dashboardViewType={dashboardViewType}
          portalContainer={dashboardContainerElement}
          transcriptContent={transcriptContent}
          onClose={closeActiveOverlay}
          shouldClose={shouldCloseActiveOverlay}
        />
      )}
      {dashboardContext === "dashboard" ? (
        <>
          <DashboardFullScreenOverlayHost
            isMobilePhone={isMobilePhone || hasMobileTopBar}
          />
          <DashboardSaveNotificationHost />
        </>
      ) : null}
    </>
  );
};
