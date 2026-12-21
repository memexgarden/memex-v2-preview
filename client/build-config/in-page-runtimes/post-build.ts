import {
    mkdir,
    readdir,
    readFile,
    rename,
    rm,
    stat,
    writeFile,
} from 'fs/promises'
import { dirname, posix, resolve } from 'path'
import { build, type Rollup } from 'vite'
import { createAliases } from '../aliases'
import { SAVE_URL_RUNTIME_BUNDLE_FILE_NAME } from '../constants'
import type { BuildContext } from '../context'
import { isMissingFileError } from '../fs-errors'
import { clientDir } from '../paths'
import {
    buildSaveUrlRuntimeManifest,
    buildSidebarRuntimeManifest,
    getSha256Digests,
    writeBrotliJavaScriptFile,
    type SidebarRuntimeDrawerStageManifest,
    type SidebarRuntimeStageManifest,
    type SidebarRuntimeStagesManifest,
} from '../plugins/runtime-bundles'
import {
    SIDEBAR_RUNTIME_DRAWER_CHUNK_DIR,
    SIDEBAR_RUNTIME_DRAWER_CHUNK_NAME,
    SIDEBAR_RUNTIME_DRAWER_META_FILE_NAME,
    SIDEBAR_RUNTIME_STAGING_DIR_NAME,
    type SidebarRuntimeDrawerBuildMeta,
    type SidebarRuntimeStage,
} from './sidebar-runtime-stages'

// Each runtime is built into the web dist next to the web app. The post-build
// steps publish a versioned copy with a manifest and patch the web `_headers`.

const IMMUTABLE_HEADER = '  Cache-Control: public, max-age=31536000, immutable'
const NO_CACHE_HEADER =
    '  Cache-Control: max-age=0, no-cache, no-store, must-revalidate'

export function getSidebarRuntimeStagingDir(
    ctx: Pick<BuildContext, 'webDistDir'>,
) {
    return resolve(ctx.webDistDir, SIDEBAR_RUNTIME_STAGING_DIR_NAME, 'build')
}

async function fileExists(path: string) {
    try {
        await stat(path)
        return true
    } catch (error) {
        if (isMissingFileError(error)) {
            return false
        }
        throw error
    }
}

async function hasFileContent(path: string, content: string) {
    try {
        const { size } = await stat(path)
        return (
            size === Buffer.byteLength(content) &&
            (await readFile(path, 'utf8')) === content
        )
    } catch (error) {
        if (isMissingFileError(error)) {
            return false
        }
        throw error
    }
}

// Only deployed builds need the `.br` copies: the dev server compresses each
// response itself (`serveJavaScriptContent`). A watch build drops the stale
// copy instead of writing a quality-11 one on every rebuild.
async function writeBrotliCopy(
    path: string,
    content: string,
    options: { isWatchBuild: boolean },
) {
    if (options.isWatchBuild) {
        await rm(`${path}.br`, { force: true })
        return
    }
    await writeBrotliJavaScriptFile(path, content)
}

// Stages and chunks are content-versioned, so a watch rebuild leaves most of
// them as they are and skips writing those.
async function publishJavaScriptFile(
    path: string,
    content: string,
    options: { isWatchBuild: boolean },
) {
    if (options.isWatchBuild && (await hasFileContent(path, content))) {
        return
    }
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, content)
    await writeBrotliCopy(path, content, options)
}

/** The chunk and every chunk it statically requires, the chunk itself first. */
function getStaticClosure(
    graph: Record<string, string[]>,
    chunkId: string,
): string[] {
    const closure: string[] = []
    const visit = (id: string) => {
        if (closure.includes(id)) {
            return
        }
        closure.push(id)
        for (const dependency of graph[id] ?? []) {
            visit(dependency)
        }
    }
    visit(chunkId)
    return closure
}

