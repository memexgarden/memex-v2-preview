import { useOverlay } from "@/features/core/ui/components/overlay";
import { useFullScreenOverlayContext } from "@/features/global-ui-state/ui/full-screen-overlay";
import { FullScreenOverlayFrame } from "@/features/global-ui-state/ui/full-screen-overlay/frame";
import { useFullScreenOverlayState } from "@/features/global-ui-state/ui/full-screen-overlay/use-full-screen-overlay-state";
import { useUIContext } from "@/ui-scripts/context-provider";
import { useUICapabilities } from "@/ui-scripts/ui-capabilities";
import DashboardMobileSheet from "../dashboard-mobile-sheet";

/** Also hosts the overlays of the mobile sidebar view, which has no dashboard page. */
export const DashboardFullScreenOverlayHost = (props: {
  isMobilePhone: boolean;
}) => {
  const uiContext = useUIContext();
  const { fullScreenOverlayRegistry } = useUICapabilities().inPageUi;
  const overlay = useFullScreenOverlayState(
    uiContext.globalLogic.fullScreenOverlayStore,
  );

  const dialogOverlay1Context = useFullScreenOverlayContext();
  const isBottomSheet =
    props.isMobilePhone && overlay?.type === "ai-subscription-setup";
  const dialogOverlay1 = useOverlay({
    kind: "dialog",
    portalToDocumentBody: overlay?.portalContainer === "document-body",
    isOpen: overlay != null && !(overlay?.closing ?? false) && !isBottomSheet,
    onClose: dialogOverlay1Context.globalLogic.hideFullScreenOverlay,
    shouldClose: () => (overlay?.dismissible ?? true) && (() => true)(),
    closeOnClickOutside:
      (overlay?.dismissible ?? true) && !(overlay?.isClickThrough ?? false),
    closeOnFocusOut: false,
    restoreFocus: !(overlay?.isClickThrough ?? false),
    disableOverlayRegistration: !(overlay?.dismissible ?? true),
    portalContainer:
      overlay?.portalContainer === "document-body"
        ? undefined
        : dialogOverlay1Context.shadowRoot,
    documentSurface: undefined,
    zIndex: undefined,
  });
  const DialogOverlay1Content = fullScreenOverlayRegistry[overlay?.type ?? ""];
  if (overlay && isBottomSheet) {
    if (overlay.closing) return null;
    return (
      <DashboardMobileSheet
        isOpen
        ariaLabel={"Memex dialog"}
        portalContainer={
          overlay.portalContainer === "document-body"
            ? undefined
            : dialogOverlay1Context.shadowRoot
        }
        bodyPadding="none"
        onClose={dialogOverlay1Context.globalLogic.hideFullScreenOverlay}
        shouldClose={() => overlay.dismissible ?? true}
      >
        {DialogOverlay1Content ? (
          <DialogOverlay1Content {...overlay.props} isMobile />
        ) : null}
      </DashboardMobileSheet>
    );
  }
  return overlay ? (
    <FullScreenOverlayFrame
      overlay={overlay}
      binding={dialogOverlay1}
      content={DialogOverlay1Content}
      modal={dialogOverlay1.modal}
    />
  ) : null;
};
