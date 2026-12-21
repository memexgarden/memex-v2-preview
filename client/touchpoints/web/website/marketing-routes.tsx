import { Suspense, lazy, type FC, type ReactNode } from 'react'
import { Navigate, Outlet, Route, Routes } from 'react-router-dom'
import { ScrollToTop } from '../features/navigation/ui/scroll-to-top'
import {
    LandingPageChrome,
    WebsiteFooter,
} from './features/landing-page-chrome/ui'
import { WEBSITE_ROUTE_REDIRECTS } from './client-route-entry'
import { LandingPage } from './features/landing-page/ui'
export { MarketingProviders } from './marketing-providers'

const DynamicComparisonPage = lazy(() =>
    import('./features/comparison/ui/dynamic-page').then((m) => ({
        default: m.DynamicComparisonPage,
    })),
)
const DynamicDirectComparisonPage = lazy(() =>
    import('./features/direct-comparison/ui').then((m) => ({
        default: m.DynamicDirectComparisonPage,
    })),
)
const PrivacyPage = lazy(() =>
    import('./features/legal/ui/privacy').then((m) => ({
        default: m.PrivacyPage,
    })),
)
const TermsPage = lazy(() =>
    import('./features/legal/ui/terms').then((m) => ({
        default: m.TermsPage,
    })),
)
const BlogPostPage = lazy(() =>
    import('./features/blog/composition').then((m) => ({
        default: m.BlogPostRoute,
    })),
)
const DynamicToolPage = lazy(() =>
    import('./features/tools/ui/ssr').then((m) => ({
        default: m.DynamicToolPage,
    })),
)
const ToolsOverviewPage = lazy(() =>
    import('./features/tools/ui').then((m) => ({
        default: m.ToolsOverviewPage,
    })),
)
const HighlightAnimatorTool = lazy(() =>
    import('./features/highlight-animator/ui').then((m) => ({
        default: m.HighlightAnimatorTool,
    })),
)
const SkillDetailPage = lazy(() =>
    import('./features/skills/ui').then((m) => ({
        default: m.SkillDetailPage,
    })),
)
const SkillsOverviewPage = lazy(() =>
    import('./features/skills/ui').then((m) => ({
        default: m.SkillsOverviewPage,
    })),
)
const IosPreviewPage = lazy(() => import('./features/ios-preview/ui'))

const LazyRoute: FC<{ children: ReactNode }> = ({ children }) => (
    <Suspense fallback={null}>{children}</Suspense>
)

const PublicWebsiteLayout: FC = () => (
    <LandingPageChrome heroHeaderVisible suppressLegacyLandingPageChrome>
        <LazyRoute>
            <Outlet />
        </LazyRoute>
        <WebsiteFooter />
    </LandingPageChrome>
)

const SkillsOverviewRoute: FC = () => (
    <LandingPageChrome heroHeaderVisible suppressLegacyLandingPageChrome>
        <LazyRoute>
            <SkillsOverviewPage />
        </LazyRoute>
        <WebsiteFooter />
    </LandingPageChrome>
)

const SkillDetailRoute: FC = () => (
    <LandingPageChrome heroHeaderVisible suppressLegacyLandingPageChrome>
        <LazyRoute>
            <SkillDetailPage />
        </LazyRoute>
        <WebsiteFooter />
    </LandingPageChrome>
)

export const MarketingRouteTree: FC = () => (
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
            <Route path="/" element={<LandingPage />} />
            <Route
                path="/compare/:slug"
                element={
                    <LazyRoute>
                        <DynamicDirectComparisonPage
                            renderPageChrome={(page) => (
                                <LandingPageChrome suppressTopPadding>
                                    {page}
                                </LandingPageChrome>
                            )}
                        />
                    </LazyRoute>
                }
            />
            <Route path="/skills" element={<SkillsOverviewRoute />} />
            <Route path="/skills/:skillId" element={<SkillDetailRoute />} />
            <Route element={<PublicWebsiteLayout />}>
                <Route path="/privacy" element={<PrivacyPage />} />
                <Route path="/terms" element={<TermsPage />} />
                <Route path="/blog/:slug" element={<BlogPostPage />} />
                <Route path="/tools" element={<ToolsOverviewPage />} />
                <Route
                    path="/tools/highlight-animator"
                    element={<HighlightAnimatorTool />}
                />
                <Route path="/tools/:slug" element={<DynamicToolPage />} />
                <Route path="/:slug" element={<DynamicComparisonPage />} />
            </Route>
            <Route
                path="/iospreview"
                element={
                    <LazyRoute>
                        <IosPreviewPage />
                    </LazyRoute>
                }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
    </>
)
