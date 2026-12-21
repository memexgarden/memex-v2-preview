import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, relative, resolve, sep } from 'node:path'
import { build } from 'esbuild'
import {
    APP_SHELL_ROUTES,
    DASHBOARD_ASK_APP_SHELL_PATH,
    DEFAULT_APP_SHELL_PATH,
} from '../../client/touchpoints/web/edge/cloudflare-pages-runtime.js'
import { DASHBOARD_PATH } from '../../client/src/features/app-entry-points/paths'
import {
    buildAppShellManifestFromDist,
    readDashboardAskAssets,
    readWebsiteEntryAssets,
    renderAppShell,
} from './app-shell-manifest.mjs'
import {
    writeMobileSavedPageShell,
    writeMobileSidebarShell,
} from './mobile-saved-page-shell.mjs'
import { readReleaseVersionConfig } from './release-version.mjs'

const repoRoot = resolve(import.meta.dirname, '../..')
const outDir = resolve(repoRoot, 'dist/client/web-hosted-app')
const appEntryPath = '/_app-entry/index.html'
const assetAliases = [
    ['/files/', '/public/files/'],
    ['/images/', '/public/files/images/'],
]

async function writeOutput(path: string, content: string) {
    const outputPath = resolve(outDir, `.${path}`)
    await mkdir(dirname(outputPath), { recursive: true })
    await writeFile(outputPath, content)
}

async function listAppAssetPaths() {
    const paths = new Set<string>()
    for (const entry of await readdir(outDir, {
        recursive: true,
        withFileTypes: true,
    })) {
        if (!entry.isFile()) continue
        const path = relative(outDir, resolve(entry.parentPath, entry.name))
        if (path.startsWith('_') && path !== appEntryPath.slice(1)) continue

        const urlPath = `/${path.split(sep).map(encodeURIComponent).join('/')}`
        paths.add(urlPath)
        if (urlPath.endsWith('/index.html')) {
            const directory = urlPath.slice(0, -'/index.html'.length)
            paths.add(directory)
            paths.add(`${directory}/`)
        } else if (urlPath.endsWith('.html')) {
            paths.add(urlPath.slice(0, -'.html'.length))
        }

        for (const [alias, destination] of assetAliases) {
            if (urlPath.startsWith(destination)) {
                paths.add(`${alias}${urlPath.slice(destination.length)}`)
            }
        }
    }
    return [...paths].sort()
}

const target = 'web-app'
const [entryAssets, template, { version }] = await Promise.all([
    readWebsiteEntryAssets(outDir, target),
    readFile(
        resolve(
            repoRoot,
            'client/touchpoints/self-hosting/web/index.template.html',
        ),
        'utf8',
    ),
    readReleaseVersionConfig(repoRoot),
])
const askAssets = await readDashboardAskAssets(outDir, target, entryAssets)
const shell = renderAppShell(template, entryAssets)

await Promise.all([
    ...[appEntryPath, DEFAULT_APP_SHELL_PATH, ...APP_SHELL_ROUTES.values()].map(
        (path) => writeOutput(path, shell),
    ),
    writeOutput(
        DASHBOARD_ASK_APP_SHELL_PATH,
        renderAppShell(template, entryAssets, askAssets),
    ),
    writeMobileSavedPageShell(outDir),
    writeMobileSidebarShell(outDir),
])

const [appShellManifest, headers] = await Promise.all([
    buildAppShellManifestFromDist({
        outDir,
        shellPath: APP_SHELL_ROUTES.get(DASHBOARD_PATH)?.slice(1),
        target,
        releaseVersion: version,
    }),
    readFile(resolve(outDir, '_headers'), 'utf8'),
])
await Promise.all([
    writeOutput(
        '/app-shell/manifest.json',
        `${JSON.stringify(appShellManifest, null, 4)}\n`,
    ),
    writeOutput(
        '/_headers',
        `${headers.trimEnd()}\n${['/_app-entry', '/_app-entry/*']
            .map(
                (path) =>
                    `${path}\n  Cache-Control: max-age=0, no-cache, no-store, must-revalidate\n  X-Robots-Tag: noindex, nofollow`,
            )
            .join('\n')}\n`,
    ),
    writeOutput(
        '/_redirects',
        `${assetAliases.map(([alias, destination]) => `${alias}* ${destination}:splat 200`).join('\n')}\n`,
    ),
    writeOutput(
        '/_routes.json',
        `${JSON.stringify({ version: 1, include: ['/*'], exclude: [] }, null, 4)}\n`,
    ),
    rm(resolve(outDir, '.vite'), { recursive: true, force: true }),
])

await build({
    entryPoints: [
        resolve(
            repoRoot,
            'client/touchpoints/web/edge/cloudflare-pages-worker.js',
        ),
    ],
    outfile: resolve(outDir, '_worker.js'),
    bundle: true,
    format: 'esm',
    platform: 'browser',
    define: {
        MEMEX_HOSTED_APP_ASSET_PATHS: JSON.stringify(await listAppAssetPaths()),
    },
})
