import { Badge } from "@/features/core/ui/coss/badge";
import { Card, CardPanel } from "@/features/core/ui/coss/card";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { Link } from "react-router-dom";
import type { FC, ReactNode } from "react";
import { Navigate, useParams } from "react-router-dom";
import { ToolLayout } from "./components/layout";
import { toolPages } from "../utils/pages";
import type { ToolPageConfig } from "../types";
import { SEOMeta } from "@/features/core/ui/website-seo";
import {
  createBreadcrumbSchema,
  createItemListSchema,
} from "@/features/core/utils/website/seo-schemas";
import {
  getCanonicalWebsiteUrl,
  SHARED_OG_IMAGE_URLS,
} from "@/features/core/utils/website/site-config";
import {
  StaticContentTypePill,
  type ContentTypePillConfig,
} from "@/features/core/ui/components/supported-content-pills";
import { GlobeIcon } from "@/features/icons/ui";

type ToolOverviewContentType = "pdf" | "web" | "youtube" | "kindle" | "x-posts";
type DynamicToolRenderer = (pageConfig: ToolPageConfig) => ReactNode;
const TOOL_OVERVIEW_CONTENT_TYPE_PILLS: Record<
  ToolOverviewContentType,
  ContentTypePillConfig
> = {
  pdf: {
    label: "PDFs",
    icon: "adobePDF",
    originalImage: true,
  },
  web: {
    label: "Websites",
    icon: GlobeIcon,
  },
  youtube: {
    label: "Videos",
    icon: "youtubeLogo",
    originalImage: true,
  },
  kindle: {
    label: "Kindle",
    icon: "kindle",
    originalImage: true,
  },
  "x-posts": {
    label: "X posts",
    icon: "twitterLogo",
    originalImage: true,
  },
};
const getToolTitle = (config: ToolPageConfig) => config.title.en ?? "";
const getToolDescription = (config: ToolPageConfig) =>
  config.description.en ?? "";
const getToolStatus = (config: ToolPageConfig) => config.status ?? "active";
const getLatestToolUpdatedAt = (pages: ToolPageConfig[]) =>
  pages
    .map((page) => page.updatedAt)
    .filter((updatedAt): updatedAt is string => Boolean(updatedAt))
    .sort()
    .at(-1);
const sortToolPagesByStatus = (pages: ToolPageConfig[]) =>
  [...pages].sort((firstPage, secondPage) => {
    const firstPageIsSoon = getToolStatus(firstPage) === "soon";
    const secondPageIsSoon = getToolStatus(secondPage) === "soon";
    if (firstPageIsSoon === secondPageIsSoon) {
      return 0;
    }
    return firstPageIsSoon ? 1 : -1;
  });
const getToolOverviewContentType = (
  config: ToolPageConfig,
): ToolOverviewContentType | null => {
  if (
    config.toolType === "youtube" ||
    config.toolType === "pdf" ||
    config.toolType === "web" ||
    config.toolType === "kindle" ||
    config.toolType === "x-posts"
  ) {
    return config.toolType;
  }
  if (config.toolType === "youtube-rss") {
    return "youtube";
  }
  if (config.slug.startsWith("pdf-")) {
    return "pdf";
  }
  return null;
};
export const DynamicToolPageBase: FC<{
  pdfUrlForm: ReactNode;
  renderTool: DynamicToolRenderer;
}> = ({ pdfUrlForm, renderTool }) => {
  const { slug } = useParams<{
    slug: string;
  }>();
  const pageConfig = toolPages.find((p) => p.slug === slug);
  if (!pageConfig) {
    return <div>Tool not found</div>;
  }
  if (getToolStatus(pageConfig) !== "active") {
    return <Navigate to="/tools" replace />;
  }
  return (
    <ToolLayout config={pageConfig} lang="en" pdfUrlForm={pdfUrlForm}>
      {renderTool(pageConfig)}
    </ToolLayout>
  );
};
export const ToolsOverviewPage: FC = () => {
  const overviewPages = sortToolPagesByStatus(toolPages);
  const activePages = toolPages.filter(
    (page) => getToolStatus(page) === "active",
  );
  const modifiedDate = getLatestToolUpdatedAt(activePages);
  const description =
    "Free Memex tools for YouTube transcripts, summaries, timestamped notes, Kindle highlight exports, PDF workflows, and web research exports.";
  return (
    <main className="px-4">
      <SEOMeta
        title="Free YouTube, PDF, Kindle and Web Research Tools | Memex"
        description={description}
        canonicalUrl={getCanonicalWebsiteUrl("/tools")}
        ogImage={SHARED_OG_IMAGE_URLS.tools}
        modifiedDate={modifiedDate}
        structuredData={[
          createItemListSchema({
            name: "Free Memex Tools",
            description,
            path: "/tools/",
            dateModified: modifiedDate,
            items: activePages.map((page) => ({
              name: getToolTitle(page),
              description: getToolDescription(page),
              path: `/tools/${page.slug}/`,
            })),
          }),
          createBreadcrumbSchema([
            {
              name: "Home",
              path: "/",
            },
            {
              name: "Free Tools",
              path: "/tools/",
            },
          ]),
        ]}
      />
      <div className="mx-auto mt-32 mb-24 max-w-280">
        <header className="mb-12 max-w-190">
          <h1 className="font-heading text-4xl font-semibold text-foreground sm:text-6xl">
            Free Tools
          </h1>
        </header>
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          {overviewPages.map((page) => {
            const status = getToolStatus(page);
            const contentType = getToolOverviewContentType(page);
            const contentTypePill = contentType
              ? TOOL_OVERVIEW_CONTENT_TYPE_PILLS[contentType]
              : null;
            const content = (
              <CardPanel>
                <div
                  className={cn(
                    "flex flex-col gap-6",
                    status === "soon" && "opacity-72",
                  )}
                >
                  {contentTypePill ? (
                    <div className="flex flex-wrap gap-2">
                      <StaticContentTypePill {...contentTypePill} />
                    </div>
                  ) : null}
                  <div className="flex flex-col gap-3">
                    <h2 className="font-heading text-2xl font-semibold text-foreground">
                      {getToolTitle(page)}
                    </h2>
                    <p className="text-muted-foreground">
                      {getToolDescription(page)}
                    </p>
                  </div>
                </div>
              </CardPanel>
            );
            return status === "active" ? (
              <Card
                key={page.slug}
                render={<Link to={`/tools/${page.slug}/`} />}
                className="min-h-59 min-w-0"
              >
                {content}
              </Card>
            ) : (
              <Card key={page.slug} className="min-h-59 min-w-0">
                <Badge variant="outline" className="absolute top-5 right-5">
                  Soon
                </Badge>
                {content}
              </Card>
            );
          })}
        </div>
      </div>
    </main>
  );
};
