import {
    APP_ENTRY_EXACT_PATHS,
    APP_ENTRY_ROUTE_PREFIX_PATHS,
} from '../../../src/features/app-entry-points/paths'
import { usesDashboardAskShell } from '../../../../common/src/features/self-hosting/app-shell'

export const APP_SHELL_ROUTES = new Map(
    [...APP_ENTRY_ROUTE_PREFIX_PATHS, '/components'].map((path) => [
        path,
        `/_app-route-shells${path}.shell`,
    ]),
)
export const DEFAULT_APP_SHELL_PATH = '/_app-route-shells/app.shell'
// The dashboard shell plus preloads of the Ask route's code.
export const DASHBOARD_ASK_APP_SHELL_PATH =
    '/_app-route-shells/dashboard-ask.shell'

const APP_SHELL_HEADERS = {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'max-age=0, no-cache, no-store, must-revalidate',
    'X-Robots-Tag': 'noindex, nofollow',
}
// Always stale: a load gets the cached shell at once and WebKit fetches the
// deployed one in the background, so the next load runs it. iOS WebViews have
// no service worker here, so this header alone decides.
const MOBILE_DASHBOARD_SHELL_CACHE_CONTROL =
    'private, max-age=0, stale-while-revalidate=86400, stale-if-error=604800'
// TEMPORARY: the old API paths still in released clients, served by the edge
// router's legacy-api.ts. Remove with it, and in build-website-seo.ts.
const LEGACY_API_PATH_PREFIXES = [
    '/auth/v1',
    '/functions/v1',
    '/realtime/v1',
    '/rest/v1',
    '/storage/v1',
]
const EDGE_ROUTER_PATH_PREFIXES = [
    '/api',
    '/media',
    ...LEGACY_API_PATH_PREFIXES,
]
const EDGE_ROUTER_EXACT_PATHS = new Set([
    '/runtime-config.js',
    '/.well-known/mem',
    '/.well-known/oauth-authorization-server',
    '/.well-known/oauth-authorization-server/api',
    '/.well-known/oauth-protected-resource',
    '/.well-known/oauth-protected-resource/api/mcp',
])

export class CloudflarePagesWorkerLogic {
    constructor(
        assetsService,
        edgeRouterService,
        appAssetPaths,
        websiteService,
    ) {
        this.assetsService = assetsService
        this.edgeRouterService = edgeRouterService
        this.appAssetPaths = appAssetPaths
        this.websiteService = websiteService
    }

    async handleRequest(request) {
        const url = new URL(request.url)
        if (url.pathname.replace(/\/+$/, '') === '/theme') {
            url.pathname = '/components'
            return Response.redirect(url.toString(), 308)
        }
        if (this.isEdgeRouterPath(url.pathname)) {
            return this.forwardToEdgeRouter(request)
        }
        if (!this.appAssetPaths && url.pathname.startsWith('/assets/')) {
            return this.fetchHashedAsset(request)
        }

        const leakedAppShellRoute =
            request.method === 'GET' || request.method === 'HEAD'
                ? this.getLeakedAppShellRoute(url.pathname)
                : null
        if (leakedAppShellRoute) {
            return this.buildAppShellResponse(
                request,
                leakedAppShellRoute.shellPath,
                {
                    clearBrowserCache: true,
                    restorePath: leakedAppShellRoute.routePrefix,
                },
            )
        }

        if (url.pathname.startsWith('/_app-route-shells/')) {
            return new Response('Not found', { status: 404 })
        }

        const shellPath = this.getAppShellPath(url.pathname)

        if (
            shellPath &&
            (request.method === 'GET' || request.method === 'HEAD')
        ) {
            return this.buildAppShellResponse(request, shellPath)
        }

        if (
            !this.appAssetPaths ||
            shellPath ||
            this.appAssetPaths.has(url.pathname)
        ) {
            return this.assetsService.fetch(request)
        }

        if (!this.websiteService) {
            console.error('Missing WEBSITE service binding')
            return new Response(
                'Website unavailable: missing WEBSITE service binding',
                {
                    status: 503,
                    headers: { 'Cache-Control': 'no-store' },
                },
            )
        }

        return this.websiteService.fetch(request)
    }

    // Pages answers a missing file with the app page, and /assets/* is cached
    // as immutable. A browser running an older build would keep that page
    // under the asset's name for a year and stay blank, so a missing asset is
    // an uncached 404: the page's chunk recovery then reloads the current build.
    async fetchHashedAsset(request) {
        const response = await this.assetsService.fetch(request)
        if (response.headers.get('content-type')?.startsWith('text/html')) {
            return new Response('Not found', {
                status: 404,
                headers: { 'Cache-Control': 'no-store' },
            })
        }
        return response
    }

    isEdgeRouterPath(pathname) {
        return (
            EDGE_ROUTER_EXACT_PATHS.has(pathname) ||
            EDGE_ROUTER_PATH_PREFIXES.some(
                (pathPrefix) =>
                    pathname === pathPrefix ||
                    pathname.startsWith(`${pathPrefix}/`),
            )
        )
    }

