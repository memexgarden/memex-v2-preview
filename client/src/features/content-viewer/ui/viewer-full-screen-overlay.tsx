import type { FC } from "react";
import { FullScreenOverlayFrame } from "@/features/global-ui-state/ui/full-screen-overlay/frame";
import { useFullScreenOverlayContext } from "@/features/global-ui-state/ui/full-screen-overlay";
import { useOverlay } from "@/features/core/ui/components/overlay";
import { useFullScreenOverlayState } from "@/features/global-ui-state/ui/full-screen-overlay/use-full-screen-overlay-state";
import type { FullScreenOverlayStore } from "@/features/global-ui-state/ui/full-screen-overlay/full-screen-overlay-store";
import { useUICapabilities } from "@/ui-scripts/ui-capabilities";

const ViewerFullScreenOverlayState: FC<{
  store: FullScreenOverlayStore;
}> = ({ store }) => {
  const fullScreenOverlay = useFullScreenOverlayState(store);
  const { fullScreenOverlayRegistry } = useUICapabilities().inPageUi;

  const dialogOverlay1Context = useFullScreenOverlayContext();
  const dialogOverlay1 = useOverlay({
    kind: "dialog",
    portalToDocumentBody:
      fullScreenOverlay?.portalContainer === "document-body",
    isOpen: fullScreenOverlay != null && !(fullScreenOverlay?.closing ?? false),
    onClose: dialogOverlay1Context.globalLogic.hideFullScreenOverlay,
    shouldClose: () =>
      (fullScreenOverlay?.dismissible ?? true) && (() => true)(),
    closeOnClickOutside:
      (fullScreenOverlay?.dismissible ?? true) &&
      !(fullScreenOverlay?.isClickThrough ?? false),
    closeOnFocusOut: false,
    restoreFocus: !(fullScreenOverlay?.isClickThrough ?? false),
    disableOverlayRegistration: !(fullScreenOverlay?.dismissible ?? true),
    portalContainer:
      fullScreenOverlay?.portalContainer === "document-body"
        ? undefined
        : dialogOverlay1Context.shadowRoot,
    documentSurface: undefined,
    zIndex: undefined,
  });
  const DialogOverlay1Content =
    fullScreenOverlayRegistry[fullScreenOverlay?.type ?? ""];
  return fullScreenOverlay ? (
    <FullScreenOverlayFrame
      overlay={fullScreenOverlay}
      binding={dialogOverlay1}
      content={DialogOverlay1Content}
      modal={dialogOverlay1.modal}
    />
  ) : null;
};

export const ViewerFullScreenOverlay: FC<{
  store?: FullScreenOverlayStore;
}> = ({ store }) => {
  if (!store) {
    return null;
  }

  return <ViewerFullScreenOverlayState store={store} />;
};
