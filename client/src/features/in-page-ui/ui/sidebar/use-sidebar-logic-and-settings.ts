import type { Props } from ".";
import type { SidebarPageContext } from "./use-sidebar-page-context";
import { resolveExtensionUpdateVersion } from "../../utils/resolve-extension-update-version";
import { SidebarLogic } from "./sidebar-logic";
import {
  isSidebarTriggerBlocked,
  resolveSidebarOnboardingState,
  shouldShowActivationIntro as resolveShouldShowActivationIntro,
} from "./sidebar-onboarding-state";
import {
  resolveActionRibbonOrder,
  resolveSidebarSettingValues,
} from "./sidebar-setting-values";
import { useLogic } from "@/features/core/logic/use-logic";
import { shouldIncludeBottomSystemSafeArea } from "@/features/core/utils/device-info";
import { isMemexGetStartedPage } from "@/features/core/utils/memex-url-utils";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";

export const useSidebarLogicAndSettings = (
  props: Props,
  page: SidebarPageContext,
) => {
  const {
    globalLogic,
    deviceInfo,
    loadState,
    pageReadyForStorageOps,
    extensionInvalidated,
    newVersion,
    user,
    currentContentEntity,
    pageLocation,
    shouldUseLargeScreenMobileBrowserLayout,
    useMobileActionBarLayout,
    shouldUsePhoneShell,
  } = page;

  const settingsPlugin = globalLogic.plugins.settings;
  const settingsState = useLogicState(settingsPlugin);
  const {
    highlightColorsArray,
    defaultHighlightColorId,
    sidebarTriggerSetting,
    configuredActionRibbonOrder,
    sidebarModeSetting,
    triggerPosition,
    triggerSize,
  } = resolveSidebarSettingValues({
    highlightColorsSetting: settingsState.settings?.highlightColors,
    inpageUiSettings: settingsState.settings?.inpageUi,
  });
  const currentUrl = currentContentEntity?.url ?? pageLocation.pageHref;

  const isGetStartedPage = isMemexGetStartedPage(currentUrl);
  const shouldHideActionBarTooltips = isGetStartedPage;
  const isTriggerBlockedBySettings =
    (sidebarTriggerSetting?.config?.blocklist?.some((blocklistItem) =>
      currentUrl.includes(blocklistItem),
    ) ||
      !sidebarTriggerSetting?.config?.enabled) ??
    false;

  const {
    isFirstContentStepPage,
    shouldLoadOnboardingResumeOverlay,
    canShowActivationIntro,
  } = resolveSidebarOnboardingState({
    user,
    currentUrl,
    isGetStartedPage,
    useMobileActionBarLayout,
    extensionInvalidated,
    pageReadyForStorageOps,
  });
  const configuredSidebarMode = (
    sidebarModeSetting?.localConfig as { mode?: "sideBySide" | "overlay" }
  )?.mode;

  const { logic, state } = useLogic({
    LogicClass: SidebarLogic,
    deps: {
      services: props.services,
      globalLogic: props.globalLogic,
      bgModules: props.bgModules,
      storage: props.storage,
    },
    inputs: {
      ribbonCloseDelayMs: props.ribbonCloseDelayMs,
      shortcutSaveRibbonVisibleMs: props.shortcutSaveRibbonVisibleMs,
      sayHelloFakeTimeout: props.sayHelloFakeTimeout,
      sendMessageButtonResetTimeout: props.sendMessageButtonResetTimeout,
      hostEnvironment: props.hostEnvironment,
      defaultTab: props.defaultTab,
      defaultQueryMode: props.defaultQueryMode,
      defaultSidebarMode: props.defaultSidebarMode,
      renderMode: props.renderMode,
      forceDesktopSidebarLayout: props.forceDesktopSidebarLayout,
      forceInitialSidebarOpen: shouldUsePhoneShell
        ? false
        : props.forceInitialSidebarOpen,
      hideMobileActionSidebarOnClose: props.hideMobileActionSidebarOnClose,
      onResizeStart: props.onResizeStart,
      onResizeEnd: props.onResizeEnd,
      onHostLayoutUpdate: props.onHostLayoutUpdate,
      initialWidth: props.initialWidth,
      maxWidth: props.maxWidth,
      loadState,
      events: props.events,
      uiCapabilities: props.uiCapabilities,
      shadowRoot: props.shadowRoot,
      onInitialized: props.onSidebarReady,
      suppressLoadStateReinitialize: props.suppressLoadStateReinitialize,
      onMobileActionSidebarHiddenChange:
        props.onMobileActionSidebarHiddenChange,
      initialMobileActionSidebarVisible:
        props.initialMobileActionSidebarVisible ??
        props.mobileBrowserNavigation?.initialActionSidebarVisible,
      configuredSidebarMode,
      showContentLoadingState: props.showContentLoadingState,
      canShowActivationIntro,
      isTriggerBlockedBySettings,
      useMobileActionBarLayout,
      shouldUseSideBySideMobileBrowserLayout:
        shouldUseLargeScreenMobileBrowserLayout,
      phoneShellAdapter: shouldUsePhoneShell
        ? props.phoneShellAdapter
        : undefined,
    },
  });

  const viewLogic = logic.plugins.view;
  const viewState = useLogicState(viewLogic);
  const triggerState = {
    canShowActivationIntro,
    isTriggerBlockedBySettings,
    setForceOpen: state.setForceOpen,
  };
  const isTriggerBlocked = isSidebarTriggerBlocked(triggerState);
  const shouldShowActivationIntro =
    resolveShouldShowActivationIntro(triggerState);
  const actionRibbonOrder = resolveActionRibbonOrder(
    state.actionRibbonOrder ?? configuredActionRibbonOrder,
  );

  const isObsidianHost =
    props.hostEnvironment === "obsidian" ||
    props.hostEnvironment === "obsidian-embed";
  const autoTaggingState = useLogicState(globalLogic.plugins.autoTagging);
  const shortcutsSettings = settingsState.settings?.shortcuts;
  const hasActiveLibraryAutoTaggingRules = Object.values(
    autoTaggingState.rulesById ?? {},
  ).some((rule) => rule.enabled);
  const includeBottomSafeArea = shouldIncludeBottomSystemSafeArea(deviceInfo);
  const shouldAllowNonContentXHomeInjection =
    !pageReadyForStorageOps && pageLocation.isTwitterHomeTimelinePage;
  const shouldRenderDefaultInjection =
    pageReadyForStorageOps || shouldAllowNonContentXHomeInjection;
  const { releaseVersion } = props.services.runtimeConfig;
  const updateVersion = resolveExtensionUpdateVersion(
    releaseVersion,
    newVersion,
  );
  const {
    isMoreMenuOpen,
    isSidebarMenuOpen,
    isToolsSheetOpen,
    hasMountedSidebarMenuOverlay,
    hasDismissedActivationIntro,
    dismissedUpdateVersion,
    optimisticSidebarMode,
    suppressSaveDeleteHover,
    isAutoHighlightColorPickerOpen,
    currentPostHasVideo,
  } = viewState;
  const {
    ribbonRef,
    setRibbonAddTagsElement,
    setSidebarMenuButtonElement,
    sidebarOverlayId,
  } = viewLogic;
  const { ribbonAddTagsElement, sidebarMenuButtonElement } = viewState;

  return {
    logic,
    state,
    isObsidianHost,
    shortcutsSettings,
    hasActiveLibraryAutoTaggingRules,
    includeBottomSafeArea,
    shouldRenderDefaultInjection,
    updateVersion,
    highlightColorsArray,
    defaultHighlightColorId,
    actionRibbonOrder,
    sidebarModeSetting,
    triggerPosition,
    triggerSize,
    currentUrl,
    isGetStartedPage,
    shouldHideActionBarTooltips,
    isTriggerBlocked,
    isFirstContentStepPage,
    shouldLoadOnboardingResumeOverlay,
    shouldShowActivationIntro,
    configuredSidebarMode,
    viewLogic,
    viewState,
    isMoreMenuOpen,
    isSidebarMenuOpen,
    isToolsSheetOpen,
    hasMountedSidebarMenuOverlay,
    hasDismissedActivationIntro,
    dismissedUpdateVersion,
    optimisticSidebarMode,
    suppressSaveDeleteHover,
    isAutoHighlightColorPickerOpen,
    currentPostHasVideo,
    ribbonRef,
    setRibbonAddTagsElement,
    setSidebarMenuButtonElement,
    sidebarOverlayId,
    ribbonAddTagsElement,
    sidebarMenuButtonElement,
  };
};

export type SidebarLogicAndSettings = ReturnType<
  typeof useSidebarLogicAndSettings
>;
