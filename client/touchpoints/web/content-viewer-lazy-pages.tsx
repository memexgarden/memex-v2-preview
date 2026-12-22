import { lazy } from "react";

export const ContentViewerLoadingShell = lazy(() =>
  import("@/features/content-viewer/ui/loading-shell").then((m) => ({
    default: m.ContentViewerLoadingShell,
  })),
);
export const ContentViewerPage = lazy(() =>
  import("@/features/content-viewer/ui/page").then((m) => ({
    default: m.ContentViewerPage,
  })),
);
