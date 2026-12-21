import { compile, optimize } from '@tailwindcss/node'
import { Scanner } from '@tailwindcss/oxide'
import { createHash } from 'crypto'
import { readFileSync, statSync } from 'fs'
import { extname, posix, resolve } from 'path'
import type { Plugin } from 'vite'
import { UI_CHUNK_SHEETS_KEY } from '../../src/features/ui-theme/chunk-sheets'
import { undoShadowRootCssEdits } from '../../src/features/ui-theme/shadow-root-css-edits'
import { clientDir, repoRoot } from '../paths'
import { toShadowRootStyles } from './shadow-root-styles'
import {
    type CssItem,
    parseTopLevelCssItems,
    TAILWIND_UTILITY_LAYER_DECLARATION,
    transformTailwindResponsiveLayers,
} from './tailwind-responsive-layers'

/**
 * Ships Tailwind utilities per output chunk instead of in one stylesheet.
 *
 * The foundation sheet (`theme.css`: tokens, reset, fonts, `@property`) carries
 * no scanned utilities. Every chunk gets a sheet with the utilities of exactly
 * the source files in that chunk, so a screen or lazy chunk brings what it can
 * render and nothing else. The sheets compose because
 * `tailwind-responsive-layers.ts` splits utilities into cascade layers that
 * `theme.css` declares in order.
 *
 * - `document`: the sheet is a CSS asset registered in the chunk's
 *   `viteMetadata.importedCss`, so HTML entries link it, dynamic imports
 *   preload it and the manifest lists it in `css`.
 * - `shadow-root`: UI renders in shadow roots on a host page, where no
 *   stylesheet link reaches it. The sheet goes through the shadow-root
 *   transform and is embedded in the chunk as a registration that
 *   `ui-theme/shadow-root-styles.ts` applies to every root and document.
 * - `none`: the build renders no Tailwind UI.
 *
 * `vite serve` has no chunks: one sheet of every source file is appended to
 * each foundation stylesheet the dev server compiles.
 */
export type ChunkUtilitiesMode = 'document' | 'shadow-root' | 'none'

const THEME_PATH = resolve(clientDir, 'src/features/core/ui/theme.css')
const SHADOW_ROOT_STYLES_MODULE = '/src/features/ui-theme/shadow-root-styles.ts'
const SCANNABLE_EXTENSIONS = new Set(['ts', 'tsx', 'js', 'jsx', 'mjs', 'html'])
const CSS_MODULE_ID = /\.css(?:\?|$)|&lang\.css/
const SHADOW_ROOT_INLINE_CSS_ID =
    /\.css\?(?=.*\binline\b)(?=.*\bmemex-shadow-root\b)/

const MAX_CACHED_SHEETS = 300

/** `raw` is the compiled CSS for the dev server, which Vite processes further. */
type SheetOutput = 'raw' | 'optimized' | 'minified'

const DEV_SCAN_SOURCES = [
    { base: clientDir, pattern: 'src', negated: false },
    { base: clientDir, pattern: 'touchpoints', negated: false },
    { base: repoRoot, pattern: 'common/src', negated: false },
    // The Expo app and the agent plugins ship no web CSS.
    { base: clientDir, pattern: 'touchpoints/mobile', negated: true },
    { base: clientDir, pattern: 'touchpoints/agent-plugins', negated: true },
]

function isLayerOrderStatement(item: CssItem) {
    return item.kind === 'statement' && /^@layer\b/.test(item.raw)
}

// The layers whose blocks list custom property declarations, one per line.
const DECLARATION_LAYER_HEADER = /^@layer\s+(?:theme|properties)$/
const CUSTOM_PROPERTY_DECLARATION = /^--[\w-]+\s*:.*;$/

function getDeclarationLines(item: CssItem) {
    return DECLARATION_LAYER_HEADER.test(item.header)
        ? item.body
              .split('\n')
              .map((line) => line.trim())
              .filter((line) => CUSTOM_PROPERTY_DECLARATION.test(line))
        : []
}

