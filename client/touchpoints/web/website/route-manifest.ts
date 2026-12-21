import pagesData from './features/comparison/pages.json'
import { directComparisonPages } from './features/direct-comparison/pages'
import toolsData from './features/tools/content.json'
import type { ComparisonPageConfig } from './features/comparison/types'
import type { DirectComparisonPageConfig } from './features/direct-comparison/types'
import type { ToolPageConfig } from './features/tools/types'
import { getCanonicalWebsiteUrl, getWebsiteUrl } from './site-config'
import { ALL_SKILL_IDS } from './features/skills/skill-ids'
export { WEBSITE_ROUTE_REDIRECTS } from './client-route-entry'

export type WebsiteRouteChangeFreq = 'daily' | 'weekly' | 'monthly'
export type WebsiteRouteSurface = 'public' | 'app'
export type WebsiteRouteRenderStrategy = 'prerender' | 'runtime-ssr'

export const FALLBACK_SHELL_ROUTE = '/_app-shell'

export interface WebsiteRouteManifestEntry {
    path: string
    canonicalUrl: string
    indexable: boolean
    priority: '1.0' | '0.9' | '0.7' | '0.5'
    changefreq: WebsiteRouteChangeFreq
    surface: WebsiteRouteSurface
    renderStrategy: WebsiteRouteRenderStrategy
    lastmodSources: string[]
    lastmod?: string
    buildOutputPath?: string
}

const COMPARISON_LASTMOD_SOURCE =
    'client/touchpoints/web/website/features/comparison/pages.json'
const DIRECT_COMPARISON_LASTMOD_SOURCE =
    'client/touchpoints/web/website/features/direct-comparison/pages'
const TOOL_LASTMOD_SOURCE =
    'client/touchpoints/web/website/features/tools/content.json'
const SKILL_LASTMOD_SOURCE =
    'client/touchpoints/web/website/features/skills/library'

export const COMPARISON_PAGE_CONFIGS = pagesData.pages as ComparisonPageConfig[]
export const DIRECT_COMPARISON_PAGE_CONFIGS =
    directComparisonPages as DirectComparisonPageConfig[]
export const TOOL_PAGE_CONFIGS = toolsData.pages as ToolPageConfig[]
export const ACTIVE_TOOL_PAGE_CONFIGS = TOOL_PAGE_CONFIGS.filter(
    (page) => (page.status ?? 'active') === 'active',
)

const getLatestToolUpdatedAt = () =>
    ACTIVE_TOOL_PAGE_CONFIGS.map((page) => page.updatedAt)
        .filter((updatedAt): updatedAt is string => Boolean(updatedAt))
        .sort()
        .at(-1)

export const MARKETING_STATIC_ROUTE_MANIFEST: WebsiteRouteManifestEntry[] = [
    {
        path: '/',
        canonicalUrl: getWebsiteUrl('/'),
        indexable: true,
        priority: '1.0',
        changefreq: 'daily',
        surface: 'public',
        renderStrategy: 'prerender',
        lastmodSources: [
            'client/touchpoints/web/index.html',
            'client/touchpoints/web/website/marketing-routes-eager.tsx',
            'client/touchpoints/web/website/features/landing-page/ui/index.tsx',
            'client/touchpoints/web/website/features/landing-page/ui/content.ts',
            'client/touchpoints/web/website/features/landing-page/ui/logic.ts',
        ],
    },
    {
        path: '/tools',
        canonicalUrl: getCanonicalWebsiteUrl('/tools'),
        indexable: true,
        priority: '0.7',
        changefreq: 'weekly',
        surface: 'public',
        renderStrategy: 'prerender',
        lastmodSources: [TOOL_LASTMOD_SOURCE],
        lastmod: getLatestToolUpdatedAt(),
    },
    {
        path: '/privacy',
        canonicalUrl: getWebsiteUrl('/privacy'),
        indexable: true,
        priority: '0.5',
        changefreq: 'monthly',
        surface: 'public',
        renderStrategy: 'prerender',
        lastmodSources: [
            'client/touchpoints/web/website/features/legal/ui/privacy.tsx',
        ],
    },
    {
        path: '/terms',
        canonicalUrl: getWebsiteUrl('/terms'),
        indexable: true,
        priority: '0.5',
        changefreq: 'monthly',
        surface: 'public',
        renderStrategy: 'prerender',
        lastmodSources: [
            'client/touchpoints/web/website/features/legal/ui/terms.tsx',
        ],
    },
    {
        path: '/iospreview',
        canonicalUrl: getWebsiteUrl('/iospreview'),
        indexable: false,
        priority: '0.5',
        changefreq: 'monthly',
        surface: 'public',
        renderStrategy: 'prerender',
        lastmodSources: [
            'client/touchpoints/web/website/features/ios-preview/ui/index.tsx',
        ],
    },
]