// `sidebar-runtime-chunks/foo-abc.js` publishes as
// `/sidebar-runtime/chunks/foo-abc.js`.
function getPublishedChunkPath(chunkId: string) {
    const prefix = `${SIDEBAR_RUNTIME_DRAWER_CHUNK_DIR}/`
    const relativePath = chunkId.startsWith(prefix)
        ? chunkId.slice(prefix.length)
        : null
    if (
        !relativePath ||
        posix.normalize(relativePath) !== relativePath ||
        relativePath.startsWith('../')
    ) {
        throw new Error(
            `Sidebar runtime drawer chunk "${chunkId}" is outside ${prefix}`,
        )
    }
    return `chunks/${relativePath}`
}

/**
 * Builds the classic script that installs the chunk registry. It runs before
 * the core script's chunks, which register with it.
 */
async function buildSidebarChunkRegistryPrelude(
    ctx: Pick<BuildContext, 'mode'>,
): Promise<string> {
    const output = await build({
        configFile: false,
        mode: ctx.mode,
        logLevel: 'warn',
        resolve: {
            alias: createAliases({
                isExtensionBuild: false,
            }),
        },
        build: {
            write: false,
            minify: ctx.mode === 'production',
            emptyOutDir: false,
            rollupOptions: {
                input: resolve(
                    clientDir,
                    'touchpoints/in-page-runtimes/sidebar-runtime/chunk-registry-prelude.ts',
                ),
                output: { format: 'iife', codeSplitting: false },
            },
        },
    })
    const outputs = (
        Array.isArray(output) ? output : [output]
    ) as Rollup.RollupOutput[]
    const chunks = outputs.flatMap((result) =>
        result.output.filter(
            (item): item is Rollup.OutputChunk => item.type === 'chunk',
        ),
    )
    if (chunks.length !== 1) {
        throw new Error(
            `The sidebar chunk registry prelude built into ${chunks.length} chunks`,
        )
    }
    return chunks[0].code
}

/**
 * Publishes the built core and drawer stages as one versioned runtime with
 * its manifest.
 */