/**
 * A sheet's `theme` and `properties` blocks list every token or property that
 * its utilities use. Drops the declarations the foundation already carries; a
 * block with nothing left goes away.
 */
function dropKnownDeclarations(item: CssItem, known: Set<string>) {
    if (!DECLARATION_LAYER_HEADER.test(item.header)) {
        return item.raw
    }
    const lines = item.raw.split('\n').filter((line) => !known.has(line.trim()))
    const raw = lines.join('\n')
    return getDeclarationLines({ ...item, body: raw }).length > 0 ? raw : null
}

function modifiedTimes(files: Iterable<string>) {
    const times = new Map<string, number>()
    for (const file of files) {
        try {
            times.set(file, statSync(file).mtimeMs)
        } catch {
            times.set(file, -1)
        }
    }
    return times
}

interface Foundation {
    /** Top-level rules the foundation sheet already carries. */
    items: Set<string>
    /** The custom property declarations of its `theme` and `properties` layers. */
    declarations: Set<string>
    dependencies: Map<string, number>
}

/**
 * Compiles utilities against `theme.css` and keeps only what the foundation
 * sheet does not already carry.
 */
class UtilitySheets {
    private foundation: Foundation | null = null
    private loadingFoundation: Promise<Foundation> | null = null
    private readonly sheets = new Map<string, string>()
    private readonly fileCandidates = new Map<
        string,
        { mtimeMs: number; size: number; candidates: string[] }
    >()
    private readonly scanner = new Scanner({})

    /** A new compiler: `build` is cumulative across calls on one compiler. */
    private async compileTheme() {
        const dependencies = new Set<string>()
        const compiler = await compile(
            `@import ${JSON.stringify(THEME_PATH)};`,
            {
                base: clientDir,
                onDependency: (file) => dependencies.add(file),
                shouldRewriteUrls: true,
            },
        )
        return { compiler, dependencies }
    }

    private async loadFoundation(): Promise<Foundation> {
        const { compiler, dependencies } = await this.compileTheme()
        const items = parseTopLevelCssItems(compiler.build([]))
        this.sheets.clear()
        return {
            items: new Set(items.map((item) => item.raw)),
            declarations: new Set(items.flatMap(getDeclarationLines)),
            dependencies: modifiedTimes(dependencies),
        }
    }

    private isFoundationStale(foundation: Foundation) {
        for (const [file, mtimeMs] of foundation.dependencies) {
            if (modifiedTimes([file]).get(file) !== mtimeMs) {
                return true
            }
        }
        return false
    }

    private async getFoundation(): Promise<Foundation> {
        if (this.foundation && !this.isFoundationStale(this.foundation)) {
            return this.foundation
        }
        this.loadingFoundation ??= this.loadFoundation()
            .then((foundation) => {
                this.foundation = foundation
                return foundation
            })
            .finally(() => {
                this.loadingFoundation = null
            })
        return this.loadingFoundation
    }

    /** The candidates of one source file; unchanged files come from the cache. */
    getFileCandidates(file: string): string[] {
        let stat
        try {
            stat = statSync(file)
        } catch {
            return []
        }
        const cached = this.fileCandidates.get(file)
        if (cached?.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
            return cached.candidates
        }
        const candidates = [
            ...new Set(
                this.scanner
                    .getCandidatesWithPositions({
                        content: readFileSync(file, 'utf8'),
                        extension: extname(file).slice(1),
                    })
                    .map(({ candidate }) => candidate),
            ),
        ]
        this.fileCandidates.set(file, {
            mtimeMs: stat.mtimeMs,
            size: stat.size,
            candidates,
        })
        return candidates
    }

