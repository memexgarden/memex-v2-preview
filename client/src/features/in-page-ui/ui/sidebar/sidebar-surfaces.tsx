import type { Props } from ".";
import type { SidebarPageContext } from "./use-sidebar-page-context";
import type { SidebarLogicAndSettings } from "./use-sidebar-logic-and-settings";
import type { SidebarTranscriptAndPointerEffects } from "./use-sidebar-transcript-and-pointer-effects";
import type { SidebarDisplayState } from "./sidebar-display-state";
import type { SidebarActionRibbonModel } from "./use-sidebar-action-ribbon-model";
import type { SidebarOverlayRenderers } from "./sidebar-overlay-renderers";
import type { SidebarMobileBrowserState } from "./use-sidebar-mobile-browser-state";
import type { SidebarSurfaceContent } from "./sidebar-surface-content";
import { FloatingSidebarHeader } from "./floating-sidebar-header";
import { SidebarAccountMenuPopup } from "./sidebar-account-menu";
import { SidebarFrame } from "./sidebar-frame";
import { SidebarTagPicker } from "./sidebar-tag-picker";
import { ContextualActionHeader } from "@/features/core/ui/components/contextual-actions/contextual-action-header";
import { Button as SharedButtonComponent } from "@/features/core/ui/coss/button";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { lazySurface } from "@/features/core/ui/lazy-surface";
import { PhoneShell } from "@/features/in-page-ui/ui/phone-shell";
import { MobileBottomSheetPortal } from "@/features/mobile-bottom-sheet/ui";
import { TagPicker } from "@/features/tag-picker/ui";
import { Suspense } from "react";

const AutoTaggingManagerOverlay = lazySurface(
  async () =>
    (await import("@/features/auto-tagging/ui")).AutoTaggingManagerOverlay,
);

const OnboardingResumeOverlay = lazySurface(
  async () =>
    (await import("@/features/onboarding/ui/resume-overlay"))
      .OnboardingResumeOverlay,
);

