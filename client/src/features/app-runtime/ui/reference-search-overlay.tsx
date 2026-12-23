import { ContextSidebarShell } from "@/features/core/ui/components/context-sidebar";
import { UnifiedAskSearchSurfaceFrame } from "@/features/core/ui/components/shared-composer/unified-ask-search-surface-frame";
import { ReferenceSearchOverlaySurface } from "@/features/search/ui/reference-search-overlay";
import type { ReferenceSearchOverlaySurfaceProps } from "@/features/search/ui/reference-search-overlay/types";

export const AppReferenceSearchOverlaySurface = (
  props: ReferenceSearchOverlaySurfaceProps,
) => (
  <ReferenceSearchOverlaySurface
    {...props}
    ContextSidebarShell={ContextSidebarShell}
    UnifiedAskSearchSurfaceFrame={UnifiedAskSearchSurfaceFrame}
  />
);