    /**
     * The sheet for a set of candidates: the theme tokens, utilities and
     * `@property` rules that the foundation does not carry, split into the
     * responsive layers. Empty when no utility matched.
     */
    async buildSheet(
        candidates: Iterable<string>,
        output: SheetOutput,
    ): Promise<string> {
        const sorted = [...new Set(candidates)].sort()
        const key = createHash('sha1')
            .update(`${output}\n${sorted.join(' ')}`)
            .digest('hex')
        const foundation = await this.getFoundation()
        const cached = this.sheets.get(key)
        if (cached != null) {
            return cached
        }

        const { compiler } = await this.compileTheme()
        // The foundation already has the base layer, fonts and every rule that
        // no utility changes. Layer order statements stay, so a sheet that a
        // browser applies before the foundation still orders its layers.
        const rules: string[] = []
        let hasRules = false
        for (const item of parseTopLevelCssItems(compiler.build(sorted))) {
            if (isLayerOrderStatement(item)) {
                rules.push(item.raw)
            } else if (!foundation.items.has(item.raw)) {
                const raw = dropKnownDeclarations(item, foundation.declarations)
                if (raw != null) {
                    rules.push(raw)
                    hasRules = true
                }
            }
        }
        let sheet = ''
        if (hasRules) {
            sheet = transformTailwindResponsiveLayers(rules.join('\n'))
            if (output !== 'raw') {
                sheet = optimize(sheet, { minify: output === 'minified' }).code
            }
        }
        if (this.sheets.size >= MAX_CACHED_SHEETS) {
            // Watch builds produce a new sheet for every edit.
            this.sheets.delete(this.sheets.keys().next().value!)
        }
        this.sheets.set(key, sheet)
        return sheet
    }
}

function getChunkSourceFiles(chunk: {
    moduleIds: string[]
    facadeModuleId?: string | null
}) {
    const files = new Set<string>()
    for (const id of [...chunk.moduleIds, chunk.facadeModuleId]) {
        if (!id || id.startsWith('\0')) {
            continue
        }
        const file = id.split('?')[0]
        if (
            file.includes('/node_modules/') ||
            !SCANNABLE_EXTENSIONS.has(extname(file).slice(1))
        ) {
            continue
        }
        files.add(file)
    }
    return [...files]
}

/** Runs in the chunk: hands the sheet to `ui-theme/shadow-root-styles.ts`. */
function createRegistrationCode(sheet: string) {
    return `;(function(s){var g=globalThis,k=Symbol.for(${JSON.stringify(UI_CHUNK_SHEETS_KEY)}),r=g[k]||(g[k]={sheets:[],listeners:[]});r.sheets.push(s);for(var i=0;i<r.listeners.length;i++)r.listeners[i](s)})(${sheet});`
}

interface BundleChunk {
    fileName: string
    moduleIds: string[]
    facadeModuleId?: string | null
    isEntry: boolean
    imports: string[]
    dynamicImports: string[]
}

/**
 * Returns utility candidates by chunk file name. Both entry chunks and other
 * chunks can supply candidates for a sheet.
 *
 * - An entry chunk: its own modules and its whole static import closure,
 *   because a page loads them together.
 * - Any other chunk: its own modules only, minus the candidates every entry
 *   that can reach it (statically or dynamically) has already loaded. An
 *   import then loads the sheets of the chunks it brings, and a candidate
 *   repeats only between non-entry chunks that share it.
 */
function planChunkCandidates(
    chunks: Record<string, BundleChunk>,
    getOwnCandidates: (chunk: BundleChunk) => Set<string>,
) {
    const list = Object.values(chunks)
    const walk = (root: BundleChunk, followDynamic: boolean) => {
        const seen = new Set<BundleChunk>([root])
        for (const chunk of seen) {
            const names = followDynamic
                ? [...chunk.imports, ...chunk.dynamicImports]
                : chunk.imports
            for (const name of names) {
                const next = chunks[name]
                if (next) {
                    seen.add(next)
                }
            }
        }
        return seen
    }
    const own = new Map(list.map((chunk) => [chunk, getOwnCandidates(chunk)]))

    const entries = list
        .filter((chunk) => chunk.isEntry)
        .map((root) => {
            const candidates = new Set<string>()
            for (const chunk of walk(root, false)) {
                for (const candidate of own.get(chunk)!) {
                    candidates.add(candidate)
                }
            }
            return { root, candidates, reachable: walk(root, true) }
        })

    const plan = new Map<string, Set<string>>()
    for (const chunk of list) {
        const entry = entries.find(({ root }) => root === chunk)
        if (entry) {
            plan.set(chunk.fileName, entry.candidates)
            continue
        }
        const loaders = entries.filter(({ reachable }) => reachable.has(chunk))
        const candidates = new Set(
            [...own.get(chunk)!].filter(
                (candidate) =>
                    !(
                        loaders.length > 0 &&
                        loaders.every((loader) =>
                            loader.candidates.has(candidate),
                        )
                    ),
            ),
        )
        plan.set(chunk.fileName, candidates)
    }
    return plan
}

