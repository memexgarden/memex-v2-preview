import type { Props } from ".";
import type { SidebarPageContext } from "./use-sidebar-page-context";
import type { SidebarLogicAndSettings } from "./use-sidebar-logic-and-settings";
import type { SidebarDisplayState } from "./sidebar-display-state";
import {
  useMobileActionSidebarVisibilityBridge,
  useMobileBrowserBodyLayout,
  useMobileUiReadyReport,
  usePanelVisibilityReport,
} from "./use-mobile-browser-shell-effects";
import {
  useAccountMenuPreload,
  useSidebarHostLayoutSync,
} from "./use-sidebar-host-layout-effects";
import type {
  PhoneShellActionId,
  PhoneShellHostAdapter,
} from "@/features/in-page-ui/ui/phone-shell";

/** Default bottom bar actions of the phone in-app browser when no adapter is passed. */
const MOBILE_BROWSER_PHONE_SHELL_ACTION_IDS: PhoneShellActionId[] = [
  "savePage",
  "tags",
  "notes",
  "ask",
];

export const useSidebarMobileBrowserState = (
  props: Props,
  page: SidebarPageContext,
  logics: SidebarLogicAndSettings,
  display: SidebarDisplayState,
) => {
  const {
    extensionInvalidated,
    currentContentEntity,
    showDeletePageConfirmation,
    pageLocation,
    isMobileBrowser,
    viewportWidth,
    useMobileActionBarLayout,
    useTabletActionRibbon,
    shouldUseSideBySideMobileBrowserLayout,
    isMobileBrowserPhoneShell,
    shouldUsePhoneShell,
  } = page;
  const {
    logic,
    state,
    isObsidianHost,
    isGetStartedPage,
    isSidebarMenuOpen,
    isToolsSheetOpen,
    ribbonAddTagsElement,
    sidebarMenuButtonElement,
  } = logics;
  const {
    effectiveWidth,
    effectiveDisplayMode,
    shouldUseDocumentFlowSidepanel,
  } = display;

  const shouldPreloadDashboard =
    useMobileActionBarLayout || state.isDashboardRuntimePreloaded;

  const isTagPickerSidebarOpen =
    useMobileActionBarLayout && state.isTagPickerOpen;
  const isSidebarOpen = state.mode === "sidebar" || isTagPickerSidebarOpen;
  const isStandardSidebarOpen =
    state.mode === "sidebar" && !isTagPickerSidebarOpen;
  // The phone in-app browser renders its sheets inside the runtime's shadow root, where its styles live.
  const mobileTagPickerPortalContainer = isMobileBrowserPhoneShell
    ? (props.portalRoot ?? null)
    : typeof document === "undefined"
      ? null
      : document.body;
  const phoneShellPortalContainer =
    props.portalRoot ?? mobileTagPickerPortalContainer;
  const isDocumentFlowSidepanel =
    shouldUseDocumentFlowSidepanel && isStandardSidebarOpen;
  const canToggleInPageDisplayMode = !isObsidianHost;
  // Where the sidebar can float, one menu picks among all three layouts.
  const canPickLayout = state.canFloat && !useMobileActionBarLayout;
  const isMobileBrowserSidebarHidden =
    isMobileBrowser && state.mode === "hidden";
  const shouldRenderMobileBrowserTopBar =
    isMobileBrowser &&
    props.mobileBrowserNavigation != null &&
    !isObsidianHost &&
    !isGetStartedPage &&
    !extensionInvalidated;
  const mobileBrowserTopBarTitle =
    (
      currentContentEntity as { title?: string | null } | undefined
    )?.title?.trim() ||
    pageLocation.documentTitle.trim() ||
    "Web page";
  const effectivePhoneShellAdapter: PhoneShellHostAdapter | null =
    !shouldUsePhoneShell
      ? null
      : (props.phoneShellAdapter ?? {
          title: mobileBrowserTopBarTitle,
          canGoBack: true,
          onBack: () => {
            props.mobileBrowserNavigation?.onBack();
          },
          actionIds: MOBILE_BROWSER_PHONE_SHELL_ACTION_IDS,
          defaultSearchScope: "page",
          barsPlacement: shouldRenderMobileBrowserTopBar ? "shell" : "none",
        });
  const shouldRenderPhoneShellBars =
    effectivePhoneShellAdapter != null &&
    (effectivePhoneShellAdapter.barsPlacement ?? "shell") !== "none";
  const { preloadAccountMenu } = props.uiCapabilities.accountMenu;
  const canOpenAccountMenuPopup =
    !useMobileActionBarLayout &&
    (state.mode === "sidebar" ||
      state.mode === "ribbon" ||
      useTabletActionRibbon);
  useAccountMenuPreload({
    shouldRenderPhoneShellBars,
    canOpenAccountMenuPopup,
    preloadAccountMenu,
  });
  const shouldShowMobileActionBarRail =
    shouldRenderMobileBrowserTopBar &&
    useMobileActionBarLayout &&
    !shouldUseSideBySideMobileBrowserLayout &&
    !shouldUsePhoneShell &&
    !isMobileBrowserSidebarHidden;
  const shouldSyncMobileActionSidebarVisible =
    shouldUseSideBySideMobileBrowserLayout
      ? !isMobileBrowserSidebarHidden
      : shouldShowMobileActionBarRail;
  const { mobileActionSidebarBridge } = props.services;
  useMobileActionSidebarVisibilityBridge({
    isMobileBrowser,
    shouldSyncMobileActionSidebarVisible,
    mobileActionSidebarBridge,
  });

  // The surfaces below that render, as their render conditions say.
  const isPanelSurfaceVisible =
    isSidebarOpen ||
    isToolsSheetOpen ||
    (isSidebarMenuOpen &&
      (shouldUsePhoneShell ||
        (!useMobileActionBarLayout &&
          (state.mode === "ribbon" || useTabletActionRibbon) &&
          sidebarMenuButtonElement != null))) ||
    (state.isTagPickerOpen &&
      !useMobileActionBarLayout &&
      (state.tagPickerTargetElement ??
        (state.mode === "ribbon" ? ribbonAddTagsElement : null)) != null) ||
    state.isAutoTaggingManagerOpen ||
    showDeletePageConfirmation;
  const { onPanelVisibilityChange, onMobileUiReady } = props;
  usePanelVisibilityReport({
    onPanelVisibilityChange,
    isPanelSurfaceVisible,
    effectiveWidth,
  });

  useMobileUiReadyReport({ onMobileUiReady, shouldRenderMobileBrowserTopBar });

  useMobileBrowserBodyLayout({
    shouldRenderMobileBrowserTopBar,
    shouldShowMobileActionBarRail,
    shouldUsePhoneShell,
    viewportWidth,
  });

  useSidebarHostLayoutSync({
    logic,
    effectiveDisplayMode,
    isStandardSidebarOpen,
    effectiveWidth,
    mode: state.mode,
  });

  return {
    shouldPreloadDashboard,
    isTagPickerSidebarOpen,
    isSidebarOpen,
    isStandardSidebarOpen,
    mobileTagPickerPortalContainer,
    phoneShellPortalContainer,
    isDocumentFlowSidepanel,
    canToggleInPageDisplayMode,
    canPickLayout,
    isMobileBrowserSidebarHidden,
    shouldRenderMobileBrowserTopBar,
    mobileBrowserTopBarTitle,
    effectivePhoneShellAdapter,
    canOpenAccountMenuPopup,
    shouldShowMobileActionBarRail,
  };
};

export type SidebarMobileBrowserState = ReturnType<
  typeof useSidebarMobileBrowserState
>;
