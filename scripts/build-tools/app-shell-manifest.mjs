import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

// Vite uses source paths for dynamic entries and the configured chunk name
// when several of those entries are coalesced. All other dynamic edges stay lazy.
const DASHBOARD_BOOT_SOURCES = new Set([
    'touchpoints/web/app-main.tsx',
    'touchpoints/web/app-render.tsx',
    'touchpoints/web/dashboard-boot.ts',
    'touchpoints/web/frontend-app.ts',
    'touchpoints/web/web-platform-setup.ts',
    'src/features/dashboard/ui/index.tsx',
    'src/features/search/ui/search-container/index.tsx',
])

// The Ask route and the chat view it renders: app-main loads both at boot on
// the Ask route, so the Ask shell preloads their chunk graph.
const DASHBOARD_ASK_ROUTE =
    'src/features/dashboard/ui/routes/dashboard-ai-chat-route.tsx'

function isDashboardBootChunkName(name) {
    return (
        typeof name === 'string' &&
        /^(?:dashboard-runtime|web-shared)(?:-\d+)?$/.test(name)
    )
}

/**
 * The assets a page of `target` loads at start. `styles` lists the foundation
 * sheet and every per-chunk utility sheet (`*.utilities-<hash>.css`) of the
 * chunks it loads statically or, for the dashboard, at boot; a chunk's sheet is
 * in its manifest `css`. Sheets of lazy chunks reach the page through Vite's
 * preload when the chunk loads.
 *
 * `manifestName` is the file in `.vite/` when it differs from the target
 * (`manifest` in a build without a per-target manifest).
 */
export async function readWebsiteEntryAssets(
    outDir,
    target,
    manifestName = target,
) {
    /** @type {import('vite').Manifest} */
    const manifest = JSON.parse(
        await readFile(
            resolve(outDir, '.vite', `${manifestName}.json`),
            'utf8',
        ),
    )
    const entry = Object.values(manifest).find((chunk) => chunk.isEntry)
    if (!entry) {
        throw new Error(`Missing Vite entry in the ${target} build`)
    }

    const chunks = new Set([entry])
    /** @type {Set<string>} */
    const styles = new Set()
    const includeDashboard = target === 'web' || target === 'web-app'
    for (const chunk of chunks) {
        for (const key of chunk.imports ?? []) {
            chunks.add(manifest[key])
        }
        if (includeDashboard) {
            for (const key of chunk.dynamicImports ?? []) {
                const imported = manifest[key]
                if (
                    imported &&
                    (DASHBOARD_BOOT_SOURCES.has(key) ||
                        isDashboardBootChunkName(imported.name))
                ) {
                    chunks.add(imported)
                }
            }
        }
        for (const css of chunk.css ?? []) {
            styles.add(`/${css}`)
        }
    }

    const fontPreloads = []
    if (target === 'web' || target === 'web-app') {
        const fonts = Object.values(manifest).filter(({ file }) =>
            /^assets\/CalSansVF-[\w-]+\.woff2$/.test(file),
        )
        if (fonts.length !== 1) {
            throw new Error(
                `Expected one hashed CalSansVF font in the web manifest, found ${fonts.length}`,
            )
        }
        fontPreloads.push(`/${fonts[0].file}`)
    }

    return {
        fontPreloads,
        entryUrl: `/${entry.file}`,
        modulePreloads: [...chunks]
            .filter((chunk) => chunk !== entry)
            .map((chunk) => `/${chunk.file}`),
        styles: [...styles],
    }
}

/**
 * The chunks and sheets of the Ask route beyond `loaded` (the entry,
 * modulepreloads and styles of the dashboard shell): the static import graph of
 * the route and chat view, as Vite's preload loads it for their dynamic import.
 */