function createBuildPlugin({
    mode,
    minify,
}: {
    mode: Exclude<ChunkUtilitiesMode, 'none'>
    minify: boolean
}): Plugin {
    const sheets = new UtilitySheets()
    let hasShadowRootStyles = false
    // Stylesheets that `ui-theme/shadow-root-styles.ts` inlines into roots.
    const shadowRootInlinedCss = new Set<string>()
    // Document stylesheets of a shadow-root build, which no page links.
    const unlinkedDocumentCss = new Set<string>()
    let plan: Map<string, Set<string>> | null = null

    return {
        name: 'memex-chunk-utilities',
        apply: 'build',
        // After `vite:css-post`, so the sheet follows the chunk's own CSS in
        // `importedCss`.
        enforce: 'post',
        buildEnd() {
            const moduleIds = [...this.getModuleIds()]
            hasShadowRootStyles = moduleIds.some((id) =>
                id.endsWith(SHADOW_ROOT_STYLES_MODULE),
            )
            shadowRootInlinedCss.clear()
            for (const id of moduleIds) {
                if (SHADOW_ROOT_INLINE_CSS_ID.test(id)) {
                    shadowRootInlinedCss.add(id.split('?')[0])
                }
            }
        },
        renderStart() {
            plan = null
            unlinkedDocumentCss.clear()
        },
        async renderChunk(code, chunk, outputOptions, meta) {
            // Nothing applies a registered sheet without this module.
            if (mode === 'shadow-root' && !hasShadowRootStyles) {
                return null
            }
            if (mode === 'shadow-root') {
                // A plain `import './x.css'` styles the web app's document.
                // Here the UI renders in shadow roots on a host page, so the
                // stylesheet has to reach them through `?inline&memex-shadow-root`
                // in `ui-theme/shadow-root-styles.ts`. Its document file is
                // dropped: preloading it would put an extension URL that is
                // not web-accessible into the host page, which fails the
                // dynamic import.
                for (const id of chunk.moduleIds) {
                    const file = id.split('?')[0]
                    if (
                        id === file &&
                        CSS_MODULE_ID.test(id) &&
                        !shadowRootInlinedCss.has(file)
                    ) {
                        this.error(
                            `${file} is imported as a document stylesheet in a shadow-root build; also import it with ?inline&memex-shadow-root in ui-theme/shadow-root-styles.ts.`,
                        )
                    }
                }
                for (const fileName of chunk.viteMetadata!.importedCss) {
                    unlinkedDocumentCss.add(fileName)
                }
                chunk.viteMetadata!.importedCss.clear()
            }
            // The sheet is made here, before the chunk hashes are final, so a
            // changed sheet name changes the hash of the chunk it belongs to
            // and of every chunk that imports that chunk. `meta.chunks` is the
            // whole rendered graph.
            plan ??= planChunkCandidates(
                meta.chunks as unknown as Record<string, BundleChunk>,
                (graphChunk) => {
                    const candidates = new Set<string>()
                    for (const file of getChunkSourceFiles(graphChunk)) {
                        for (const candidate of sheets.getFileCandidates(
                            file,
                        )) {
                            candidates.add(candidate)
                        }
                    }
                    return candidates
                },
            )
            const candidates = plan.get(chunk.fileName)
            if (!candidates) {
                this.error(
                    `${chunk.fileName} is missing from the rendered chunk graph.`,
                )
            }
            const sheet = await sheets.buildSheet(
                candidates,
                minify ? 'minified' : 'optimized',
            )
            if (!sheet) {
                return null
            }

            if (mode === 'shadow-root') {
                // A root applies the sheet after its foundation styles, which
                // declare the layer order.
                const rules = parseTopLevelCssItems(sheet)
                    .filter((item) => !isLayerOrderStatement(item))
                    .map((item) => item.raw)
                    .join('')
                const styles = toShadowRootStyles(rules)
                if (
                    undoShadowRootCssEdits(
                        styles.shadowRootCss,
                        styles.documentCssEdits,
                    ) !== rules
                ) {
                    this.error(
                        `${chunk.fileName}: the document CSS edits do not restore the chunk stylesheet.`,
                    )
                }
                return {
                    code: `${code}\n${createRegistrationCode(
                        JSON.stringify({
                            css: styles.shadowRootCss,
                            propertyDeclarations: styles.propertyDeclarations,
                            documentCssEdits: styles.documentCssEdits,
                        }),
                    )}\n`,
                    map: null,
                }
            }

            // Vite inlines the CSS of a script bundle into the script, because
            // its page has no link for a stylesheet file; so does this.
            if (outputOptions.format === 'iife') {
                return {
                    code: `${code}\n;(function(){var s=document.createElement('style');s.textContent=${JSON.stringify(sheet)};document.head.appendChild(s)})();\n`,
                    map: null,
                }
            }

            const referenceId = this.emitFile({
                type: 'asset',
                name: `${chunk.name}.utilities.css`,
                source: sheet,
            })
            const fileName = this.getFileName(referenceId)
            chunk.viteMetadata!.importedCss.add(fileName)
            // Documents that the bundle styles itself (an iframe, a shadow
            // root) link the sheet from the registry. A chunk finds its sheet
            // next to it, whatever the base URL is.
            if (hasShadowRootStyles && outputOptions.format === 'es') {
                const href = posix.relative(
                    posix.dirname(chunk.fileName),
                    fileName,
                )
                return {
                    code: `${code}\n${createRegistrationCode(
                        `{href:new URL(${JSON.stringify(href)},import.meta.url).href}`,
                    )}\n`,
                    map: null,
                }
            }
            return null
        },
        generateBundle(_options, bundle) {
            for (const fileName of unlinkedDocumentCss) {
                delete bundle[fileName]
            }
        },
    }
}

