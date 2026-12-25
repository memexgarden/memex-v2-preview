import type { Props } from ".";
import type { SidebarPageContext } from "./use-sidebar-page-context";
import type { SidebarLogicAndSettings } from "./use-sidebar-logic-and-settings";
import type { SidebarActionRibbonModel } from "./use-sidebar-action-ribbon-model";
import { SidebarActionRibbon } from "./sidebar-action-ribbon";
import {
  SidebarPermissionRequestCard,
  SidebarUpdateNotice,
} from "./sidebar-permission-and-update-cards";
import { SidebarTrigger } from "./sidebar-trigger";
import { ConfirmationDialogView } from "@/features/core/ui/components/confirmation-dialog";
import { GlassButton } from "@/features/core/ui/project-registry/overlay-button/glass";
import { PanelLeftIcon } from "@/features/icons/ui";

export const createSidebarOverlayRenderers = (
  props: Props,
  page: SidebarPageContext,
  logics: SidebarLogicAndSettings,
  ribbon: SidebarActionRibbonModel,
) => {
  const {
    globalLogic,
    isMobile,
    loadState,
    extensionInvalidated,
    showPermissionRequest,
    showDeletePageConfirmation,
    deletePageState,
    currentPageNotes,
    isMobileBrowser,
    useMobileActionBarLayout,
    useTabletActionRibbon,
  } = page;
  const {
    logic,
    state,
    isObsidianHost,
    shouldRenderDefaultInjection,
    updateVersion,
    actionRibbonOrder,
    triggerPosition,
    triggerSize,
    isGetStartedPage,
    isTriggerBlocked,
    viewLogic,
    isMoreMenuOpen,
    dismissedUpdateVersion,
    ribbonRef,
    setRibbonAddTagsElement,
    setSidebarMenuButtonElement,
    sidebarMenuButtonElement,
  } = logics;
  const {
    isPageSaved,
    buttonConfigs,
    moreButtonConfigs,
    autoHighlightRibbonControl,
    currentThemePreference,
    setThemePreference,
    popoverOverlay,
  } = ribbon;

  const renderOverlay = () => {
    if (isObsidianHost) {
      return null;
    }

    if (
      props.useDocumentFlowSidepanel &&
      (state.mode === "default" || state.mode === "ribbon")
    ) {
      return (
        <GlassButton
          aria-label="Open sidebar"
          className="fixed top-2 right-2 z-40"
          size="icon"
          onClick={() => logic.setMode("sidebar")}
        >
          <PanelLeftIcon />
        </GlassButton>
      );
    }

    if (showPermissionRequest) {
      return (
        <SidebarPermissionRequestCard
          triggerPosition={triggerPosition}
          globalLogic={globalLogic}
          logic={logic}
        />
      );
    }

    if (
      (state.mode === "hidden" && useTabletActionRibbon) ||
      state.mode === "default"
    ) {
      if (
        state.mode === "default" &&
        (isMobile || isMobileBrowser || isGetStartedPage)
      ) {
        return null;
      }
      if (
        !extensionInvalidated &&
        (isTriggerBlocked ||
          loadState !== "success" ||
          !shouldRenderDefaultInjection)
      ) {
        return null;
      }
      return (
        <SidebarTrigger
          triggerPosition={triggerPosition}
          triggerSize={triggerSize}
          openActionRibbon={viewLogic.openActionRibbon}
          notes={currentPageNotes}
          isPageSaved={isPageSaved}
          standbyTrigger={props.standbyTrigger}
        />
      );
    }

    if (
      extensionInvalidated &&
      dismissedUpdateVersion !== updateVersion &&
      (state.mode === "ribbon" || state.mode === "sidebar")
    ) {
      return (
        <SidebarUpdateNotice
          triggerPosition={triggerPosition}
          updateVersion={updateVersion}
          viewLogic={viewLogic}
          logic={logic}
        />
      );
    }

    if (!shouldRenderDefaultInjection) {
      return null;
    }

    if (
      state.mode !== "hidden" &&
      state.mode === "ribbon" &&
      !useMobileActionBarLayout
    ) {
      if (isGetStartedPage) {
        return null;
      }

      const availableRibbonConfigs = new Map(
        buttonConfigs
          .filter((config) => !config.excludedContexts?.includes("ribbon"))
          .map((config) => [config.id, config]),
      );
      const ribbonConfigs = state.isAutoHighlightActive
        ? []
        : actionRibbonOrder.flatMap((id) => {
            const config = availableRibbonConfigs.get(id);
            return config == null ? [] : [config];
          });
      const visibleRibbonOrder = ribbonConfigs.map((config) => config.id);

      return (
        <SidebarActionRibbon
          ribbonConfigs={ribbonConfigs}
          visibleRibbonOrder={visibleRibbonOrder}
          actionRibbonOrder={actionRibbonOrder}
          autoHighlightRibbonControl={autoHighlightRibbonControl}
          triggerPosition={triggerPosition}
          portalRoot={props.portalRoot}
          ribbonRef={ribbonRef}
          logic={logic}
          viewLogic={viewLogic}
          state={state}
          isMoreMenuOpen={isMoreMenuOpen}
          popoverOverlay={popoverOverlay}
          sidebarMenuButtonElement={sidebarMenuButtonElement}
          currentThemePreference={currentThemePreference}
          setThemePreference={setThemePreference}
          moreButtonConfigs={moreButtonConfigs}
          setRibbonAddTagsElement={setRibbonAddTagsElement}
          setSidebarMenuButtonElement={setSidebarMenuButtonElement}
        />
      );
    }
    return null;
  };

  const renderDeletePageConfirmation = () => (
    <ConfirmationDialogView
      open={showDeletePageConfirmation}
      title="Delete page and all notes"
      description="This action is irreversible. Are you sure?"
      confirmLabel="Delete"
      pending={deletePageState === "running"}
      pendingLabel="Deleting..."
      onConfirm={() => void logic.confirmPageDelete()}
      onCancel={() => logic.cancelPageDelete()}
      documentSurface="injected"
      portalRoot={props.portalRoot}
      zIndex={2147483647}
    />
  );

  return { renderOverlay, renderDeletePageConfirmation };
};

export type SidebarOverlayRenderers = ReturnType<
  typeof createSidebarOverlayRenderers
>;
