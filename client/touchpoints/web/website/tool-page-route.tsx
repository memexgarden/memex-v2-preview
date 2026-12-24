import type { FC } from "react";
import { FullPageLoadingFallback } from "@/features/auth/ui/full-page-loading";
import { createYoutubeFeedResolver } from "@/features/core/live/create-youtube-feed-resolver";
import { WebsiteKindleClippingsToolLanding } from "@/features/kindle-clippings/ui/website-tool-landing";
import { DynamicToolPage } from "@/features/tools/ui/ssr";
import type { ToolPageDependencies } from "@/features/tools/ui/tool-page-dependencies";

const dependencies: ToolPageDependencies = {
  // The web platform and the importer load only when a tool saves content.
  loadWebPlatform: async () => {
    const { setupWebPlatformContext } = await import("../web-platform-setup");
    return setupWebPlatformContext({ disableExtensionAuthSync: true });
  },
  importPdfUrl: async (params) => {
    const { importUrlToLibrary } =
      await import("@/features/content-viewer/utils/import-url-to-library");
    return importUrlToLibrary({ ...params, forcePdf: true });
  },
  youtubeFeedResolver: createYoutubeFeedResolver(),
  KindleClippingsTool: WebsiteKindleClippingsToolLanding,
  pdfLoadingScreen: <FullPageLoadingFallback label="Loading PDF" />,
};

export const ToolPageRoute: FC = () => (
  <DynamicToolPage dependencies={dependencies} />
);