export const SidebarSurfaces = ({
  props,
  page,
  logics,
  transcript,
  display,
  ribbon,
  overlays,
  mobile,
  surface,
}: {
  props: Props;
  page: SidebarPageContext;
  logics: SidebarLogicAndSettings;
  transcript: SidebarTranscriptAndPointerEffects;
  display: SidebarDisplayState;
  ribbon: SidebarActionRibbonModel;
  overlays: SidebarOverlayRenderers;
  mobile: SidebarMobileBrowserState;
  surface: SidebarSurfaceContent;
}) => {
  const {
    globalLogic,
    colorTheme,
    user,
    currentContentEntity,
    useMobileActionBarLayout,
    useTabletActionRibbon,
    useMobileOverlaySidebarLayout,
    shouldUsePhoneShell,
  } = page;
  const {
    logic,
    state,
    isObsidianHost,
    triggerPosition,
    shouldLoadOnboardingResumeOverlay,
    shouldShowActivationIntro,
    viewLogic,
    viewState,
    isSidebarMenuOpen,
    isToolsSheetOpen,
    hasMountedSidebarMenuOverlay,
    hasDismissedActivationIntro,
    ribbonRef,
    ribbonAddTagsElement,
    sidebarMenuButtonElement,
  } = logics;
  const { shouldSuppressActivationProgressCard } = transcript;
  const { sidebarMinWidth, effectiveWidth, isFloating, effectiveDisplayMode } =
    display;
  const { buttonConfigs, currentThemePreference } = ribbon;
  const { renderOverlay, renderDeletePageConfirmation } = overlays;
  const {
    shouldPreloadDashboard,
    isTagPickerSidebarOpen,
    isSidebarOpen,
    isStandardSidebarOpen,
    mobileTagPickerPortalContainer,
    phoneShellPortalContainer,
    isDocumentFlowSidepanel,
    shouldRenderMobileBrowserTopBar,
    mobileBrowserTopBarTitle,
    effectivePhoneShellAdapter,
    canOpenAccountMenuPopup,
    shouldShowMobileActionBarRail,
  } = mobile;
  const {
    sidebarOverlayZIndex,
    sidebarContent,
    mobileBrowserTopBarLeftAction,
    mobileBrowserTopBarRightAction,
    phoneShellActionConfigs,
    mobileTagPickerContent,
    phoneShellMenuContent,
  } = surface;

  return (
    <>
      {shouldLoadOnboardingResumeOverlay && (
        <Suspense fallback={null}>
          <OnboardingResumeOverlay
            showActivationIntro={
              shouldShowActivationIntro && !hasDismissedActivationIntro
            }
            suppressProgressCard={shouldSuppressActivationProgressCard}
            showPausedReminder={state.mode === "ribbon"}
            portalRoot={props.portalRoot}
          />
        </Suspense>
      )}
      {renderDeletePageConfirmation()}
      {renderOverlay()}
      {effectivePhoneShellAdapter != null ? (
        <PhoneShell
          adapter={effectivePhoneShellAdapter}
          portalContainer={phoneShellPortalContainer}
          actionConfigs={phoneShellActionConfigs}
          isRouteSheetOpen={isStandardSidebarOpen}
          routeSheetContent={sidebarContent}
          onCloseRouteSheet={viewLogic.closeSidebarOverlay}
          isTagSheetOpen={isTagPickerSidebarOpen}
          tagSheetContent={mobileTagPickerContent}
          onCloseTagSheet={viewLogic.closeTagPickerForMobileSidebar}
          isMenuSheetOpen={isSidebarMenuOpen}
          menuTriggerViewportY={viewState.menuTriggerViewportY}
          menuSheetContent={phoneShellMenuContent}
          onToggleMenuSheet={viewLogic.toggleSidebarMenu}
          onCloseMenuSheet={() => viewLogic.setSidebarMenuOpen(false)}
          isToolsSheetOpen={isToolsSheetOpen}
          onToggleToolsSheet={viewLogic.toggleToolsSheet}
          onCloseToolsSheet={viewLogic.closeToolsSheet}
        />
      ) : shouldRenderMobileBrowserTopBar ? (
        <div
          className={"fixed top-0 left-0 right-0 z-1001 pointer-events-auto"}
          data-testid="mobile-browser-top-bar"
        >
          <ContextualActionHeader
            title={mobileBrowserTopBarTitle}
            onBack={() => props.mobileBrowserNavigation?.onBack()}
            canGoBack={props.mobileBrowserNavigation?.canGoBack}
            backAriaLabel="Back"
            leftAction={mobileBrowserTopBarLeftAction}
            rightAction={mobileBrowserTopBarRightAction}
            titleAlignment="left"
          />
        </div>
      ) : null}
      {isSidebarOpen &&
        effectiveDisplayMode === "overlay" &&
        !isFloating &&
        !isObsidianHost &&
        !shouldUsePhoneShell && (
          <SharedButtonComponent
            aria-label={"Close sidebar"}
            data-testid="sidebar-overlay-backdrop"
            onClick={
              isTagPickerSidebarOpen
                ? viewLogic.closeTagPickerForMobileSidebar
                : () => logic.setMode("default")
            }
            className={cn(
              "w-full h-full fixed inset-0 pointer-events-auto",
              undefined,
            )}
            style={{
              zIndex:
                sidebarOverlayZIndex != null ? sidebarOverlayZIndex - 1 : 999,
            }}
            variant="ghost"
            size={"sm"}
          />
        )}
      {!shouldUsePhoneShell &&
        (state.hasSidebarBeenOpened ||
          shouldPreloadDashboard ||
          isTagPickerSidebarOpen) && (
          <SidebarFrame
            isSidebarOpen={isSidebarOpen}
            isTagPickerSidebarOpen={isTagPickerSidebarOpen}
            floatingTagPicker={state.isTagPickerOpen && mobileTagPickerContent}
            shouldShowMobileActionBarRail={shouldShowMobileActionBarRail}
            isObsidianHost={isObsidianHost}
            isDocumentFlowSidepanel={isDocumentFlowSidepanel}
            useMobileActionBarLayout={useMobileActionBarLayout}
            useMobileOverlaySidebarLayout={useMobileOverlaySidebarLayout}
            isResizing={state.isResizing}
            width={effectiveWidth}
            minWidth={sidebarMinWidth}
            maxWidth={props.maxWidth}
            zIndex={sidebarOverlayZIndex}
            canResizeFromKeyboard={props.useDocumentFlowSidepanel === true}
            onResizeKeyDown={logic.resizeFromKeyboard}
            onResizeStart={logic.startResizing}
            isFloating={isFloating}
            floatingHeader={
              <FloatingSidebarHeader
                buttonConfigs={buttonConfigs}
                selection={state}
                portalRoot={props.portalRoot}
                onSelectLayout={viewLogic.selectSidebarLayout}
                onClose={viewLogic.closeSidebarOverlay}
              />
            }
          >
            {sidebarContent}
          </SidebarFrame>
        )}
      {!shouldUsePhoneShell &&
      useMobileActionBarLayout &&
      mobileTagPickerPortalContainer != null ? (
        <MobileBottomSheetPortal
          portalContainer={mobileTagPickerPortalContainer}
          isOpen={isTagPickerSidebarOpen}
          keepAlive
          ariaLabel="Tags"
          panelHeight="74vh"
          contentVariant="content"
          bodyPadding="none"
          // The picker's list scrolls. A scrolling sheet would let it render every tag.
          scrollable={false}
          onClose={viewLogic.closeTagPickerForMobileSidebar}
        >
          {mobileTagPickerContent}
        </MobileBottomSheetPortal>
      ) : null}
      {(isSidebarMenuOpen || hasMountedSidebarMenuOverlay) &&
        canOpenAccountMenuPopup &&
        sidebarMenuButtonElement != null && (
          <SidebarAccountMenuPopup
            accountMenu={props.uiCapabilities.accountMenu}
            isOpen={isSidebarMenuOpen}
            targetElement={sidebarMenuButtonElement}
            mode={state.mode}
            useTabletActionRibbon={useTabletActionRibbon}
            triggerPosition={triggerPosition}
            viewLogic={viewLogic}
            currentThemePreference={currentThemePreference}
            featurebaseJwtToken={user?.featurebaseJwtToken}
            helpTheme={colorTheme}
            globalLogic={props.globalLogic}
          />
        )}
      {state.isTagPickerOpen &&
        !useMobileActionBarLayout &&
        (state.tagPickerTargetElement ??
          (state.mode === "ribbon" ? ribbonAddTagsElement : null)) && (
          <SidebarTagPicker
            tagPickerProps={props}
            contentIds={currentContentEntity ? [currentContentEntity.id] : []}
            contentEntityId={currentContentEntity?.id}
            targetElement={
              state.tagPickerTargetElement ??
              (state.mode === "ribbon" ? ribbonAddTagsElement : null)
            }
            mode={state.mode}
            ribbonRef={ribbonRef}
            logic={logic}
            globalLogic={globalLogic}
          />
        )}
      {state.isAutoTaggingManagerOpen ? (
        <Suspense fallback={null}>
          <AutoTaggingManagerOverlay
            isOpen
            renderAsBottomSheet={useMobileActionBarLayout}
            renderTagPicker={TagPicker}
            onClose={logic.closeAutoTaggingManager}
          />
        </Suspense>
      ) : null}
    </>
  );
};
