import { useEffect, type RefObject } from "react";
import type { Mode, SidebarLogic } from "./sidebar-logic";
import type { SidebarViewPlugin } from "./sidebar-view-plugin";

export const useActivationIntroPointerMove = ({
  viewLogic,
  hasDismissedActivationIntro,
  shouldShowActivationIntro,
  triggerPosition,
  triggerSize,
  useMobileActionBarLayout,
}: {
  viewLogic: SidebarViewPlugin;
  hasDismissedActivationIntro: boolean;
  shouldShowActivationIntro: boolean;
  triggerPosition: "top" | "bottom";
  triggerSize: "small" | "medium" | "large";
  useMobileActionBarLayout: boolean;
}) => {
  // Effect: window "mousemove" listener that opens the ribbon when the pointer reaches the trigger corner while the activation intro shows.
  useEffect(() => {
    if (
      !shouldShowActivationIntro ||
      hasDismissedActivationIntro ||
      useMobileActionBarLayout
    ) {
      return;
    }

    const handlePointerMove = (event: MouseEvent) => {
      viewLogic.handleActivationIntroPointerMove(
        event,
        triggerSize,
        triggerPosition,
      );
    };

    window.addEventListener("mousemove", handlePointerMove);
    return () => {
      window.removeEventListener("mousemove", handlePointerMove);
    };
  }, [
    viewLogic,
    hasDismissedActivationIntro,
    shouldShowActivationIntro,
    triggerPosition,
    triggerSize,
    useMobileActionBarLayout,
  ]);
};

export const useRibbonOutsideMouseDown = ({
  logic,
  ribbonRef,
  isTagPickerOpen,
  mode,
  useMobileActionBarLayout,
}: {
  logic: SidebarLogic;
  ribbonRef: RefObject<HTMLDivElement | null>;
  isTagPickerOpen: boolean;
  mode: Mode;
  useMobileActionBarLayout: boolean;
}) => {
  // Effect: host document "mousedown" listener that closes the ribbon on a click outside it.
  useEffect(() => {
    if (mode !== "ribbon" || useMobileActionBarLayout) {
      return;
    }

    const handleMouseDownOutside = (event: MouseEvent) => {
      // The tag picker's Popover uses useOverlay for outside clicks.
      // Let it handle the click so the ribbon stays open when the
      // user clicks inside the picker.
      if (isTagPickerOpen) {
        return;
      }

      const ribbon = ribbonRef.current;
      if (ribbon == null) {
        return;
      }

      const path = event.composedPath?.() ?? [];
      const target = event.target as Node | null;

      const isInsideRibbon =
        (target instanceof Node && ribbon.contains(target)) ||
        path.some((node) => node instanceof Node && ribbon.contains(node));

      if (isInsideRibbon) {
        return;
      }

      const isInsideRibbonOverlay = path.some((node) => {
        if (!(node instanceof Element)) {
          return false;
        }

        return node.getAttribute?.("data-overlay-id") != null;
      });

      if (isInsideRibbonOverlay) {
        return;
      }

      logic.closeRibbonImmediately();
    };

    const rootNode = ribbonRef.current?.getRootNode();
    const documentToUse =
      rootNode instanceof ShadowRoot
        ? (rootNode.host?.ownerDocument ?? document)
        : document;

    documentToUse.addEventListener("mousedown", handleMouseDownOutside);
    return () => {
      documentToUse.removeEventListener("mousedown", handleMouseDownOutside);
    };
  }, [logic, ribbonRef, isTagPickerOpen, mode, useMobileActionBarLayout]);
};
