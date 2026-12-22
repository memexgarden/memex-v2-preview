import { lazy } from "react";

export const ContentViewerLoadingShell = lazy(() =>
  import("@/features/content-viewer/ui/loading-shell").then((m) => ({
    default: m.ContentViewerLoadingShell,
  })),
);
export const ContentViewerPage = lazy(() =>
  import("@/features/app-runtime/ui/content-viewer-page").then((m) => ({
    default: m.AppContentViewerPage,
  })),
);
