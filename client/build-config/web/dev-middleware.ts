import { ConsoleLoggerService } from '../../../common/src/features/core/services/console-logger-service'
import { readFile } from 'fs/promises'
import { extname, resolve } from 'path'
import type { Plugin } from 'vite'
import { TRANSPARENT_PAGE_STYLE } from '../../../scripts/build-tools/mobile-saved-page-shell.mjs'
import type { BuildContext } from '../context'
import { clientDir } from '../paths'
import { resolveSharedPublicFilePath } from '../plugins/shared-public-files'
import type { DevRequest, DevRoute, DevRouteResult } from './dev-route'
import {
    createHighlightAnimatorProxyHtmlRoute,
    createHighlightAnimatorProxyResourceRoute,
} from './highlight-animator-proxy'
import { buildMobileContentScriptBridgeHtml } from './mobile-content-script-bridge'
import { createRuntimeBundleRoutes } from './runtime-bundle-routes'

const STATIC_FILE_MIME_TYPES: Record<string, string> = {
    '.ttf': 'font/ttf',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
}

async function serveLandingPage({ req, res, server }: DevRequest) {
    const landingPageHtml = await readFile(
        resolve(clientDir, 'touchpoints/web/landingpage.html'),
        'utf-8',
    )
    const transformedHtml = await server.transformIndexHtml(
        '/landingpage.html',
        landingPageHtml,
        req.originalUrl,
    )

    res.statusCode = 200
    res.setHeader('Content-Type', 'text/html')
    res.end(transformedHtml)
}

// The mobile app's saved screen and sidebar: the shared page template with
// the page's own entry, served through Vite like the production page.
export async function mobilePageHtml(
    page: 'mobile-saved-page' | 'mobile-sidebar',
) {
    const template = await readFile(
        resolve(clientDir, 'touchpoints/self-hosting/web/index.template.html'),
        'utf-8',
    )
    return template
        .replace(
            '{{STYLES}}',
            page === 'mobile-sidebar' ? TRANSPARENT_PAGE_STYLE : '',
        )
        .replace('{{ENTRY}}', `/touchpoints/web/${page}-main.tsx`)
}

async function serveMobilePage(
    { req, res, server }: DevRequest,
    page: 'mobile-saved-page' | 'mobile-sidebar',
): Promise<DevRouteResult> {
    if (server.config.experimental.bundledDev) {
        req.url = `/${page}/index.html`
        return 'next'
    }
    const html = await server.transformIndexHtml(
        `/${page}/`,
        await mobilePageHtml(page),
        req.originalUrl,
    )

    res.statusCode = 200
    res.setHeader('Content-Type', 'text/html')
    res.setHeader(
        'Cache-Control',
        'max-age=0, no-cache, no-store, must-revalidate',
    )
    res.end(html)
    return 'done'
}