export const COMPARISON_ROUTE_MANIFEST: WebsiteRouteManifestEntry[] =
    COMPARISON_PAGE_CONFIGS.map((page) => ({
        path: `/${page.slug}`,
        canonicalUrl: getWebsiteUrl(`/${page.slug}`),
        indexable: true,
        priority: '0.7',
        changefreq: 'weekly',
        surface: 'public',
        renderStrategy: 'prerender',
        lastmodSources: [COMPARISON_LASTMOD_SOURCE],
    }))

export const DIRECT_COMPARISON_ROUTE_MANIFEST: WebsiteRouteManifestEntry[] =
    DIRECT_COMPARISON_PAGE_CONFIGS.map((page) => ({
        path: `/compare/${page.slug}`,
        canonicalUrl: getWebsiteUrl(`/compare/${page.slug}`),
        indexable: true,
        priority: '0.7',
        changefreq: 'weekly',
        surface: 'public',
        renderStrategy: 'prerender',
        lastmodSources: [DIRECT_COMPARISON_LASTMOD_SOURCE],
    }))

export const TOOL_ROUTE_MANIFEST: WebsiteRouteManifestEntry[] =
    ACTIVE_TOOL_PAGE_CONFIGS.map((page) => ({
        path: `/tools/${page.slug}`,
        canonicalUrl: getCanonicalWebsiteUrl(`/tools/${page.slug}`),
        indexable: true,
        priority: '0.7',
        changefreq: 'weekly',
        surface: 'public',
        renderStrategy: 'prerender',
        lastmodSources: [TOOL_LASTMOD_SOURCE],
        lastmod: page.updatedAt,
    }))

export const SKILL_ROUTE_MANIFEST: WebsiteRouteManifestEntry[] = [
    {
        path: '/skills',
        canonicalUrl: getWebsiteUrl('/skills'),
        indexable: true,
        priority: '0.7',
        changefreq: 'weekly',
        surface: 'public',
        renderStrategy: 'prerender',
        lastmodSources: [SKILL_LASTMOD_SOURCE],
    },
    ...ALL_SKILL_IDS.map((skillId) => ({
        path: `/skills/${skillId}`,
        canonicalUrl: getWebsiteUrl(`/skills/${skillId}`),
        indexable: true,
        priority: '0.5' as const,
        changefreq: 'weekly' as const,
        surface: 'public' as const,
        renderStrategy: 'prerender' as const,
        lastmodSources: [SKILL_LASTMOD_SOURCE],
    })),
]

