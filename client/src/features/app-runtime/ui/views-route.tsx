import { ShareDisplayNameGateOverlay } from "@/features/app-runtime/ui/share-display-name-gate";
import { ViewsRoute } from "@/features/views/ui";
import type { ViewsRouteProps } from "@/features/views/types";

export function AppViewsRoute(props: ViewsRouteProps) {
  return (
    <ViewsRoute
      {...props}
      ShareDisplayNameGateOverlay={ShareDisplayNameGateOverlay}
    />
  );
}