// The routes run in this order and the first match wins (see `DevRouteResult`
// for what a route does with the request after it matched).
function createDevRoutes(ctx: BuildContext): DevRoute[] {
    const logger = new ConsoleLoggerService({ minLevel: 'info' })
    const {
        target,
        isLocalDevRuntime,
        sharedPublicFilesSourceDirs,
        highlightAnimatorProxyBaseUrls,
        publicOrigin,
    } = ctx

    return [
        {
            matches: ({ req, pathname }) =>
                isLocalDevRuntime &&
                (req.method === 'GET' || req.method === 'HEAD') &&
                pathname === '/runtime-config.js',
            handle: async ({ res }) => {
                // Local Vite builds read runtime values from import.meta.env.
                // The self-hosted static runtime serves the instance config.
                res.statusCode = 200
                res.setHeader('Cache-Control', 'no-store, max-age=0')
                res.setHeader('Content-Type', 'text/javascript; charset=utf-8')
                res.setHeader('X-Content-Type-Options', 'nosniff')
                res.end()
                return 'done'
            },
        },
        createHighlightAnimatorProxyHtmlRoute({
            isLocalDevRuntime,
            highlightAnimatorProxyBaseUrls,
            logger,
        }),
        createHighlightAnimatorProxyResourceRoute({
            isLocalDevRuntime,
            highlightAnimatorProxyBaseUrls,
            publicOrigin,
            logger,
        }),
        {
            matches: ({ pathname }) => pathname.startsWith('/public/files/'),
            handle: async ({ res, pathname }) => {
                const filePath = await resolveSharedPublicFilePath(
                    sharedPublicFilesSourceDirs,
                    pathname.slice('/public/files/'.length),
                )

                try {
                    if (filePath == null) {
                        return 'next'
                    }

                    const content = await readFile(filePath)
                    const ext = extname(filePath).toLowerCase()
                    const mimeType =
                        STATIC_FILE_MIME_TYPES[ext] ||
                        'application/octet-stream'

                    res.statusCode = 200
                    res.setHeader('Content-Type', mimeType)
                    res.setHeader('Content-Length', content.length)
                    res.setHeader('Access-Control-Allow-Origin', '*')
                    res.end(content)
                    return 'done'
                } catch (e) {
                    logger.error('Error serving static file', {
                        pathname,
                        error: e,
                    })
                    return 'continue'
                }
            },
        },
        {
            matches: ({ req, pathname }) =>
                (req.method === 'GET' || req.method === 'HEAD') &&
                pathname.replace(/\/+$/, '') === '/mobile-saved-page',
            handle: (request) => serveMobilePage(request, 'mobile-saved-page'),
        },
        {
            matches: ({ req, pathname }) =>
                (req.method === 'GET' || req.method === 'HEAD') &&
                pathname.replace(/\/+$/, '') === '/mobile-sidebar',
            handle: (request) => serveMobilePage(request, 'mobile-sidebar'),
        },
        {
            matches: ({ pathname }) => pathname === '/landingpage.html',
            handle: async (request) => {
                if (request.server.config.experimental.bundledDev) return 'next'
                await serveLandingPage(request)
                return 'done'
            },
        },
        {
            matches: ({ pathname }) =>
                target === 'landingpage' &&
                (pathname === '/' || pathname === '/index.html'),
            handle: async (request) => {
                await serveLandingPage(request)
                return 'done'
            },
        },
        {
            matches: ({ req, parsedUrl, pathname }) =>
                (req.method === 'GET' || req.method === 'HEAD') &&
                !parsedUrl.searchParams.has('html-proxy') &&
                (pathname === '/' || pathname === '/index.html'),
            handle: async ({ req }) => {
                req.url = '/touchpoints/web/index.html'
                return 'next'
            },
        },
        {
            matches: ({ pathname }) =>
                pathname === '/mobile-content-script-bridge',
            handle: async ({ res }) => {
                res.setHeader('Content-Type', 'text/html; charset=utf-8')
                res.setHeader(
                    'Cache-Control',
                    'max-age=0, no-cache, no-store, must-revalidate',
                )
                res.end(buildMobileContentScriptBridgeHtml())
                return 'done'
            },
        },
        ...createRuntimeBundleRoutes(ctx, logger),
        {
            matches: ({ isHtmlNavigationRequest, pathname }) =>
                target === 'landingpage' &&
                isHtmlNavigationRequest &&
                !extname(pathname),
            handle: async (request) => {
                await serveLandingPage(request)
                return 'done'
            },
        },
        {
            matches: ({ isHtmlNavigationRequest, pathname }) =>
                isHtmlNavigationRequest && !extname(pathname),
            handle: async ({ req }) => {
                req.url = '/touchpoints/web/index.html'
                return 'next'
            },
        },
    ]
}

export function createWebDevMiddleware(
    ctx: BuildContext,
): NonNullable<Plugin['configureServer']> {
    const routes = createDevRoutes(ctx)

    return (server) => {
        server.middlewares.use(async (req, res, next) => {
            try {
                const parsedUrl = new URL(req.url ?? '/', 'http://localhost')
                const request: DevRequest = {
                    req,
                    res,
                    server,
                    parsedUrl,
                    pathname: parsedUrl.pathname,
                    isHtmlNavigationRequest:
                        req.method === 'GET' &&
                        (req.headers.accept?.includes('text/html') ?? false) &&
                        !parsedUrl.searchParams.has('html-proxy'),
                }

                for (const route of routes) {
                    if (!route.matches(request)) {
                        continue
                    }

                    const result = await route.handle(request)
                    if (result === 'done') {
                        return
                    }
                    if (result === 'next') {
                        break
                    }
                }
            } catch (error) {
                next(error)
                return
            }

            next()
        })
    }
}
