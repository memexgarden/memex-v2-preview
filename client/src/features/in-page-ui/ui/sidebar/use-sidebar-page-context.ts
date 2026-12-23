import type { Props } from ".";

import { MOBILE_SIDEBAR_MAX_VIEWPORT_WIDTH } from "../phone-shell/types";
import { SidebarCurrentPageNotesLogic } from "./sidebar-current-page-notes-logic";
import { SidebarPageLocationLogic } from "./sidebar-page-location-logic";
import { useLogic } from "@/features/core/logic/use-logic";
import { resolveCurrentContentEntity } from "@/features/core/utils/content-entity-cache";
import { getDashboardViewState } from "@/features/core/utils/dashboard-view-state";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";

export const useSidebarPageContext = (props: Props) => {
  const globalLogic = props.globalLogic;
  const globalState = useLogicState(globalLogic);
  const colorTheme = globalState.colorTheme;
  const colorThemePreference = globalState.colorThemePreference;
  const isMobile = globalState.isMobile;
  const deviceInfo = globalState.deviceInfo;
  const loadState = globalState.loadState;
  const pageReadyForStorageOps = globalState.pageReadyForStorageOps === true;
  const extensionInvalidated = globalState.extensionInvalidated;
  const showPermissionRequest = globalState.showPermissionRequest;
  const newVersion = globalState.newVersion;
  const user = globalState.user;
  const currentContentEntity = resolveCurrentContentEntity(globalState);
  const autoTaggingProcessing = currentContentEntity
    ? globalState.contentProcessingByEntityId[currentContentEntity.id]
    : undefined;
  const isOptimisticallySaved =
    currentContentEntity?.id != null &&
    globalState.optimisticSavedContentEntityIds.has(currentContentEntity.id);
  const pendingDeleteContentEntityId = globalState.pendingDeleteContentEntityId;
  const showDeletePageConfirmation = globalState.showDeletePageConfirmation;
  const deletePageState = globalState.deletePageState;
  const { state: currentPageNotes } = useLogic({
    LogicClass: SidebarCurrentPageNotesLogic,
    deps: { globalLogic },
  });
  const { state: pageLocation } = useLogic({
    LogicClass: SidebarPageLocationLogic,
    deps: { globalLogic },
    inputs: { mobileBrowserUrl: props.mobileBrowserNavigation?.url },
  });

  const isMobileBrowser = props.renderMode === "mobile-browser";
  const viewportHeight =
    deviceInfo?.viewportHeight ??
    (typeof window === "undefined" ? 768 : window.innerHeight);
  const viewportWidth =
    deviceInfo?.viewportWidth ??
    (typeof window === "undefined" ? 1024 : window.innerWidth);
  const sidebarViewState = getDashboardViewState({
    deviceInfo,
    forceMobile: isMobileBrowser,
    viewportHeight,
    viewportWidth,
  });
  const isMobileBrowserPhone =
    isMobileBrowser && sidebarViewState.viewType === "mobilePhone";
  const isMobileBrowserTablet =
    isMobileBrowser && sidebarViewState.viewType === "mobileTablet";
  const shouldUseLargeScreenMobileBrowserLayout =
    isMobileBrowser &&
    (props.forceDesktopSidebarLayout === true || isMobileBrowserTablet);
  const shouldUseMobileSidebarLayout =
    props.forceMobileSidebarLayout === true ||
    (!props.useDocumentFlowSidepanel &&
      !shouldUseLargeScreenMobileBrowserLayout &&
      (isMobile ||
        isMobileBrowserPhone ||
        viewportWidth <= MOBILE_SIDEBAR_MAX_VIEWPORT_WIDTH));
  const useMobileActionBarLayout = shouldUseMobileSidebarLayout;
  const useTabletActionRibbon =
    !shouldUseMobileSidebarLayout && shouldUseLargeScreenMobileBrowserLayout;
  const shouldUseSideBySideMobileBrowserLayout =
    shouldUseLargeScreenMobileBrowserLayout;
  const useMobileOverlaySidebarLayout =
    useMobileActionBarLayout && !shouldUseSideBySideMobileBrowserLayout;
  // On a phone, the shared phone frame shows floating glass bars and opens routes in a bottom sheet.
  const isMobileBrowserPhoneShell =
    props.renderMode === "mobile-browser" &&
    props.forceMobileSidebarLayout === true;
  const shouldUsePhoneShell =
    useMobileOverlaySidebarLayout &&
    (props.phoneShellAdapter != null || isMobileBrowserPhoneShell);

  return {
    globalLogic,
    globalState,
    colorTheme,
    colorThemePreference,
    isMobile,
    deviceInfo,
    loadState,
    pageReadyForStorageOps,
    extensionInvalidated,
    showPermissionRequest,
    newVersion,
    user,
    currentContentEntity,
    autoTaggingProcessing,
    isOptimisticallySaved,
    pendingDeleteContentEntityId,
    showDeletePageConfirmation,
    deletePageState,
    currentPageNotes,
    pageLocation,
    isMobileBrowser,
    viewportHeight,
    viewportWidth,
    shouldUseLargeScreenMobileBrowserLayout,
    useMobileActionBarLayout,
    useTabletActionRibbon,
    shouldUseSideBySideMobileBrowserLayout,
    useMobileOverlaySidebarLayout,
    isMobileBrowserPhoneShell,
    shouldUsePhoneShell,
  };
};

export type SidebarPageContext = ReturnType<typeof useSidebarPageContext>;
