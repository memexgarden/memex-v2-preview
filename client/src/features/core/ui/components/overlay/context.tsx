import { createContext, useContext, type ReactNode } from "react";
// oxlint-disable-next-line stack/page-imports -- OverlayEnvironmentProvider is core overlay infrastructure that disables Base UI style injection for host-page CSP; coss has no CSPProvider wrapper.
import { CSPProvider } from "@base-ui/react/csp-provider";
import { TooltipProvider } from "@/features/core/ui/coss/tooltip";
import type { OverlayEnvironmentAnchor } from "./environment";

export interface OverlayHandlers {
  registerOverlay: (id: string, close: () => void) => void;
  unregisterOverlay: (id: string) => void;
  getOverlayZIndex?: (id: string) => number;
  shouldHandleEscape?: () => boolean;
}

export const OverlayContext = createContext<OverlayHandlers | null>(null);

export function useOverlayHandlers(): OverlayHandlers | null {
  return useContext(OverlayContext);
}

export const OverlayHoverBoundaryContext = createContext<{
  registerHoverBoundary: (element: HTMLElement) => () => void;
} | null>(null);

/**
 * True inside a bottom sheet. Base UI gives no backdrop to a dialog that opens
 * from another popup, and a sheet does not dim itself, so the dialog must.
 */
export const BottomSheetContext = createContext(false);

/**
 * The node a React root or a portal renders into. Overlays below it resolve
 * their portal container and their surface (owned or injected) from it when
 * they open.
 */
const OverlayEnvironmentContext =
  createContext<OverlayEnvironmentAnchor | null>(null);

/**
 * Provides the overlay environment for everything below it. Mount it once per
 * React root, with the element the root renders into, and again inside each
 * portal into another document or shadow root, with the portal's target. It
 * also turns off the style elements of Base UI parts, which host-page CSP can
 * block, and holds the tooltip delay group: once one tooltip below it shows,
 * the next one opens at once.
 */
export function OverlayEnvironmentProvider({
  anchor,
  children,
}: {
  anchor: OverlayEnvironmentAnchor;
  children: ReactNode;
}) {
  return (
    <CSPProvider disableStyleElements>
      <OverlayEnvironmentContext.Provider value={anchor}>
        <TooltipProvider>{children}</TooltipProvider>
      </OverlayEnvironmentContext.Provider>
    </CSPProvider>
  );
}

/**
 * The anchor of the nearest OverlayEnvironmentProvider. Throws in a DOM when
 * there is none, because the portal container and the surface cannot be told
 * without it. Server rendering has no DOM and nothing to portal, so it gets
 * null there.
 */
export function useOverlayEnvironment(): OverlayEnvironmentAnchor | null {
  const anchor = useContext(OverlayEnvironmentContext);
  if (anchor == null && typeof document !== "undefined") {
    throw new Error(
      "useOverlay needs an OverlayEnvironmentProvider above it. Mount one where the React root is created, and inside each portal into another document or shadow root.",
    );
  }
  return anchor;
}
