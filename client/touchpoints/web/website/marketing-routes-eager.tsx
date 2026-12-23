import { Suspense, type FC } from "react";
import { Navigate, Outlet, Route, Routes } from "react-router-dom";
import { ScrollToTop } from "@/features/core/ui/scroll-to-top";
import {
  LandingPageChrome,
  WebsiteFooter,
} from "@/features/landing-page/ui/chrome";
import { COMPARISON_PAGE_CONFIGS } from "./route-manifest";
import { WEBSITE_ROUTE_REDIRECTS } from "./client-route-entry";
import type { ComparisonPageConfig } from "@/features/comparison/types";
import { LandingPageRoute } from "./landing-page-route";
import { AppComparisonPage } from "@/features/app-runtime/ui/comparison-page";
import { DynamicDirectComparisonPage } from "@/features/direct-comparison/ui";
import { PrivacyPage } from "@/features/legal/ui/privacy";
import { TermsPage } from "@/features/legal/ui/terms";
import { BlogPostRoute } from "@/features/app-runtime/ui/blog-post-route";
import { ToolsOverviewPage } from "@/features/tools/ui";
import { ToolPageRoute } from "./tool-page-route";
import { HighlightAnimatorRoute } from "./highlight-animator-route";
import { SkillDetailPage, SkillsOverviewPage } from "@/features/skills/ui";
import IosPreviewPage from "@/features/ios-preview/ui";

// Match the browser's lazy route boundaries when hydrating pre-rendered pages.
const PublicWebsiteLayout: FC = () => (
  <LandingPageChrome heroHeaderVisible suppressLegacyLandingPageChrome>
    <Suspense fallback={null}>
      <Outlet />
    </Suspense>
    <WebsiteFooter />
  </LandingPageChrome>
);

const SkillsOverviewRoute: FC = () => (
  <LandingPageChrome heroHeaderVisible suppressLegacyLandingPageChrome>
    <Suspense fallback={null}>
      <SkillsOverviewPage />
    </Suspense>
    <WebsiteFooter />
  </LandingPageChrome>
);

const SkillDetailRoute: FC = () => (
  <LandingPageChrome heroHeaderVisible suppressLegacyLandingPageChrome>
    <Suspense fallback={null}>
      <SkillDetailPage />
    </Suspense>
    <WebsiteFooter />
  </LandingPageChrome>
);

export const EagerMarketingRouteTree: FC = () => (
  <>
    <ScrollToTop />
    <Routes>
      {WEBSITE_ROUTE_REDIRECTS.map((redirect) => (
        <Route
          key={redirect.from}
          path={redirect.from}
          element={<Navigate to={redirect.to} replace />}
        />
      ))}
      <Route path="/" element={<LandingPageRoute />} />
      <Route
        path="/compare/:slug"
        element={
          <DynamicDirectComparisonPage
            renderPageChrome={(page) => (
              <LandingPageChrome suppressTopPadding>{page}</LandingPageChrome>
            )}
          />
        }
      />
      <Route path="/skills" element={<SkillsOverviewRoute />} />
      <Route path="/skills/:skillId" element={<SkillDetailRoute />} />
      <Route element={<PublicWebsiteLayout />}>
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route path="/blog/:slug" element={<BlogPostRoute />} />
        <Route path="/tools" element={<ToolsOverviewPage />} />
        <Route
          path="/tools/highlight-animator"
          element={<HighlightAnimatorRoute />}
        />
        <Route path="/tools/:slug" element={<ToolPageRoute />} />
        {COMPARISON_PAGE_CONFIGS.map((page) => (
          <Route
            key={page.slug}
            path={`/${page.slug}`}
            element={
              <AppComparisonPage config={page as ComparisonPageConfig} />
            }
          />
        ))}
      </Route>
      <Route
        path="/iospreview"
        element={
          <Suspense fallback={null}>
            <IosPreviewPage />
          </Suspense>
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  </>
);
