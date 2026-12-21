// oxlint-disable-next-line import/no-unassigned-import -- side-effect import registers Node module hooks for CSS/asset stubs before subsequent imports run
import './stub-browser-imports'
import { access, cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { resolveWebsiteImages } from './website-images'
import {
    APP_ENTRY_EXACT_PATHS,
    APP_ENTRY_ROUTE_PREFIX_PATHS,
    DASHBOARD_PATH,
} from '../../client/src/features/app-entry-points/paths'
import { createRequire } from 'node:module'
import { relative, resolve, sep } from 'node:path'
import {
    APP_ENTRY_ASSET_ROUTE,
    APP_ENTRY_HTML_REWRITE_PREFIX_PATHS,
    assertBuiltWebsiteExists,
    buildAppEntryHtmlShellOutputPath,
    buildHeadersFile,
    buildRedirectsFile,
    buildRobotsTxt,
    buildSitemapXml,
    MARKETING_ROOT_ASSET_ROUTE,
    WEBSITE_DIST_DIR,
    WEBSITE_PUBLIC_FILES_DIR,
    WEBSITE_SEO_FILES_DIR,
    writeRouteHtml,
    writeWebsiteTextFile,
} from './website-seo-utils'
import {
    writeMobileSavedPageShell,
    writeMobileSidebarShell,
} from './mobile-saved-page-shell.mjs'
import {
    buildAppShellManifestFromDist,
    readWebsiteEntryAssets,
    readDashboardAskAssets,
    buildFontPreloadTag,
    buildEntryLinks,
} from './app-shell-manifest.mjs'
import { readReleaseVersionConfig } from './release-version.mjs'

const ROOT_DIR = resolve(import.meta.dirname, '../..')
const WEBSITE_TEMPLATE_PATH = resolve(WEBSITE_DIST_DIR, 'index.html')
const STATIC_OG_SOURCE_DIR = resolve(ROOT_DIR, 'client/src/files/seo')
const COMMON_FILES_DIR = resolve(ROOT_DIR, 'client/src/files')
const CLOUDFLARE_PAGES_WORKER_SOURCE_DIR = resolve(
    ROOT_DIR,
    'client/touchpoints/web/edge',
)
const CLOUDFLARE_PAGES_FUNCTION_ROUTE_PREFIXES = [
    ...APP_ENTRY_ROUTE_PREFIX_PATHS,
    '/_app-route-shells',
    '/_marketing-root',
    '/http:',
    '/https:',
    '/admin',
    '/api',
    '/media',
    // The worker turns a missing asset into an uncached 404.
    '/assets',
    // TEMPORARY: the old API paths, as in cloudflare-pages-runtime.js.
    '/auth/v1',
    '/functions/v1',
    '/realtime/v1',
    '/rest/v1',
    '/storage/v1',
]
const CLOUDFLARE_PAGES_FUNCTION_EXACT_ROUTES = [
    '/',
    ...Array.from(APP_ENTRY_EXACT_PATHS).flatMap((path) => [path, `${path}/`]),
    '/.well-known/mem',
    '/runtime-config.js',
    '/.well-known/oauth-authorization-server/api',
]
const LANDING_PREVIEW_IMAGE_PATHS = [
    'images/Dashboard-Preview.webp',
    'images/Youtube-Preview.webp',
    'images/Web-Preview.webp',
    'images/Web-Preview-tablet.webp',
    'images/Web-Preview-mobile.webp',
    'images/PDF-Preview.webp',
    'images/PDF-Preview-tablet.webp',
    'images/PDF-Preview-mobile.webp',
] as const

const COMPARE_ROUTE_FONT_PRELOADS = [
    '/public/files/fonts/IBMPlexSerif-Medium.woff2',
    '/public/files/fonts/IBMPlexSerif-Bold.woff2',
]

const registerWebsiteAssetImports = () => {
    const require = createRequire(import.meta.url)
    const assetExtensions = [
        '.avif',
        '.gif',
        '.jpeg',
        '.jpg',
        '.png',
        '.svg',
        '.webp',
    ]

    for (const extension of assetExtensions) {
        require.extensions[extension] = (module, filename) => {
            const commonFilesRelativePath = relative(COMMON_FILES_DIR, filename)
            const publicFilePath =
                commonFilesRelativePath &&
                !commonFilesRelativePath.startsWith('..') &&
                !commonFilesRelativePath.startsWith(sep)
                    ? `/public/files/${commonFilesRelativePath.replaceAll(sep, '/')}`
                    : filename

            module.exports = publicFilePath
        }
    }
}

const stripTemplateSeo = (html: string) =>
    html
        .replace(/<title[\s\S]*?<\/title>\s*/i, '')
        .replace(/<meta[^>]+name=["']description["'][^>]*>\s*/gi, '')
        .replace(/<meta[^>]+name=["']robots["'][^>]*>\s*/gi, '')
        .replace(/<meta[^>]+name=["']twitter:[^"']+["'][^>]*>\s*/gi, '')
        .replace(/<meta[^>]+property=["']og:[^"']+["'][^>]*>\s*/gi, '')
        .replace(/<link[^>]+rel=["']canonical["'][^>]*>\s*/gi, '')
        .replace(
            /<script[^>]+type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>\s*/gi,
            '',
        )

const replaceRootHtml = (html: string, appHtml: string) => {
    const rootOpenTagPattern = /<div\b[^>]*\bid=["']root["'][^>]*>/i
    const rootOpenTagMatch = rootOpenTagPattern.exec(html)

    if (!rootOpenTagMatch) {
        throw new Error('Could not find website root element in template HTML')
    }

    const rootStartIndex = rootOpenTagMatch.index
    const rootOpenTagEndIndex = rootStartIndex + rootOpenTagMatch[0].length
    const divTagPattern = /<\/?div\b[^>]*>/gi
    divTagPattern.lastIndex = rootOpenTagEndIndex

    let depth = 1
    let match: RegExpExecArray | null
    while ((match = divTagPattern.exec(html))) {
        depth += match[0].startsWith('</') ? -1 : 1

        if (depth === 0) {
            return `${html.slice(0, rootStartIndex)}<div id="root">${appHtml}</div>${html.slice(divTagPattern.lastIndex)}`
        }
    }

    throw new Error('Could not find closing tag for website root element')
}

interface WebsiteEntryAssets {
    entryUrl: string
    fontPreloads?: string[]
    modulePreloads: string[]
    styles: string[]
}

export const injectRenderedRoute = ({
    templateHtml,
    headHtml,
    styleTags,
    appHtml,
    entry,
    preloadHtml = '',
    ask,
}: {
    templateHtml: string
    headHtml: string
    styleTags: string
    appHtml: string
    entry: WebsiteEntryAssets
    preloadHtml?: string
    ask?: Pick<WebsiteEntryAssets, 'modulePreloads' | 'styles'>
}) => {
    const entryTags = [
        ...buildEntryLinks(entry, ask),
        `<script type="module" crossorigin src="${entry.entryUrl}"></script>`,
    ].join('\n')
    const html = templateHtml
        .replace(/<link[^>]+rel=["']modulepreload["'][^>]*>\s*/gi, '')
        .replace(
            /<link[^>]+rel=["']stylesheet["'][^>]*href=["']\/assets\/[^"']+["'][^>]*>\s*/gi,
            '',
        )
        .replace(
            /<script[^>]+type=["']module["'][^>]+src=["']\/assets\/[^"']+["'][^>]*><\/script>/i,
            () => entryTags,
        )
        .replace(
            '</head>',
            () => `${preloadHtml}\n${styleTags}\n${headHtml}\n</head>`,
        )

    return replaceRootHtml(html, appHtml)
}

const copyStaticOgImages = async () => {
    await mkdir(WEBSITE_SEO_FILES_DIR, { recursive: true })
    await cp(STATIC_OG_SOURCE_DIR, WEBSITE_SEO_FILES_DIR, { recursive: true })
}

const assertLandingPreviewImagesAvailable = async () => {
    const missingImages: string[] = []

    for (const imagePath of LANDING_PREVIEW_IMAGE_PATHS) {
        const sourcePath = resolve(COMMON_FILES_DIR, imagePath)
        const distPath = resolve(WEBSITE_PUBLIC_FILES_DIR, imagePath)

        for (const filePath of [sourcePath, distPath]) {
            try {
                await access(filePath)
            } catch {
                missingImages.push(filePath)
            }
        }
    }

    if (missingImages.length > 0) {
        throw new Error(
            [
                'Missing landing preview images required for production website deploys.',
                ...missingImages.map((filePath) => `- ${filePath}`),
            ].join('\n'),
        )
    }
}

type RouteManifestModule =
    typeof import('../../client/touchpoints/web/website/route-manifest.ts')
type RouteManifestInteropModule = RouteManifestModule & {
    default?: RouteManifestModule
}

const loadRouteManifest = async () => {
    const routeManifestModule =
        (await import('../../client/touchpoints/web/website/route-manifest.ts')) as RouteManifestInteropModule

    return (routeManifestModule.default ??
        routeManifestModule) as RouteManifestModule
}

const main = async () => {
    registerWebsiteAssetImports()

    const [routeManifest, { renderWebsiteRoute }] = await Promise.all([
        loadRouteManifest(),
        import('../../client/touchpoints/web/website/server-render.tsx'),
    ])
    const { PRERENDER_WEBSITE_ROUTE_MANIFEST } = routeManifest

    await assertBuiltWebsiteExists()
    await assertLandingPreviewImagesAvailable()
    await copyStaticOgImages()

    const templateHtml = stripTemplateSeo(
        await readFile(WEBSITE_TEMPLATE_PATH, 'utf8'),
    )
    const [marketing, comparison, app] = await Promise.all(
        ['marketing', 'comparison', 'web-app'].map((target) =>
            readWebsiteEntryAssets(WEBSITE_DIST_DIR, target),
        ),
    )
    const compareFontPreloadHtml =
        COMPARE_ROUTE_FONT_PRELOADS.map(buildFontPreloadTag).join('\n')

    const clientDir = resolve(ROOT_DIR, 'client')
    const manifest: Record<string, { file: string }> = JSON.parse(
        await readFile(
            resolve(WEBSITE_DIST_DIR, '.vite/marketing.json'),
            'utf8',
        ),
    )
    const images = new Map(
        Object.entries(manifest).map(
            ([source, asset]) =>
                [resolve(clientDir, source), '/' + asset.file] as const,
        ),
    )
    for (const route of PRERENDER_WEBSITE_ROUTE_MANIFEST) {
        const renderedRoute = renderWebsiteRoute(route.path)
        const isCompareRoute = route.path.startsWith('/compare/')
        const finalHtml = injectRenderedRoute({
            templateHtml,
            entry: isCompareRoute ? comparison : marketing,
            preloadHtml: isCompareRoute ? compareFontPreloadHtml : undefined,
            ...renderedRoute,
            appHtml:
                route.path === '/'
                    ? resolveWebsiteImages(
                          renderedRoute.appHtml,
                          clientDir,
                          images,
                      )
                    : renderedRoute.appHtml,
        })
        await writeRouteHtml(route.buildOutputPath ?? route.path, finalHtml)
        if (route.path === '/') {
            await writeRouteHtml(MARKETING_ROOT_ASSET_ROUTE, finalHtml)
        }
    }

    const buildEmptyShellHtml = (
        ask?: Pick<WebsiteEntryAssets, 'modulePreloads' | 'styles'>,
    ) =>
        injectRenderedRoute({
            templateHtml,
            headHtml:
                '<title>Memex</title>\n<meta name="robots" content="noindex,nofollow" />',
            styleTags: '',
            appHtml: '',
            entry: app,
            ask,
        })
    const appShell = buildEmptyShellHtml()
    const askAssets = await readDashboardAskAssets(
        WEBSITE_DIST_DIR,
        'web-app',
        app,
    )
    await Promise.all([
        writeRouteHtml(APP_ENTRY_ASSET_ROUTE, appShell),
        writeWebsiteTextFile(
            buildAppEntryHtmlShellOutputPath('/dashboard-ask'),
            buildEmptyShellHtml(askAssets),
        ),
        writeWebsiteTextFile(
            buildAppEntryHtmlShellOutputPath('/app'),
            appShell,
        ),
        ...APP_ENTRY_HTML_REWRITE_PREFIX_PATHS.map((routePath) =>
            writeWebsiteTextFile(
                buildAppEntryHtmlShellOutputPath(routePath),
                appShell,
            ),
        ),
    ])

    await writeMobileSavedPageShell(WEBSITE_DIST_DIR)
    await writeMobileSidebarShell(WEBSITE_DIST_DIR)

    const releaseVersionConfig = await readReleaseVersionConfig(ROOT_DIR)
    await mkdir(resolve(WEBSITE_DIST_DIR, 'app-shell'), { recursive: true })
    await writeFile(
        resolve(WEBSITE_DIST_DIR, 'app-shell/manifest.json'),
        `${JSON.stringify(
            await buildAppShellManifestFromDist({
                outDir: WEBSITE_DIST_DIR,
                shellPath: buildAppEntryHtmlShellOutputPath(DASHBOARD_PATH),
                target: 'web-app',
                releaseVersion: releaseVersionConfig.version,
            }),
            null,
            4,
        )}\n`,
    )

    const [robotsTxt, sitemapXml, headersFile, redirectsFile] =
        await Promise.all([
            buildRobotsTxt(),
            buildSitemapXml(),
            buildHeadersFile(),
            buildRedirectsFile(),
        ])
    const cloudflarePagesRoutesFile = `${JSON.stringify(
        {
            version: 1,
            include: [
                ...new Set([
                    // Pages refuses an exact route that a prefix's /* also covers.
                    ...CLOUDFLARE_PAGES_FUNCTION_EXACT_ROUTES.filter(
                        (route) =>
                            !CLOUDFLARE_PAGES_FUNCTION_ROUTE_PREFIXES.some(
                                (routePrefix) =>
                                    route.startsWith(`${routePrefix}/`),
                            ),
                    ),
                    ...CLOUDFLARE_PAGES_FUNCTION_ROUTE_PREFIXES.flatMap(
                        (routePrefix) => [routePrefix, `${routePrefix}/*`],
                    ),
                ]),
            ],
            exclude: [],
        },
        null,
        4,
    )}\n`

    await Promise.all([
        writeWebsiteTextFile('robots.txt', robotsTxt),
        writeWebsiteTextFile('sitemap.xml', sitemapXml),
        writeWebsiteTextFile('_headers', headersFile),
        writeWebsiteTextFile('_redirects', redirectsFile),
        build({
            entryPoints: [
                resolve(
                    CLOUDFLARE_PAGES_WORKER_SOURCE_DIR,
                    'cloudflare-pages-worker.js',
                ),
            ],
            outfile: resolve(WEBSITE_DIST_DIR, '_worker.js'),
            bundle: true,
            format: 'esm',
            platform: 'browser',
        }),
        writeWebsiteTextFile('_routes.json', cloudflarePagesRoutesFile),
    ])
}

if (import.meta.main) {
    main().catch((error) => {
        console.error(error)
        process.exitCode = 1
    })
}