    forwardToEdgeRouter(request) {
        if (!this.edgeRouterService) {
            return new Response('Memex edge router is unavailable', {
                status: 503,
            })
        }

        return this.edgeRouterService.fetch(request)
    }

    getAppShellPath(pathname) {
        const exactPath = pathname.replace(/\/+$/, '')
        // The native bridge has its own intentionally empty HTML document.
        if (exactPath === '/mobile-content-script-bridge') {
            return null
        }
        if (
            exactPath.startsWith('/http://') ||
            exactPath.startsWith('/https://')
        ) {
            return '/_app-route-shells/read.shell'
        }

        if (usesDashboardAskShell(pathname)) {
            return DASHBOARD_ASK_APP_SHELL_PATH
        }

        for (const routePrefix of APP_ENTRY_ROUTE_PREFIX_PATHS) {
            if (
                pathname === routePrefix ||
                pathname.startsWith(`${routePrefix}/`)
            ) {
                return APP_SHELL_ROUTES.get(routePrefix)
            }
        }

        return APP_ENTRY_EXACT_PATHS.has(exactPath)
            ? (APP_SHELL_ROUTES.get(exactPath) ?? DEFAULT_APP_SHELL_PATH)
            : null
    }

    getLeakedAppShellRoute(pathname) {
        const routeShellsPrefix = '/_app-route-shells/'
        if (
            !pathname.startsWith(routeShellsPrefix) ||
            pathname.endsWith('.shell')
        ) {
            return null
        }

        const routeName = pathname.slice(routeShellsPrefix.length)
        if (!routeName || routeName.includes('/')) {
            return null
        }

        const routePrefix = `/${routeName}`
        const shellPath = APP_SHELL_ROUTES.get(routePrefix)
        return shellPath ? { routePrefix, shellPath } : null
    }

    async buildAppShellResponse(request, shellPath, options = {}) {
        const response = await this.assetsService.fetch(
            this.buildAssetRequest(request, shellPath),
        )
        const headers = new Headers(response.headers)
        this.applyAppShellHeaders(headers, request, options)

        if (options.restorePath && request.method !== 'HEAD') {
            return new Response(
                this.injectHistoryRestore(
                    await response.text(),
                    options.restorePath,
                ),
                {
                    status: response.status,
                    statusText: response.statusText,
                    headers,
                },
            )
        }

        return new Response(response.body, {
            status: response.status,
            statusText: response.statusText,
            headers,
        })
    }

    buildAssetRequest(request, pathname) {
        const url = new URL(request.url)
        url.pathname = pathname
        url.search = ''
        return new Request(url.toString(), request)
    }

    applyAppShellHeaders(headers, request, options) {
        for (const [headerName, headerValue] of Object.entries(
            APP_SHELL_HEADERS,
        )) {
            headers.set(headerName, headerValue)
        }
        const url = new URL(request.url)
        // Memex itself, ChatGPT's app host and the Obsidian plugin (desktop,
        // iOS, Android) may frame the app. Kept equal to the self-hosted list.
        // Every self-hosted instance may frame the page for Memex credits
        // (common/src/features/memex-services/contracts.ts). Browsers give a
        // page in a frame of another site its own storage, so it opens without
        // the session of a visitor.
        const isInstancePage =
            url.pathname === '/auth' &&
            url.searchParams.get('mode') === 'connect-instance'
        headers.set(
            'Content-Security-Policy',
            isInstancePage
                ? 'frame-ancestors *'
                : "frame-ancestors 'self' https://chatgpt.com https://*.chatgpt.com https://chat.openai.com https://*.oaiusercontent.com app://obsidian.md capacitor://localhost http://localhost",
        )
        // Browsers without frame-ancestors get X-Frame-Options instead.
        if (
            url.searchParams.get('mcpApp') === '1' ||
            request.headers.get('Sec-Fetch-Dest') === 'iframe'
        ) {
            headers.delete('X-Frame-Options')
        } else {
            headers.set('X-Frame-Options', 'SAMEORIGIN')
        }
        if (
            url.pathname === '/dashboard' &&
            (url.searchParams.get('mobileApp') === '1' ||
                (url.searchParams.get('mobilePreview') === '1' &&
                    url.searchParams.has('mobilePlatform')))
        ) {
            headers.set('Cache-Control', MOBILE_DASHBOARD_SHELL_CACHE_CONTROL)
        }
        if (options.clearBrowserCache) {
            headers.set('Clear-Site-Data', '"cache"')
        }
    }

    injectHistoryRestore(html, routePath) {
        const restoreScript = `<script>window.history.replaceState(null,'',${JSON.stringify(routePath)});</script>`
        if (/<head[\s>]/i.test(html)) {
            return html.replace(/<head([^>]*)>/i, `<head$1>${restoreScript}`)
        }
        return `${restoreScript}${html}`
    }
}