/**
 * The dev server's one sheet: every source file of `client/src`,
 * `client/touchpoints` (not mobile) and `common/src`, appended to each
 * foundation stylesheet. Files that Vite watches for the foundation module
 * make the sheet update through the same CSS hot update Tailwind uses.
 */
function createDevPlugin(): Plugin {
    const sheets = new UtilitySheets()
    const candidates = new Set<string>()
    let scanner: Scanner | null = null

    return {
        name: 'memex-dev-utilities',
        apply: 'serve',
        // Registered after Tailwind and the responsive layers, so this sees
        // the compiled foundation.
        enforce: 'pre',
        async transform(code, id) {
            if (
                !CSS_MODULE_ID.test(id) ||
                !code.includes(TAILWIND_UTILITY_LAYER_DECLARATION)
            ) {
                return null
            }
            scanner ??= new Scanner({ sources: DEV_SCAN_SOURCES })
            for (const candidate of scanner.scan()) {
                candidates.add(candidate)
            }
            for (const file of scanner.files) {
                this.addWatchFile(file)
            }
            for (const glob of scanner.globs) {
                if (glob.pattern[0] !== '!') {
                    this.addWatchFile(
                        posix.join(glob.base.replace(/\\/g, '/'), glob.pattern),
                    )
                }
            }
            const sheet = await sheets.buildSheet(candidates, 'raw')
            return { code: `${code}\n${sheet}`, map: null }
        },
    }
}

export function createChunkUtilitiesPlugins({
    mode,
    minify,
}: {
    mode: ChunkUtilitiesMode
    minify: boolean
}): Plugin[] {
    if (mode === 'none') {
        return []
    }
    return [createBuildPlugin({ mode, minify }), createDevPlugin()]
}