export async function readDashboardAskAssets(
    outDir,
    target,
    loaded,
    manifestName = target,
) {
    /** @type {import('vite').Manifest} */
    const manifest = JSON.parse(
        await readFile(
            resolve(outDir, '.vite', `${manifestName}.json`),
            'utf8',
        ),
    )
    // Vite can coalesce the chat view into a shared "ui" chunk. Scope the
    // name to app-main's lazy imports since many features have a ui directory.
    const appMain = manifest['touchpoints/web/app-main.tsx']
    const chatKeys = (appMain?.dynamicImports ?? []).filter(
        (key) =>
            key === 'src/features/agent-chat/ui/index.tsx' ||
            (!manifest[key].src && manifest[key].name === 'ui'),
    )
    const route = manifest[DASHBOARD_ASK_ROUTE]
    if (!route || chatKeys.length !== 1) {
        throw new Error(
            `Expected one Ask route and one chat view in the ${target} build`,
        )
    }
    const chunks = new Set([route, manifest[chatKeys[0]]])
    /** @type {Set<string>} */
    const styles = new Set()
    for (const chunk of chunks) {
        for (const key of chunk.imports ?? []) {
            chunks.add(manifest[key])
        }
        for (const css of chunk.css ?? []) {
            styles.add(`/${css}`)
        }
    }
    const skip = new Set([
        loaded.entryUrl,
        ...loaded.modulePreloads,
        ...loaded.styles,
    ])
    return {
        modulePreloads: [...chunks]
            .map((chunk) => `/${chunk.file}`)
            .filter((url) => !skip.has(url)),
        styles: [...styles].filter((url) => !skip.has(url)),
    }
}

export async function buildAppShellManifestFromDist({
    outDir,
    releaseVersion,
    shellPath = 'index.html',
    target = 'web',
    manifestName = target,
}) {
    const shellHtml = await readFile(resolve(outDir, shellPath), 'utf8')
    const { entryUrl, modulePreloads, styles, fontPreloads } =
        await readWebsiteEntryAssets(outDir, target, manifestName)
    if (!shellHtml.includes(`src="${entryUrl}"`)) {
        throw new Error(
            'Dashboard shell and website build have different entries',
        )
    }
    const assets = [
        entryUrl,
        ...modulePreloads,
        ...styles,
        ...fontPreloads,
    ].sort()
    const version = `${releaseVersion}-${createHash('sha256')
        .update(JSON.stringify({ shellHtml, assets }))
        .digest('hex')
        .slice(0, 12)}`

    return {
        enabled: true,
        protocolVersion: 1,
        version,
        shellUrl: '/dashboard',
        entryUrls: [entryUrl],
        assets,
        createdAt: new Date().toISOString(),
    }
}

export const buildFontPreloadTag = (href) =>
    `<link rel="preload" href="${href}" as="font" type="font/woff2" crossorigin />`

/**
 * @param {{fontPreloads?: string[], modulePreloads: string[], styles: string[]}} entry
 * @param {{modulePreloads: string[], styles: string[]}} [ask]
 */
export function buildEntryLinks(entry, ask) {
    return [
        ...(entry.fontPreloads ?? []).map(buildFontPreloadTag),
        ...[...entry.modulePreloads, ...(ask?.modulePreloads ?? [])].map(
            (url) => `<link rel="modulepreload" crossorigin href="${url}" />`,
        ),
        ...entry.styles.map(
            (url) => `<link rel="stylesheet" crossorigin href="${url}" />`,
        ),
        // Vite applies these sheets when Ask loads, without blocking first paint.
        ...(ask?.styles ?? []).map(
            (url) =>
                `<link rel="preload" as="style" crossorigin href="${url}" />`,
        ),
    ]
}

/**
 * @param {string} template
 * @param {Awaited<ReturnType<typeof readWebsiteEntryAssets>>} entry
 * @param {Awaited<ReturnType<typeof readDashboardAskAssets>>} [ask]
 */
export function renderAppShell(template, entry, ask) {
    const html = template
        .replace('{{STYLES}}', buildEntryLinks(entry, ask).join('\n        '))
        .replace('{{ENTRY}}', entry.entryUrl)
    if (html.includes('{{')) {
        throw new Error('Web template contains unresolved placeholders')
    }
    return html
}