async function publishSidebarRuntimeStages(
    ctx: BuildContext,
    options: { isWatchBuild: boolean },
) {
    const { webDistDir, releaseVersionConfig, sidebarRuntimeBaseUrl } = ctx
    const buildDir = getSidebarRuntimeStagingDir(ctx)
    const metaPath = resolve(buildDir, SIDEBAR_RUNTIME_DRAWER_META_FILE_NAME)
    if (options.isWatchBuild && !(await fileExists(metaPath))) {
        return
    }

    const meta = JSON.parse(
        await readFile(metaPath, 'utf8'),
    ) as SidebarRuntimeDrawerBuildMeta
    const readChunk = (chunkId: string) =>
        readFile(resolve(buildDir, chunkId), 'utf8')
    const drawerChunkId =
        meta.namedChunkIds?.[SIDEBAR_RUNTIME_DRAWER_CHUNK_NAME]
    if (!drawerChunkId) {
        throw new Error('The sidebar runtime build has no drawer chunk')
    }
    // The core script defines the entry's static dependencies, then the
    // entry, which runs itself. The chunk registry comes first: every chunk
    // registers with it.
    const coreChunkIds = getStaticClosure(meta.staticGraph, meta.entryChunkId)
    const coreChunkIdSet = new Set(coreChunkIds)
    const core = [
        await buildSidebarChunkRegistryPrelude(ctx),
        ...(await Promise.all(
            [...coreChunkIds.slice(1), meta.entryChunkId].map(readChunk),
        )),
    ].join('\n')
    const drawer = await readChunk(drawerChunkId)
    const lazyChunkIds = meta.chunks
        .filter((chunkId) => !coreChunkIdSet.has(chunkId))
        .sort()
    const lazyChunks = await Promise.all(
        lazyChunkIds.map(async (chunkId) => ({
            chunkId,
            publishedPath: getPublishedChunkPath(chunkId),
            source: await readChunk(chunkId),
        })),
    )

    // One version covers both stages and every chunk, so the app never pairs
    // a core stage with a drawer of another build.
    const { hex } = getSha256Digests(
        [core, drawer, ...lazyChunks.map((chunk) => chunk.source)].join('\n'),
    )
    const version = `${releaseVersionConfig.version}-${hex.slice(0, 12)}`
    const runtimeOutDir = resolve(webDistDir, 'sidebar-runtime')
    const runtimeBaseUrl = `${sidebarRuntimeBaseUrl}/sidebar-runtime`
    await mkdir(runtimeOutDir, { recursive: true })

    const publishStage = async (
        stage: SidebarRuntimeStage,
        source: string,
    ): Promise<SidebarRuntimeStageManifest> => {
        const fileName = `${version}-${stage}.js`
        await publishJavaScriptFile(
            resolve(runtimeOutDir, fileName),
            source,
            options,
        )
        return {
            scriptUrl: `${runtimeBaseUrl}/${fileName}`,
            sha256: getSha256Digests(source).base64,
        }
    }

    const chunks: SidebarRuntimeDrawerStageManifest['chunks'] = {}
    for (const chunk of lazyChunks) {
        await publishJavaScriptFile(
            resolve(runtimeOutDir, chunk.publishedPath),
            chunk.source,
            options,
        )
        chunks[chunk.chunkId] = {
            scriptUrl: `${runtimeBaseUrl}/${chunk.publishedPath}`,
            sha256: getSha256Digests(chunk.source).base64,
        }
    }
    const stages = {
        core: await publishStage('core', core),
        drawer: {
            ...(await publishStage('drawer', drawer)),
            // Injected with the drawer: the chunks its entry requires.
            // The core loads the drawer chunk through its chunk registry, so
            // the app does not inject this stage script; the manifest keeps
            // its shape.
            entryDeps: getStaticClosure(meta.staticGraph, drawerChunkId)
                .slice(1)
                .filter((chunkId) => !coreChunkIdSet.has(chunkId)),
            chunks,
        },
    }
    const manifestPath = resolve(runtimeOutDir, 'manifest.json')
    const previousManifest = options.isWatchBuild
        ? await readSidebarRuntimeManifest(manifestPath)
        : null
    await writeFile(
        manifestPath,
        `${JSON.stringify(
            buildSidebarRuntimeManifest({ version, stages }),
            null,
            4,
        )}\n`,
    )
    if (options.isWatchBuild) {
        await pruneSidebarRuntimeVersions(ctx, runtimeOutDir, [
            ...(previousManifest ? [previousManifest] : []),
            { version, stages },
        ])
    }
    await writeRuntimeHeaders(webDistDir, 'sidebar-runtime', [
        ['/sidebar-runtime/manifest.json', NO_CACHE_HEADER],
        ['/sidebar-runtime/*.js', IMMUTABLE_HEADER],
        ['/sidebar-runtime/chunks/*.js', IMMUTABLE_HEADER],
    ])
}

// A watch build keeps the files of the latest published versions only. The
// app may still run the previous version and load its lazy chunks, so the
// current and the two previous versions stay.
const SIDEBAR_RUNTIME_WATCH_KEPT_VERSIONS = 3

interface PublishedSidebarRuntimeVersion {
    version: string
    /** Paths relative to the published `sidebar-runtime` folder. */
    files: string[]
}

interface PublishedSidebarRuntimeManifest {
    version: string
    stages: SidebarRuntimeStagesManifest
}

async function readSidebarRuntimeManifest(
    manifestPath: string,
): Promise<PublishedSidebarRuntimeManifest | null> {
    try {
        return JSON.parse(
            await readFile(manifestPath, 'utf8'),
        ) as PublishedSidebarRuntimeManifest
    } catch (error) {
        if (isMissingFileError(error)) {
            return null
        }
        throw error
    }
}

