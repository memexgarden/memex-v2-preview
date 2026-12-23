import type { FC, ReactNode } from "react";
import { DynamicToolPageBase } from ".";
import { PdfToolLanding, PdfToolUrlForm } from "./components/pdf-tool-landing";
import { WebsiteToolLanding } from "./components/website-tool-landing";
import { YoutubeToolLanding } from "./components/youtube-tool-landing";
import { YoutubeRssFeedToolLanding } from "./components/youtube-rss-feed-tool-landing";
import { XPostsExportToolLanding } from "./components/x-posts-export-tool-landing";
import type { ToolPageConfig } from "../types";
import type { ToolPageDependencies } from "./tool-page-dependencies";

function renderEagerTool(
  pageConfig: ToolPageConfig,
  {
    loadWebPlatform,
    importPdfUrl,
    youtubeFeedResolver,
    KindleClippingsTool,
  }: ToolPageDependencies,
): ReactNode {
  switch (pageConfig.toolType) {
    case "pdf":
      return (
        <PdfToolLanding
          loadWebPlatform={loadWebPlatform}
          importPdfUrl={importPdfUrl}
        />
      );
    case "web":
      return <WebsiteToolLanding loadWebPlatform={loadWebPlatform} />;
    case "youtube":
      return (
        <YoutubeToolLanding
          mode={pageConfig.mode ?? "transcript"}
          loadWebPlatform={loadWebPlatform}
        />
      );
    case "youtube-rss":
      return <YoutubeRssFeedToolLanding resolver={youtubeFeedResolver} />;
    case "kindle":
      return <KindleClippingsTool />;
    case "x-posts":
      return <XPostsExportToolLanding />;
    default:
      return null;
  }
}

export const DynamicToolPage: FC<{ dependencies: ToolPageDependencies }> = ({
  dependencies,
}) => (
  <DynamicToolPageBase
    pdfUrlForm={
      <PdfToolUrlForm
        loadWebPlatform={dependencies.loadWebPlatform}
        importPdfUrl={dependencies.importPdfUrl}
        pdfLoadingScreen={dependencies.pdfLoadingScreen}
      />
    }
    renderTool={(pageConfig) => renderEagerTool(pageConfig, dependencies)}
  />
);
