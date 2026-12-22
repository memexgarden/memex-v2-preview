import { useEffect } from "react";
import type { SidebarLogicDependencies } from "./logic-state";
import type { Mode, SidebarLogic } from "./sidebar-logic";
import type { SidebarViewPlugin } from "./sidebar-view-plugin";

export const useCancelPageDeleteOnEscape = ({
  logic,
  showDeletePageConfirmation,
}: {
  logic: SidebarLogic;
  showDeletePageConfirmation: boolean;
}) => {
  // Effect: document "keydown" listener that cancels the page delete on Escape while its confirmation shows.
  useEffect(() => {
    if (!showDeletePageConfirmation) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        logic.cancelPageDelete();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [logic, showDeletePageConfirmation]);
};

export const useSidebarOverlayEscapeRegistration = ({
  mode,
  shouldPreventReaderSidebarEscapeClose,
  shouldUsePhoneShell,
  globalLogic,
  viewLogic,
  sidebarOverlayId,
}: {
  mode: Mode;
  shouldPreventReaderSidebarEscapeClose: boolean;
  shouldUsePhoneShell: boolean;
  globalLogic: SidebarLogicDependencies["globalLogic"];
  viewLogic: SidebarViewPlugin;
  sidebarOverlayId: string;
}) => {
  // Register sidebars with the shared Escape stack so active editors and
  // higher-priority overlays keep first claim on the key. On a phone the
  // route and tag picker sheets register themselves; a second entry for the
  // sidebar would sit above them, and the sheets would ignore taps outside,
  // swipes and Escape.
  // Effect: registration in the global overlay Escape stack while the sidebar is open.
  useEffect(() => {
    if (
      mode === "sidebar" &&
      !shouldPreventReaderSidebarEscapeClose &&
      !shouldUsePhoneShell
    ) {
      const id = sidebarOverlayId;
      globalLogic.registerOverlay({
        id,
        close: viewLogic.closeSidebarOverlay,
      });
      return () => {
        globalLogic.unregisterOverlay(id);
      };
    }
  }, [
    mode,
    shouldPreventReaderSidebarEscapeClose,
    shouldUsePhoneShell,
    globalLogic,
    viewLogic,
    sidebarOverlayId,
  ]);
};
