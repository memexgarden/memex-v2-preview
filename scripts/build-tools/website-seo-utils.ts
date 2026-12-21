import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { access, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, extname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { APP_ENTRY_ROUTE_PREFIX_PATHS } from '../../client/src/features/app-entry-points/paths.ts'
import { getWebsiteClientRouteEntry } from '../../client/touchpoints/web/website/client-route-entry.ts'
import type { WebsiteRouteManifestEntry } from '../../client/touchpoints/web/website/route-manifest.ts'

export const APP_ENTRY_HTML_REWRITE_PREFIX_PATHS = [
    ...APP_ENTRY_ROUTE_PREFIX_PATHS,
    '/components',
] as const
const APP_ENTRY_HTML_SHELLS_DIR = '_app-route-shells'

const getAppEntryHtmlShellName = (appPrefixPath: string): string =>
    appPrefixPath.replace(/^\//, '')

export const buildAppEntryHtmlShellPath = (appPrefixPath: string): string =>
    `/${APP_ENTRY_HTML_SHELLS_DIR}/${getAppEntryHtmlShellName(appPrefixPath)}.shell`

export const buildAppEntryHtmlShellOutputPath = (
    appPrefixPath: string,
): string =>
    `${APP_ENTRY_HTML_SHELLS_DIR}/${getAppEntryHtmlShellName(appPrefixPath)}.shell`

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

export const ROOT_DIR = resolve(__dirname, '../..')
export const WEBSITE_DIST_DIR = resolve(ROOT_DIR, 'dist/client/web')
export const WEBSITE_PUBLIC_FILES_DIR = resolve(
    WEBSITE_DIST_DIR,
    'public/files',
)
export const WEBSITE_SEO_FILES_DIR = resolve(WEBSITE_PUBLIC_FILES_DIR, 'seo')
export const MARKETING_ROOT_ASSET_ROUTE = '/_marketing-root'
export const APP_ENTRY_ASSET_ROUTE = '/_app-entry'

const loadRouteManifestModule = () =>
    import('../../client/touchpoints/web/website/route-manifest.ts')

type RouteManifestModule =
    typeof import('../../client/touchpoints/web/website/route-manifest.ts')
type RouteManifestInteropModule = RouteManifestModule & {
    default?: RouteManifestModule
}

const loadRouteManifest = async () => {
    const routeManifestModule =
        (await loadRouteManifestModule()) as RouteManifestInteropModule

    return (routeManifestModule.default ??
        routeManifestModule) as RouteManifestModule
}

const MIME_TYPES: Record<string, string> = {
    '.css': 'text/css; charset=utf-8',
    '.gif': 'image/gif',
    '.html': 'text/html; charset=utf-8',
    '.ico': 'image/x-icon',
    '.jpeg': 'image/jpeg',
    '.jpg': 'image/jpeg',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.map': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.webp': 'image/webp',
    '.txt': 'text/plain; charset=utf-8',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.xml': 'application/xml; charset=utf-8',
}

const APP_SHELL_CACHE_CONTROL_HEADER =
    '  Cache-Control: max-age=0, no-cache, no-store, must-revalidate'
const APP_SHELL_EXCLUDED_FILE_EXTENSIONS = new Set([
    '.css',
    '.gif',
    '.ico',
    '.jpeg',
    '.jpg',
    '.js',
    '.json',
    '.map',
    '.png',
    '.svg',
    '.txt',
    '.webp',
    '.woff',
    '.woff2',
    '.xml',
])
const pathExists = async (path: string): Promise<boolean> => {
    try {
        await access(path)
        return true
    } catch {
        return false
    }
}

const safeResolve = (baseDir: string, ...segments: string[]): string | null => {
    const resolved = resolve(baseDir, ...segments)
    const normalizedBaseDir = baseDir.endsWith('/') ? baseDir : `${baseDir}/`
    if (resolved !== baseDir && !resolved.startsWith(normalizedBaseDir)) {
        return null
    }
    return resolved
}

const resolveFilesystemPath = async (
    pathname: string,
): Promise<string | null> => {
    if (pathname === '/' || pathname === '') {
        return routePathToOutputFile('/')
    }

    if (pathname === '/bookmarklet' || pathname === '/bookmarklet/') {
        return null
    }

    if (pathname.startsWith('/files/')) {
        return safeResolve(
            WEBSITE_PUBLIC_FILES_DIR,
            pathname.slice('/files/'.length),
        )
    }

    if (pathname.startsWith('/images/')) {
        return safeResolve(
            WEBSITE_PUBLIC_FILES_DIR,
            'images',
            pathname.slice('/images/'.length),
        )
    }

    if (pathname.startsWith('/public/files/')) {
        return safeResolve(
            WEBSITE_PUBLIC_FILES_DIR,
            pathname.slice('/public/files/'.length),
        )
    }

    const directFile = safeResolve(WEBSITE_DIST_DIR, pathname.slice(1))
    if (directFile && (await pathExists(directFile))) {
        const fileStats = await stat(directFile)
        if (fileStats.isFile()) {
            return directFile
        }
        if (fileStats.isDirectory()) {
            const nestedIndex = resolve(directFile, 'index.html')
            if (await pathExists(nestedIndex)) {
                return nestedIndex
            }
        }
    }

    if (getWebsiteClientRouteEntry(pathname) === 'app') {
        return routePathToOutputFile(APP_ENTRY_ASSET_ROUTE)
    }

    const pathnameExtension = extname(pathname).toLowerCase()
    if (!pathnameExtension) {
        const nestedIndex = safeResolve(
            WEBSITE_DIST_DIR,
            pathname.slice(1),
            'index.html',
        )
        if (nestedIndex && (await pathExists(nestedIndex))) {
            return nestedIndex
        }
    }

    if (APP_SHELL_EXCLUDED_FILE_EXTENSIONS.has(pathnameExtension)) {
        return null
    }

    return resolve(WEBSITE_DIST_DIR, 'index.html')
}

export const routePathToOutputFile = (routePath: string): string =>
    routePath === '/'
        ? resolve(WEBSITE_DIST_DIR, 'index.html')
        : resolve(WEBSITE_DIST_DIR, routePath.slice(1), 'index.html')

export const writeWebsiteTextFile = async (
    relativePath: string,
    content: string,
) => {
    const targetFile = resolve(WEBSITE_DIST_DIR, relativePath)
    await mkdir(dirname(targetFile), { recursive: true })
    await writeFile(targetFile, content)
}

export const writeRouteHtml = async (routePath: string, html: string) => {
    const targetFile = routePathToOutputFile(routePath)
    await mkdir(dirname(targetFile), { recursive: true })
    await writeFile(targetFile, html)
}

export const getRouteLastmod = async (sources: string[]): Promise<string> => {
    const timestamps = await Promise.all(
        sources.map(async (source) => {
            try {
                const gitTimestamp = execFileSync(
                    'git',
                    ['log', '-1', '--format=%cI', '--', source],
                    {
                        cwd: ROOT_DIR,
                        encoding: 'utf8',
                    },
                ).trim()
                if (gitTimestamp) {
                    return new Date(gitTimestamp).toISOString()
                }
            } catch {
                // Fall back to filesystem mtime when git metadata is unavailable.
            }

            try {
                const fileStats = await stat(resolve(ROOT_DIR, source))
                return fileStats.mtime.toISOString()
            } catch {
                return null
            }
        }),
    )

    const latestTimestamp = timestamps
        .filter((timestamp): timestamp is string => Boolean(timestamp))
        .sort()
        .at(-1)

    return (latestTimestamp ?? new Date().toISOString()).slice(0, 10)
}

export const buildRobotsTxt = async () => {
    const { ALL_WEBSITE_ROUTE_MANIFEST, NOINDEX_WEBSITE_ROUTE_MANIFEST } =
        await loadRouteManifest()
    const disallowPaths = [
        ...new Set(
            NOINDEX_WEBSITE_ROUTE_MANIFEST.map((route) =>
                route.path.endsWith('/') ? route.path.slice(0, -1) : route.path,
            ),
        ),
        ...new Set(
            ALL_WEBSITE_ROUTE_MANIFEST.flatMap((route) => {
                if (
                    !route.buildOutputPath ||
                    route.buildOutputPath === route.path
                ) {
                    return []
                }

                return [
                    route.buildOutputPath.endsWith('/')
                        ? route.buildOutputPath.slice(0, -1)
                        : route.buildOutputPath,
                ]
            }),
        ),
        APP_ENTRY_ASSET_ROUTE,
        MARKETING_ROOT_ASSET_ROUTE,
    ]

    return [
        'User-agent: *',
        'Allow: /',
        ...disallowPaths.map((path) => `Disallow: ${path}`),
        'Sitemap: https://memex.garden/sitemap.xml',
        '',
    ].join('\n')
}

export const buildSitemapXml = async () => {
    const { INDEXABLE_WEBSITE_ROUTE_MANIFEST } = await loadRouteManifest()
    const lastmods = await Promise.all(
        INDEXABLE_WEBSITE_ROUTE_MANIFEST.map(async (route) => ({
            route,
            lastmod:
                route.lastmod ?? (await getRouteLastmod(route.lastmodSources)),
        })),
    )

    const urlEntries = lastmods
        .map(
            ({ route, lastmod }) => `  <url>
    <loc>${route.canonicalUrl}</loc>
    <lastmod>${lastmod}</lastmod>
    <changefreq>${route.changefreq}</changefreq>
    <priority>${route.priority}</priority>
  </url>`,
        )
        .join('\n')

    return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urlEntries}\n</urlset>\n`
}

export const buildHeadersFile = async () => {
    const { ALL_WEBSITE_ROUTE_MANIFEST, NOINDEX_WEBSITE_ROUTE_MANIFEST } =
        await loadRouteManifest()
    const lines = [
        '/assets/*',
        '  Cache-Control: public, max-age=31536000, immutable',
        '/.well-known/mcp.json',
        '  Access-Control-Allow-Origin: *',
        '  Cache-Control: public, max-age=300',
        '/.well-known/mcp/server-card.json',
        '  Access-Control-Allow-Origin: *',
        '  Cache-Control: public, max-age=300',
        '/public/files/*',
        '  Access-Control-Allow-Origin: *',
        '/sidebar-runtime/manifest.json',
        '  Cache-Control: max-age=0, no-cache, no-store, must-revalidate',
        '/sidebar-runtime/*',
        '  Cache-Control: public, max-age=31536000, immutable',
        '/app-shell/manifest.json',
        '  Cache-Control: max-age=0, no-cache, no-store, must-revalidate',
        '/app-shell-service-worker.js',
        '  Cache-Control: max-age=0, no-cache, no-store, must-revalidate',
        '/viewer-content-runtime.js',
        '  Cache-Control: max-age=0, no-cache, no-store, must-revalidate',
        '/save-url-runtime/manifest.json',
        '  Cache-Control: max-age=0, no-cache, no-store, must-revalidate',
        '/save-url-runtime/*',
        '  Cache-Control: public, max-age=31536000, immutable',
        APP_ENTRY_ASSET_ROUTE,
        '  Content-Type: text/html; charset=utf-8',
        APP_SHELL_CACHE_CONTROL_HEADER,
        '  X-Robots-Tag: noindex, nofollow',
        `${APP_ENTRY_ASSET_ROUTE}/*`,
        '  Content-Type: text/html; charset=utf-8',
        APP_SHELL_CACHE_CONTROL_HEADER,
        '  X-Robots-Tag: noindex, nofollow',
    ]

    for (const route of NOINDEX_WEBSITE_ROUTE_MANIFEST) {
        lines.push(route.path)
        lines.push(APP_SHELL_CACHE_CONTROL_HEADER)
        lines.push('  X-Robots-Tag: noindex, nofollow')
        lines.push(`${route.path}/*`)
        lines.push(APP_SHELL_CACHE_CONTROL_HEADER)
        lines.push('  X-Robots-Tag: noindex, nofollow')
    }

    for (const route of ALL_WEBSITE_ROUTE_MANIFEST) {
        if (!route.buildOutputPath || route.buildOutputPath === route.path) {
            continue
        }

        lines.push(route.buildOutputPath)
        lines.push(APP_SHELL_CACHE_CONTROL_HEADER)
        lines.push('  X-Robots-Tag: noindex, nofollow')
        lines.push(`${route.buildOutputPath}/*`)
        lines.push(APP_SHELL_CACHE_CONTROL_HEADER)
        lines.push('  X-Robots-Tag: noindex, nofollow')
    }

    return `${lines.join('\n')}\n`
}

export const buildRedirectsFile = async () => {
    const { INDEXABLE_WEBSITE_ROUTE_MANIFEST, WEBSITE_ROUTE_REDIRECTS } =
        await loadRouteManifest()
    const canonicalPathRedirects = INDEXABLE_WEBSITE_ROUTE_MANIFEST.flatMap(
        (route) => {
            const canonicalPath = new URL(route.canonicalUrl).pathname
            if (route.path === '/' || route.path === canonicalPath) {
                return []
            }

            return [`${route.path} ${canonicalPath} 301`]
        },
    )
    const lines = [
        ...WEBSITE_ROUTE_REDIRECTS.map(
            (redirect) => `${redirect.from} ${redirect.to} 301`,
        ),
        ...canonicalPathRedirects,
        '/public/files/* /public/files/:splat 200',
        '/files/* /public/files/:splat 200',
        '/images/* /public/files/images/:splat 200',
        '/sidebar-runtime/* /sidebar-runtime/:splat 200',
        '/viewer-content-runtime.js /viewer-content-runtime.js 200',
        '/save-url-runtime/* /save-url-runtime/:splat 200',
    ]

    return `${lines.join('\n')}\n`
}

export interface StaticServerHandle {
    close: () => Promise<void>
    origin: string
}

export const startWebsiteStaticServer =
    async (): Promise<StaticServerHandle> => {
        const server = createServer(async (request, response) => {
            const requestUrl = new URL(request.url ?? '/', 'http://127.0.0.1')
            const pathname = decodeURIComponent(requestUrl.pathname)

            if (pathname === '/bookmarklet' || pathname === '/bookmarklet/') {
                response.statusCode = 301
                response.setHeader('Location', '/')
                response.end()
                return
            }

            const filePath = await resolveFilesystemPath(pathname)
            if (!filePath || !(await pathExists(filePath))) {
                response.statusCode = 404
                response.end('Not found')
                return
            }

            const body = await readFile(filePath)
            const contentType =
                MIME_TYPES[extname(filePath).toLowerCase()] ||
                'application/octet-stream'

            response.statusCode = 200
            response.setHeader('Content-Type', contentType)
            response.setHeader('Cache-Control', 'no-store')
            response.end(body)
        })

        await new Promise<void>((resolvePromise, rejectPromise) => {
            server.once('error', rejectPromise)
            server.listen(0, '127.0.0.1', () => {
                server.off('error', rejectPromise)
                resolvePromise()
            })
        })

        const address = server.address()
        if (!address || typeof address === 'string') {
            throw new Error('Unable to determine local preview server address.')
        }

        return {
            origin: `http://127.0.0.1:${address.port}`,
            close: async () =>
                new Promise<void>((resolvePromise, rejectPromise) => {
                    server.close((error) => {
                        if (error) {
                            rejectPromise(error)
                            return
                        }
                        resolvePromise()
                    })
                }),
        }
    }

export const assertBuiltWebsiteExists = async () => {
    const rootHtmlPath = resolve(WEBSITE_DIST_DIR, 'index.html')
    if (!(await pathExists(rootHtmlPath))) {
        throw new Error(
            'Missing dist/client/web/index.html. Run the website build before the SEO scripts.',
        )
    }
}

export const loadFileFromDist = async (relativePath: string) =>
    readFile(resolve(WEBSITE_DIST_DIR, relativePath), 'utf8')

export const isMarketingRoute = (route: WebsiteRouteManifestEntry) =>
    route.surface === 'public'