function getSidebarRuntimeManifestFiles({
    version,
    stages,
}: PublishedSidebarRuntimeManifest): PublishedSidebarRuntimeVersion {
    const marker = '/sidebar-runtime/'
    const toFile = ({ scriptUrl }: SidebarRuntimeStageManifest) =>
        scriptUrl.slice(scriptUrl.lastIndexOf(marker) + marker.length)
    return {
        version,
        files: [
            toFile(stages.core),
            toFile(stages.drawer),
            ...Object.values(stages.drawer.chunks).map(toFile),
        ],
    }
}

// The index of the versions a watch build published, newest last. The
// manifest the folder already had joins it, so a restarted watch build keeps
// the version the app loaded before.
function getPublishedSidebarRuntimeVersionsPath(
    ctx: Pick<BuildContext, 'webDistDir'>,
) {
    return resolve(
        ctx.webDistDir,
        SIDEBAR_RUNTIME_STAGING_DIR_NAME,
        'published-versions.json',
    )
}

async function pruneSidebarRuntimeVersions(
    ctx: Pick<BuildContext, 'webDistDir'>,
    runtimeOutDir: string,
    manifests: PublishedSidebarRuntimeManifest[],
) {
    const indexPath = getPublishedSidebarRuntimeVersionsPath(ctx)
    let versions: PublishedSidebarRuntimeVersion[] = []
    try {
        versions = JSON.parse(
            await readFile(indexPath, 'utf8'),
        ) as PublishedSidebarRuntimeVersion[]
    } catch (error) {
        if (!isMissingFileError(error)) {
            throw error
        }
    }
    for (const manifest of manifests) {
        versions = [
            ...versions.filter(
                (published) => published.version !== manifest.version,
            ),
            getSidebarRuntimeManifestFiles(manifest),
        ]
    }
    versions = versions.slice(-SIDEBAR_RUNTIME_WATCH_KEPT_VERSIONS)
    await mkdir(dirname(indexPath), { recursive: true })
    await writeFile(indexPath, `${JSON.stringify(versions, null, 4)}\n`)
    // Until the index knows enough versions, the older ones the app may run
    // are unknown.
    if (versions.length < SIDEBAR_RUNTIME_WATCH_KEPT_VERSIONS) {
        return
    }

    const keptFiles = new Set(versions.flatMap((published) => published.files))
    for (const folder of ['', 'chunks/']) {
        const entries = await readdir(resolve(runtimeOutDir, folder), {
            withFileTypes: true,
        }).catch((error: unknown) => {
            if (isMissingFileError(error)) {
                return []
            }
            throw error
        })
        for (const entry of entries) {
            const file = `${folder}${entry.name}`
            const publishedFile = file.endsWith('.js.br')
                ? file.slice(0, -'.br'.length)
                : file
            if (
                entry.isFile() &&
                publishedFile.endsWith('.js') &&
                !keptFiles.has(publishedFile)
            ) {
                await rm(resolve(runtimeOutDir, file), { force: true })
            }
        }
    }
}

async function writeRuntimeHeaders(
    webDistDir: string,
    runtimeName: string,
    blocks: string[][],
) {
    const headersPath = resolve(webDistDir, '_headers')
    const existingHeaders = await readFile(headersPath, 'utf8').catch(() => '')
    const headersWithoutLegacyWildcard = existingHeaders.replace(
        new RegExp(
            `^/${runtimeName}/\\*\\n  Cache-Control: public, max-age=31536000, immutable\\n?`,
            'gm',
        ),
        '',
    )
    const nextHeaders = blocks.reduce(
        (content, block) =>
            content.includes(block[0])
                ? content
                : `${content.trimEnd()}\n${block.join('\n')}\n`,
        headersWithoutLegacyWildcard,
    )
    // Skip unchanged writes. Changed headers go directly to the shared file.
    if (nextHeaders !== existingHeaders) {
        await writeFile(headersPath, nextHeaders)
    }
}