export const APP_SURFACE_ROUTE_MANIFEST: WebsiteRouteManifestEntry[] = [
    {
        path: '/upgradeSuccessful',
        canonicalUrl: getWebsiteUrl('/upgradeSuccessful'),
        indexable: false,
        priority: '0.5',
        changefreq: 'monthly',
        surface: 'app',
        renderStrategy: 'runtime-ssr',
        lastmodSources: [
            'client/touchpoints/web/features/entitlements/ui/upgrade-success.tsx',
        ],
    },
    {
        path: '/components',
        canonicalUrl: getWebsiteUrl('/components'),
        indexable: false,
        priority: '0.5',
        changefreq: 'weekly',
        surface: 'app',
        renderStrategy: 'runtime-ssr',
        lastmodSources: [
            'client/touchpoints/web/app-routes.tsx',
            'client/src/features/component-library/ui/component-library-page.tsx',
        ],
    },
    {
        path: '/dashboard',
        canonicalUrl: getWebsiteUrl('/dashboard'),
        indexable: false,
        priority: '0.5',
        changefreq: 'weekly',
        surface: 'app',
        renderStrategy: 'runtime-ssr',
        lastmodSources: [
            'client/touchpoints/web/app-routes.tsx',
            'client/src/features/dashboard/ui/index.tsx',
        ],
    },
    ...[
        '/dashboard/search',
        '/dashboard/ask',
        '/search',
        '/ask',
        '/note',
        '/views',
        '/read',
        '/summarize',
        '/transcribe',
    ].map((path) => ({
        path,
        canonicalUrl: getWebsiteUrl(path),
        indexable: false,
        priority: '0.5' as const,
        changefreq: 'weekly' as const,
        surface: 'app' as const,
        renderStrategy: 'runtime-ssr' as const,
        lastmodSources: [
            'client/touchpoints/web/app-routes.tsx',
            'client/src/features/dashboard/ui/index.tsx',
        ],
    })),
    {
        path: '/invite',
        canonicalUrl: getWebsiteUrl('/invite'),
        indexable: false,
        priority: '0.5',
        changefreq: 'weekly',
        surface: 'app',
        renderStrategy: 'runtime-ssr',
        lastmodSources: [
            'client/touchpoints/web/app-routes.tsx',
            'client/src/features/sharing/ui/shared-invite-route.tsx',
        ],
    },
    {
        path: '/checkout',
        canonicalUrl: getWebsiteUrl('/checkout'),
        indexable: false,
        priority: '0.5',
        changefreq: 'weekly',
        surface: 'app',
        renderStrategy: 'runtime-ssr',
        lastmodSources: [
            'client/touchpoints/web/app-routes.tsx',
            'client/touchpoints/web/features/entitlements/ui/checkout-route/index.tsx',
        ],
    },
    {
        path: '/auth',
        canonicalUrl: getWebsiteUrl('/auth'),
        indexable: false,
        priority: '0.5',
        changefreq: 'weekly',
        surface: 'app',
        renderStrategy: 'runtime-ssr',
        lastmodSources: [
            'client/touchpoints/web/app-routes.tsx',
            'client/src/features/auth/ui/auth-page.tsx',
        ],
    },
    {
        path: '/auth/extension-pairing',
        canonicalUrl: getWebsiteUrl('/auth/extension-pairing'),
        indexable: false,
        priority: '0.5',
        changefreq: 'weekly',
        surface: 'app',
        renderStrategy: 'runtime-ssr',
        lastmodSources: [
            'client/src/features/self-hosting/web/extension-pairing-page.tsx',
        ],
    },
    {
        path: '/mobile-content-script-bridge',
        canonicalUrl: getWebsiteUrl('/mobile-content-script-bridge'),
        indexable: false,
        priority: '0.5',
        changefreq: 'weekly',
        surface: 'app',
        renderStrategy: 'runtime-ssr',
        lastmodSources: [
            'client/touchpoints/web/app-routes.tsx',
            'client/touchpoints/web/website/mobile-content-script-bridge.tsx',
        ],
    },
    {
        path: '/get-started',
        canonicalUrl: getWebsiteUrl('/get-started'),
        indexable: false,
        priority: '0.5',
        changefreq: 'weekly',
        surface: 'app',
        renderStrategy: 'runtime-ssr',
        lastmodSources: [
            'client/touchpoints/web/app-routes.tsx',
            'client/touchpoints/web/features/get-started/ui/index.tsx',
        ],
    },
    {
        path: '/onboarding',
        canonicalUrl: getWebsiteUrl('/onboarding'),
        indexable: false,
        priority: '0.5',
        changefreq: 'weekly',
        surface: 'app',
        renderStrategy: 'runtime-ssr',
        lastmodSources: [
            'client/touchpoints/web/app-routes.tsx',
            'client/touchpoints/web/features/get-started/ui/index.tsx',
        ],
    },
    {
        path: '/login',
        canonicalUrl: getWebsiteUrl('/login'),
        indexable: false,
        priority: '0.5',
        changefreq: 'weekly',
        surface: 'app',
        renderStrategy: 'runtime-ssr',
        lastmodSources: [
            'client/touchpoints/web/app-routes.tsx',
            'client/src/features/auth/ui/auth-page.tsx',
        ],
    },
    {
        path: '/migrate',
        canonicalUrl: getWebsiteUrl('/migrate'),
        indexable: false,
        priority: '0.5',
        changefreq: 'weekly',
        surface: 'app',
        renderStrategy: 'runtime-ssr',
        lastmodSources: [
            'client/touchpoints/web/app-routes.tsx',
            'client/src/features/user-data-migration/ui/index.tsx',
        ],
    },
    {
        path: '/integrations',
        canonicalUrl: getWebsiteUrl('/integrations'),
        indexable: false,
        priority: '0.5',
        changefreq: 'weekly',
        surface: 'app',
        renderStrategy: 'runtime-ssr',
        lastmodSources: [
            'client/touchpoints/web/app-routes.tsx',
            'client/touchpoints/web/website/features/integrations/ui/index.tsx',
        ],
    },
]

export const MARKETING_PRERENDER_ROUTE_MANIFEST = [
    ...MARKETING_STATIC_ROUTE_MANIFEST,
    ...COMPARISON_ROUTE_MANIFEST,
    ...DIRECT_COMPARISON_ROUTE_MANIFEST,
    ...TOOL_ROUTE_MANIFEST,
    ...SKILL_ROUTE_MANIFEST,
]

export const APP_ENTRY_HTML_ROUTE_MANIFEST = [...APP_SURFACE_ROUTE_MANIFEST]

export const ALL_WEBSITE_ROUTE_MANIFEST = [
    ...MARKETING_PRERENDER_ROUTE_MANIFEST,
    ...APP_ENTRY_HTML_ROUTE_MANIFEST,
]

export const INDEXABLE_WEBSITE_ROUTE_MANIFEST =
    ALL_WEBSITE_ROUTE_MANIFEST.filter((route) => route.indexable)

export const PRERENDER_WEBSITE_ROUTE_MANIFEST =
    MARKETING_PRERENDER_ROUTE_MANIFEST.filter(
        (route) => route.renderStrategy === 'prerender',
    )

export const RUNTIME_SSR_WEBSITE_ROUTE_MANIFEST =
    ALL_WEBSITE_ROUTE_MANIFEST.filter(
        (route) => route.renderStrategy === 'runtime-ssr',
    )

export const NOINDEX_WEBSITE_ROUTE_MANIFEST = ALL_WEBSITE_ROUTE_MANIFEST.filter(
    (route) => !route.indexable,
)