// Runs after the sidebar runtime built: publishes its stages. The
// single-bundle runtime and its unversioned copies are gone.
async function runSidebarRuntimePostBuild(
    ctx: BuildContext,
    options: { isWatchBuild: boolean },
) {
    const { webDistDir } = ctx

    for (const legacyPath of [
        'mobile-content-script.js',
        'mobile-content-script',
        'sidebar-runtime.js',
        'sidebar-runtime.js.br',
    ]) {
        await rm(resolve(webDistDir, legacyPath), {
            recursive: true,
            force: true,
        })
    }

    await publishSidebarRuntimeStages(ctx, options)
    if (!options.isWatchBuild) {
        await rm(resolve(webDistDir, SIDEBAR_RUNTIME_STAGING_DIR_NAME), {
            recursive: true,
            force: true,
        })
    }
}

async function runSaveUrlRuntimePostBuild(
    ctx: BuildContext,
    options: { isWatchBuild: boolean },
) {
    const { webDistDir, releaseVersionConfig, saveUrlRuntimeBaseUrl } = ctx
    const runtimeOutDir = resolve(webDistDir, 'save-url-runtime')
    const keepPreviousVersions = ctx.isLocalDevRuntime || options.isWatchBuild

    if (!keepPreviousVersions) {
        await rm(runtimeOutDir, { recursive: true, force: true })
    }

    const saveUrlRuntimeBundlePath = resolve(
        webDistDir,
        SAVE_URL_RUNTIME_BUNDLE_FILE_NAME,
    )
    const saveUrlRuntime = await readFile(saveUrlRuntimeBundlePath, 'utf8')
    const { hex, base64 } = getSha256Digests(saveUrlRuntime)
    const version = `${releaseVersionConfig.version}-${hex.slice(0, 12)}`
    const versionedFileName = `${version}.js`
    await mkdir(runtimeOutDir, { recursive: true })
    await writeBrotliCopy(saveUrlRuntimeBundlePath, saveUrlRuntime, options)
    await publishJavaScriptFile(
        resolve(runtimeOutDir, versionedFileName),
        saveUrlRuntime,
        { isWatchBuild: keepPreviousVersions },
    )
    const manifestPath = resolve(runtimeOutDir, 'manifest.json')
    const temporaryManifestPath = `${manifestPath}.${process.pid}.tmp`
    await writeFile(
        temporaryManifestPath,
        `${JSON.stringify(
            buildSaveUrlRuntimeManifest({
                scriptUrl: `${saveUrlRuntimeBaseUrl}/save-url-runtime/${versionedFileName}`,
                version,
                sha256: base64,
            }),
            null,
            4,
        )}\n`,
    )
    await rename(temporaryManifestPath, manifestPath)

    const headersPath = resolve(webDistDir, '_headers')
    const existingHeaders = await readFile(headersPath, 'utf8').catch(() => '')
    const headersWithoutLegacySaveUrlRuntimeWildcard = existingHeaders.replace(
        /^\/save-url-runtime\/\*\n  Cache-Control: public, max-age=31536000, immutable\n?/gm,
        '',
    )
    const runtimeHeaderBlocks = [
        [
            '/save-url-runtime/manifest.json',
            '  Cache-Control: max-age=0, no-cache, no-store, must-revalidate',
        ],
        [
            '/save-url-runtime/*.js',
            '  Cache-Control: public, max-age=31536000, immutable',
        ],
    ]
    const nextHeaders = runtimeHeaderBlocks.reduce(
        (content, block) =>
            content.includes(block[0])
                ? content
                : `${content.trimEnd()}\n${block.join('\n')}\n`,
        headersWithoutLegacySaveUrlRuntimeWildcard,
    )
    await writeFile(headersPath, nextHeaders)
}

export async function runInPageRuntimePostBuild(
    ctx: BuildContext,
    options: { isWatchBuild: boolean },
) {
    await mkdir(ctx.outDir, { recursive: true })

    if (ctx.isSidebarRuntime) {
        await runSidebarRuntimePostBuild(ctx, options)
    }
    if (ctx.isSaveUrlRuntime) {
        await runSaveUrlRuntimePostBuild(ctx, options)
    }
}
