import type { ErrorHandlingServiceInterface } from '@/features/error-handling/services/types'
import type { MobileContentScriptServiceInterface } from '../services/types'
import {
    calculateSha256Base64Async,
    calculateSha256HexAsync,
} from '~/utils/sha256'
import type { MobileContentScriptStorageInterface } from '../storage/types'
import type {
    MobileContentScriptCacheEnvelope,
    MobileContentScriptCacheListener,
    MobileContentScriptCacheMetadata,
    MobileContentScriptDrawerStageManifest,
    MobileContentScriptManifest,
    MobileContentScriptRefreshReason,
    MobileContentScriptStage,
    MobileContentScriptStageCacheMetadata,
    MobileContentScriptStageManifest,
} from '../types'
import type { MobileContentScriptBackgroundRemoteInterface } from './types'

export type {
    MobileContentScriptBackgroundInterface,
    MobileContentScriptBackgroundRemoteInterface,
} from './types'

// 3: the page helper, which needs this app's sidebar view and relay. The
// session-holding runtimes of protocols 1 and 2 are no longer accepted.
const MOBILE_CONTENT_SCRIPT_PROTOCOL_VERSION = 3
const SUPPORTED_PROTOCOL_VERSIONS: readonly number[] = [3]
const APP_ACTIVE_REFRESH_INTERVAL_MS = 15 * 60 * 1000
/** The largest chunk script one page helper request gets, in UTF-16 units. */
const MOBILE_SIDEBAR_CHUNKS_MAX_SOURCE_LENGTH = 32 * 1024 * 1024

interface MobileContentScriptBackgroundBaseDeps {
    service: MobileContentScriptServiceInterface
    errorHandling: ErrorHandlingServiceInterface
    manifestUrl: string
    appVersion: string
    isProduction: boolean
    now?: () => number
    diagnosticsLabel?: string
}

export interface MobileContentScriptCachedBackgroundDeps extends MobileContentScriptBackgroundBaseDeps {
    mode?: 'cached'
    storage: MobileContentScriptStorageInterface
}

export interface MobileContentScriptNetworkOnlyBackgroundDeps extends MobileContentScriptBackgroundBaseDeps {
    mode: 'network-only'
    bundleDisplayName?: string
}

export type MobileContentScriptBackgroundDeps =
    | MobileContentScriptCachedBackgroundDeps
    | MobileContentScriptNetworkOnlyBackgroundDeps

function isNonEmptyString(value: unknown): value is string {
    return typeof value === 'string' && value.trim().length > 0
}

function parseStageManifest(
    value: unknown,
): MobileContentScriptStageManifest | null {
    if (!value || typeof value !== 'object') {
        return null
    }
    const candidate = value as Record<string, unknown>
    if (!isNonEmptyString(candidate.scriptUrl)) {
        return null
    }
    return {
        scriptUrl: candidate.scriptUrl,
        sha256: isNonEmptyString(candidate.sha256)
            ? candidate.sha256
            : undefined,
    }
}

// A protocol 1 drawer has no chunks; a protocol 2 drawer lists them.
function parseDrawerStageManifest(
    value: unknown,
): MobileContentScriptDrawerStageManifest | null {
    const stage = parseStageManifest(value)
    if (!stage) {
        return null
    }
    const candidate = value as Record<string, unknown>
    const chunks: MobileContentScriptDrawerStageManifest['chunks'] = {}
    if (candidate.chunks != null) {
        if (typeof candidate.chunks !== 'object') {
            return null
        }
        for (const [chunkId, chunkValue] of Object.entries(
            candidate.chunks as Record<string, unknown>,
        )) {
            const chunk = parseStageManifest(chunkValue)
            if (!chunk) {
                return null
            }
            chunks[chunkId] = chunk
        }
    }
    const entryDeps = candidate.entryDeps ?? []
    if (
        !Array.isArray(entryDeps) ||
        !entryDeps.every(
            (chunkId): chunkId is string =>
                isNonEmptyString(chunkId) && chunkId in chunks,
        )
    ) {
        return null
    }
    return { ...stage, entryDeps, chunks }
}

function parseStages(
    value: unknown,
): MobileContentScriptManifest['stages'] | undefined {
    if (!value || typeof value !== 'object') {
        return undefined
    }
    const candidate = value as Record<string, unknown>
    const core = parseStageManifest(candidate.core)
    const drawer = parseDrawerStageManifest(candidate.drawer)
    return core && drawer ? { core, drawer } : undefined
}

/**
 * The script injected first: the core stage of a staged runtime, the single
 * script otherwise.
 */
function getFirstStageManifest(
    manifest: MobileContentScriptManifest,
): MobileContentScriptStageManifest {
    if (manifest.stages) {
        return manifest.stages.core
    }
    if (!manifest.scriptUrl) {
        throw new Error('Mobile sidebar manifest has no script')
    }
    return { scriptUrl: manifest.scriptUrl, sha256: manifest.sha256 }
}

function parseManifest(value: unknown): MobileContentScriptManifest | null {
    if (!value || typeof value !== 'object') {
        return null
    }

    const candidate = value as Record<string, unknown>
    const stages = parseStages(candidate.stages)
    // A staged runtime (the sidebar) lists only its stages; the other
    // runtimes have one top-level script.
    if (
        typeof candidate.enabled !== 'boolean' ||
        typeof candidate.protocolVersion !== 'number' ||
        !isNonEmptyString(candidate.version) ||
        (!stages && !isNonEmptyString(candidate.scriptUrl))
    ) {
        return null
    }

    return {
        enabled: candidate.enabled,
        protocolVersion: candidate.protocolVersion,
        version: candidate.version,
        scriptUrl: isNonEmptyString(candidate.scriptUrl)
            ? candidate.scriptUrl
            : undefined,
        sha256: isNonEmptyString(candidate.sha256)
            ? candidate.sha256
            : undefined,
        stages,
        minAppVersion: isNonEmptyString(candidate.minAppVersion)
            ? candidate.minAppVersion
            : undefined,
        createdAt: isNonEmptyString(candidate.createdAt)
            ? candidate.createdAt
            : undefined,
    }
}

function isFresh(lastCheckedAt: number | undefined, now: number): boolean {
    return (
        typeof lastCheckedAt === 'number' &&
        now - lastCheckedAt < APP_ACTIVE_REFRESH_INTERVAL_MS
    )
}

async function sourceMatchesSha256(
    source: string,
    sha256: string | undefined,
): Promise<boolean> {
    if (!sha256) {
        return true
    }

    const expected = sha256.trim()
    // SHA-256 is 64 characters in hex and 44 in padded base64. Hex compares
    // case-insensitively; base64 is case-sensitive and compares exactly.
    if (expected.length === 64) {
        const actual = await calculateSha256HexAsync(source)
        return actual.toLowerCase() === expected.toLowerCase()
    }
    return (await calculateSha256Base64Async(source)) === expected
}

async function assertSourceMatchesManifestHash(params: {
    sha256: string | undefined
    source: string
}): Promise<void> {
    if (!(await sourceMatchesSha256(params.source, params.sha256))) {
        throw new Error('Mobile sidebar script hash did not match manifest')
    }
}

function compareVersions(left: string, right: string): number {
    const leftParts = left.split(/[.-]/).map((part) => Number(part) || 0)
    const rightParts = right.split(/[.-]/).map((part) => Number(part) || 0)
    const length = Math.max(leftParts.length, rightParts.length)

    for (let index = 0; index < length; index += 1) {
        const diff = (leftParts[index] ?? 0) - (rightParts[index] ?? 0)
        if (diff !== 0) {
            return diff
        }
    }
    return 0
}

function isAppVersionCompatible(params: {
    appVersion: string
    minAppVersion?: string
}): boolean {
    if (!params.minAppVersion) {
        return true
    }
    return compareVersions(params.appVersion, params.minAppVersion) >= 0
}

function assertCompatibleUrl(params: {
    manifestUrl: string
    scriptUrl?: string
    isProduction: boolean
}): void {
    const manifest = new URL(params.manifestUrl)
    if (params.isProduction && manifest.protocol !== 'https:') {
        throw new Error('Mobile sidebar manifest URL must use HTTPS')
    }
    if (!params.scriptUrl) {
        return
    }

    const script = new URL(params.scriptUrl)
    if (script.origin !== manifest.origin) {
        throw new Error('Mobile sidebar script URL must match manifest origin')
    }
    if (params.isProduction && script.protocol !== 'https:') {
        throw new Error('Mobile sidebar script URL must use HTTPS')
    }
}

function validateManifestCompatibility(params: {
    manifest: MobileContentScriptManifest
    manifestUrl: string
    appVersion: string
    isProduction: boolean
}): void {
    if (!params.manifest.enabled) {
        throw new Error('Mobile sidebar bundle is disabled')
    }
    if (
        !SUPPORTED_PROTOCOL_VERSIONS.includes(params.manifest.protocolVersion)
    ) {
        throw new Error('Mobile sidebar protocol version is incompatible')
    }
    if (
        !isAppVersionCompatible({
            appVersion: params.appVersion,
            minAppVersion: params.manifest.minAppVersion,
        })
    ) {
        throw new Error('Mobile sidebar bundle requires a newer app')
    }

    for (const scriptUrl of [
        params.manifest.scriptUrl,
        params.manifest.stages?.core.scriptUrl,
        params.manifest.stages?.drawer.scriptUrl,
        ...Object.values(params.manifest.stages?.drawer.chunks ?? {}).map(
            (chunk) => chunk.scriptUrl,
        ),
    ]) {
        assertCompatibleUrl({
            manifestUrl: params.manifestUrl,
            scriptUrl,
            isProduction: params.isProduction,
        })
    }
}

function getDirectRuntimeScriptUrl(manifestUrl: string): string | null {
    try {
        const parsed = new URL(manifestUrl)
        if (parsed.pathname === '/save-url-runtime/manifest.json') {
            parsed.pathname = '/save-url-runtime.js'
            parsed.search = ''
            return parsed.toString()
        }
    } catch {
        return null
    }
    return null
}

function hasStoredSource(
    metadata: Pick<
        MobileContentScriptCacheMetadata,
        'source' | 'sourceFileUri'
    >,
): boolean {
    return Boolean(metadata.sourceFileUri || metadata.source?.trim())
}

function getChunkKey(version: string, chunkId: string): string {
    return `${version}\n${chunkId}`
}

function getChunkVersion(chunkKey: string): string {
    return chunkKey.slice(0, chunkKey.indexOf('\n'))
}

export class MobileContentScriptBackground implements MobileContentScriptBackgroundRemoteInterface {
    private readonly service: MobileContentScriptServiceInterface
    private readonly errorHandling: ErrorHandlingServiceInterface
    private readonly storage?: MobileContentScriptStorageInterface
    private readonly mode: 'cached' | 'network-only'
    private readonly manifestUrl: string
    private readonly appVersion: string
    private readonly isProduction: boolean
    private readonly now: () => number
    private readonly listeners = new Set<MobileContentScriptCacheListener>()
    private initializePromise: Promise<void> | null = null
    private refreshPromise: Promise<void> | null = null
    private envelopeWrites: Promise<void> = Promise.resolve()
    // Network-only mode has no disk, so it keeps the source in memory.
    private networkOnlySource: string | null = null
    // Cached mode keeps only the metadata; the source stays on disk until
    // `getReadySource` reads it for an injection.
    private readyMetadata: MobileContentScriptCacheMetadata | null = null
    private unreadableSourceVersion: string | null = null
    private readyRuntimeVersion: string | null = null
    private envelope: MobileContentScriptCacheEnvelope = {}
    private currentNetworkManifest: MobileContentScriptManifest | null = null
    private networkOnlyDrawerSource: string | null = null
    private drawerDownloads = new Map<string, Promise<void>>()
    // Drawer chunks, keyed by `getChunkKey`. Production keeps them on disk;
    // development and network-only mode have no disk cache.
    private chunkDownloads = new Map<string, Promise<void>>()
    private memoryChunkSources = new Map<string, string>()
    private unreadableChunkKeys = new Set<string>()

    constructor(deps: MobileContentScriptBackgroundDeps) {
        this.service = deps.service
        this.errorHandling = deps.errorHandling
        this.storage = 'storage' in deps ? deps.storage : undefined
        this.mode = deps.mode ?? 'cached'
        this.manifestUrl = deps.manifestUrl
        this.appVersion = deps.appVersion
        this.isProduction = deps.isProduction
        this.now = deps.now ?? (() => Date.now())
    }

    async initialize(): Promise<void> {
        if (this.mode === 'network-only') {
            return undefined
        }
        if (!this.initializePromise) {
            this.initializePromise = this.loadInitialCache().catch((error) => {
                this.capture('initialize', error)
                throw error
            })
        }
        return this.initializePromise
    }

    async refreshIfStale(
        reason: MobileContentScriptRefreshReason,
    ): Promise<void> {
        if (this.mode === 'network-only') {
            if (!this.refreshPromise) {
                this.refreshPromise = this.refreshNetworkOnly()
                    .catch((error) => {
                        this.capture('refresh-network-only', error)
                        return undefined
                    })
                    .finally(() => {
                        this.refreshPromise = null
                    })
            }
            return this.refreshPromise
        }

        await this.initialize()
        if (
            (reason === 'app-active' || reason === 'page-open') &&
            isFresh(this.envelope.lastCheckedAt, this.now())
        ) {
            return
        }
        if (!this.refreshPromise) {
            this.refreshPromise = this.refreshCached()
                .catch((error) => {
                    this.capture(`refresh-if-stale:${reason}`, error)
                    return undefined
                })
                .finally(() => {
                    this.refreshPromise = null
                })
        }
        await this.refreshPromise
    }

    async getReadySource(): Promise<string | null> {
        return (await this.getReadyRuntime())?.source ?? null
    }

    async getReadyRuntime(): Promise<{
        source: string
        version: string
    } | null> {
        if (this.mode === 'network-only') {
            return this.networkOnlySource && this.readyRuntimeVersion
                ? {
                      source: this.networkOnlySource,
                      version: this.readyRuntimeVersion,
                  }
                : null
        }
        await this.initialize()
        let cacheChanged: boolean
        do {
            const envelope = this.envelope
            const readyMetadata = this.readyMetadata
            const candidates = new Set([
                readyMetadata,
                envelope.current,
                envelope.previous,
            ])
            cacheChanged = false
            for (const candidate of candidates) {
                if (!candidate) continue
                const source = await this.getCompatibleMetadataSource(candidate)
                if (
                    envelope !== this.envelope ||
                    readyMetadata !== this.readyMetadata
                ) {
                    cacheChanged = true
                    break
                }
                if (source) {
                    this.setReadyMetadata(candidate, false)
                    return { source, version: candidate.version }
                }
                if (candidate === envelope.current) {
                    // The next refresh downloads the script again.
                    this.unreadableSourceVersion = candidate.version
                }
            }
        } while (cacheChanged)
        return null
    }

    async getReadyRuntimeVersion(): Promise<string | null> {
        if (this.mode === 'network-only') {
            return this.readyRuntimeVersion
        }
        await this.initialize()
        if (!this.readyRuntimeVersion) {
            this.setReadyMetadataFromEnvelope(this.envelope, false)
        }
        return this.readyRuntimeVersion
    }

    /**
     * Prepares a runtime stage. `core` refreshes when `getReadySource` has no
     * source. `drawer` prepares the drawer script and its entry chunks for the
     * page's runtime version. Network-only mode keeps the sources in memory.
     */
    async ensureStageReady(
        stage: MobileContentScriptStage,
        runtimeVersion?: string,
    ): Promise<void> {
        if (stage === 'core') {
            if (!(await this.getReadySource())) {
                await this.refreshIfStale('manual')
            }
            return
        }
        const target = await this.getDrawerTarget(runtimeVersion)
        // The drawer script and the chunks its entry requires download
        // together.
        await Promise.all([
            this.ensureDrawerScriptReady(target.version),
            this.ensureChunksReady(target, target.drawer.entryDeps ?? []),
        ])
    }

    /**
     * Makes the drawer's chunks ready on disk and reads them, in order, as one
     * script for the page's chunk registry. The website view names the ids:
     * each counts once, unknown ids fail, and the script has a size limit.
     */
    async getDrawerChunksSource(
        requestedChunkIds: string[],
        runtimeVersion?: string,
    ): Promise<string> {
        const chunkIds = Array.from(new Set(requestedChunkIds))
        const target = await this.getDrawerTarget(runtimeVersion)
        await this.ensureChunksReady(target, chunkIds)
        const sources: string[] = []
        let length = 0
        for (const chunkId of chunkIds) {
            const source = await this.readChunkSource(target.version, chunkId)
            if (!source) {
                throw new Error(
                    'Mobile sidebar drawer chunk source unavailable',
                )
            }
            length += source.length + (sources.length > 0 ? 1 : 0)
            if (length > MOBILE_SIDEBAR_CHUNKS_MAX_SOURCE_LENGTH) {
                throw new Error('Mobile sidebar drawer chunks are too large')
            }
            sources.push(source)
        }
        return sources.join('\n')
    }

    private async ensureDrawerScriptReady(
        runtimeVersion: string | undefined,
    ): Promise<void> {
        if (this.mode === 'network-only') {
            await this.ensureNetworkOnlyDrawerReady(runtimeVersion)
            return
        }
        const metadata = this.getStageMetadata(runtimeVersion)
        if (!metadata?.drawer) {
            throw new Error('Mobile sidebar runtime has no drawer stage')
        }
        if (hasStoredSource(metadata.drawer)) {
            return
        }
        const download =
            this.drawerDownloads.get(metadata.version) ??
            this.downloadDrawerStage(metadata).finally(() => {
                this.drawerDownloads.delete(metadata.version)
            })
        this.drawerDownloads.set(metadata.version, download)
        await download
    }

    /** The drawer stage of the runtime a page runs. */
    private async getDrawerTarget(runtimeVersion: string | undefined): Promise<{
        version: string
        drawer: MobileContentScriptStageCacheMetadata
    }> {
        if (this.mode === 'network-only') {
            const manifest = this.currentNetworkManifest
            if (
                manifest?.stages &&
                (!runtimeVersion || manifest.version === runtimeVersion)
            ) {
                return {
                    version: manifest.version,
                    drawer: manifest.stages.drawer,
                }
            }
            throw new Error('Mobile sidebar runtime has no drawer stage')
        }
        await this.initialize()
        const metadata = this.getStageMetadata(runtimeVersion)
        if (!metadata?.drawer) {
            throw new Error('Mobile sidebar runtime has no drawer stage')
        }
        return { version: metadata.version, drawer: metadata.drawer }
    }

    private usesMemoryChunkSources(): boolean {
        return this.mode === 'network-only' || !this.isProduction
    }

    private async ensureChunksReady(
        target: {
            version: string
            drawer: MobileContentScriptStageCacheMetadata
        },
        chunkIds: string[],
    ): Promise<void> {
        await Promise.all(
            chunkIds.map((chunkId) => this.ensureChunkReady(target, chunkId)),
        )
    }

    private async ensureChunkReady(
        target: {
            version: string
            drawer: MobileContentScriptStageCacheMetadata
        },
        chunkId: string,
    ): Promise<void> {
        // The page names the chunk ids: only the manifest's own keys count.
        const chunks = target.drawer.chunks
        const chunk =
            chunks && Object.prototype.hasOwnProperty.call(chunks, chunkId)
                ? chunks[chunkId]
                : undefined
        if (!chunk) {
            throw new Error(
                `Mobile sidebar runtime ${target.version} has no chunk ${chunkId}`,
            )
        }
        const key = getChunkKey(target.version, chunkId)
        const isReady = this.usesMemoryChunkSources()
            ? this.memoryChunkSources.has(key)
            : !this.unreadableChunkKeys.has(key) &&
              (await this.requireStorage().hasChunkSource({
                  version: target.version,
                  chunkId,
              }))
        if (isReady) {
            return
        }
        const download =
            this.chunkDownloads.get(key) ??
            (async () => {
                const source = await this.fetchScript(chunk)
                if (this.usesMemoryChunkSources()) {
                    this.memoryChunkSources.set(key, source)
                } else {
                    await this.requireStorage().writeChunkSource(
                        { version: target.version, chunkId },
                        source,
                    )
                }
                this.unreadableChunkKeys.delete(key)
            })().finally(() => {
                this.chunkDownloads.delete(key)
            })
        this.chunkDownloads.set(key, download)
        await download
    }

    /** Reads chunks in order, or null when one is missing. */
    private async readChunkSources(
        target: { version: string },
        chunkIds: string[],
    ): Promise<string[] | null> {
        const sources = await Promise.all(
            chunkIds.map((chunkId) =>
                this.readChunkSource(target.version, chunkId),
            ),
        )
        return sources.every((source): source is string => source != null)
            ? sources
            : null
    }

    private async readChunkSource(
        version: string,
        chunkId: string,
    ): Promise<string | null> {
        const key = getChunkKey(version, chunkId)
        const source = this.usesMemoryChunkSources()
            ? (this.memoryChunkSources.get(key) ?? null)
            : await this.requireStorage().readChunkSource({ version, chunkId })
        if (!source) {
            // The next load downloads it again.
            this.unreadableChunkKeys.add(key)
            this.memoryChunkSources.delete(key)
        }
        return source
    }

    /** Drops sources for runtime versions the cache no longer keeps. */
    private async releaseRuntimeSources(
        keptVersions: (string | undefined)[],
        droppedRuntime: MobileContentScriptCacheMetadata | null | undefined,
    ): Promise<void> {
        for (const key of Array.from(this.memoryChunkSources.keys())) {
            if (!keptVersions.includes(getChunkVersion(key))) {
                this.memoryChunkSources.delete(key)
            }
        }
        if (
            !droppedRuntime ||
            keptVersions.includes(droppedRuntime.version) ||
            this.usesMemoryChunkSources()
        ) {
            return
        }
        try {
            await this.requireStorage().deleteRuntimeSources(droppedRuntime)
        } catch (error) {
            this.capture('release-runtime-sources', error)
        }
    }

    /**
     * Reads the stage source and any drawer entry chunks from memory or
     * storage. Returns null if a source is missing.
     */
    async getReadyStageSource(
        stage: MobileContentScriptStage,
        runtimeVersion?: string,
    ): Promise<string | null> {
        if (stage === 'core') {
            return this.getReadySource()
        }
        const networkManifest = this.currentNetworkManifest
        const drawerSource =
            await this.getReadyDrawerScriptSource(runtimeVersion)
        if (!drawerSource || networkManifest !== this.currentNetworkManifest) {
            return null
        }
        // The drawer's entry chunks go first: the drawer script runs its
        // entry once it is defined, which needs them defined.
        const target = await this.getDrawerTarget(runtimeVersion)
        const entryDepSources = await this.readChunkSources(
            target,
            target.drawer.entryDeps ?? [],
        )
        if (
            !entryDepSources ||
            networkManifest !== this.currentNetworkManifest
        ) {
            return null
        }
        return [...entryDepSources, drawerSource].join('\n')
    }

    private async getReadyDrawerScriptSource(
        runtimeVersion: string | undefined,
    ): Promise<string | null> {
        if (this.mode === 'network-only') {
            return !runtimeVersion ||
                this.currentNetworkManifest?.version === runtimeVersion
                ? this.networkOnlyDrawerSource
                : null
        }
        await this.initialize()
        const drawer = this.getStageMetadata(runtimeVersion)?.drawer
        if (!drawer) {
            return null
        }
        const source = await this.requireStorage().readSource(drawer)
        if (!source) {
            // The next `ensureStageReady` downloads it again.
            delete drawer.source
            delete drawer.sourceFileUri
        }
        return source
    }

    subscribe(listener: MobileContentScriptCacheListener): () => void {
        this.listeners.add(listener)
        return () => {
            this.listeners.delete(listener)
        }
    }

    private async refreshNetworkOnly(): Promise<void> {
        assertCompatibleUrl({
            manifestUrl: this.manifestUrl,
            isProduction: this.isProduction,
        })
        const manifestResponse = await this.service.fetch(this.manifestUrl, {
            cache: 'no-store',
        })
        if (!manifestResponse.ok) {
            throw new Error(
                `Mobile sidebar manifest fetch failed: ${manifestResponse.status}`,
            )
        }
        const manifest = parseManifest(await manifestResponse.json())
        if (!manifest) {
            throw new Error('Mobile sidebar manifest is invalid')
        }
        validateManifestCompatibility({
            manifest,
            manifestUrl: this.manifestUrl,
            appVersion: this.appVersion,
            isProduction: this.isProduction,
        })
        const firstStage = getFirstStageManifest(manifest)
        if (
            this.networkOnlySource &&
            this.currentNetworkManifest?.version === manifest.version &&
            getFirstStageManifest(this.currentNetworkManifest).scriptUrl ===
                firstStage.scriptUrl
        ) {
            return
        }

        const source = await this.fetchScript(firstStage)
        this.currentNetworkManifest = manifest
        this.networkOnlySource = source
        this.networkOnlyDrawerSource = null
        this.readyRuntimeVersion = manifest.version
        await this.releaseRuntimeSources([manifest.version], undefined)
        this.notify(manifest.version)
    }

    private async fetchScript(
        stage: MobileContentScriptStageManifest,
    ): Promise<string> {
        const scriptResponse = await this.service.fetch(stage.scriptUrl)
        if (!scriptResponse.ok) {
            throw new Error(
                `Mobile sidebar script fetch failed: ${scriptResponse.status}`,
            )
        }
        const source = await scriptResponse.text()
        if (!source.trim()) {
            throw new Error('Mobile sidebar script was empty')
        }
        await assertSourceMatchesManifestHash({ sha256: stage.sha256, source })
        return source
    }

    /** The cached runtime a page runs: the given version, else the ready one. */
    private getStageMetadata(
        runtimeVersion: string | undefined,
    ): MobileContentScriptCacheMetadata | null {
        const candidates = [
            this.readyMetadata,
            this.envelope.current,
            this.envelope.previous,
        ]
        if (!runtimeVersion) {
            return candidates.find((candidate) => candidate != null) ?? null
        }
        return (
            candidates.find(
                (candidate) => candidate?.version === runtimeVersion,
            ) ?? null
        )
    }

    private async downloadDrawerStage(
        metadata: MobileContentScriptCacheMetadata,
    ): Promise<void> {
        const drawer = metadata.drawer
        if (!drawer) {
            return
        }
        const source = await this.fetchScript(drawer)
        const updateDrawer = (
            runtime: MobileContentScriptCacheMetadata | null | undefined,
        ) =>
            runtime?.version === metadata.version &&
            runtime.drawer &&
            runtime.drawer.scriptUrl === drawer.scriptUrl &&
            runtime.drawer.sha256 === drawer.sha256
                ? { ...runtime, drawer: { ...runtime.drawer, source } }
                : runtime
        await this.persistEnvelope((envelope) => {
            const current = updateDrawer(envelope.current)
            const previous = updateDrawer(envelope.previous)
            if (
                current === envelope.current &&
                previous === envelope.previous
            ) {
                throw new Error(
                    'Mobile sidebar runtime changed during drawer download',
                )
            }
            return { ...envelope, current, previous }
        })
        const persisted = [this.envelope.current, this.envelope.previous].find(
            (candidate) => candidate?.version === metadata.version,
        )
        if (persisted && this.readyMetadata?.version === metadata.version) {
            this.readyMetadata = persisted
        }
    }

    private async ensureNetworkOnlyDrawerReady(
        runtimeVersion: string | undefined,
    ): Promise<void> {
        const manifest = this.currentNetworkManifest
        const drawer = manifest?.stages?.drawer
        if (
            !drawer ||
            (runtimeVersion && manifest?.version !== runtimeVersion)
        ) {
            throw new Error('Mobile sidebar runtime has no drawer stage')
        }
        if (this.networkOnlyDrawerSource) {
            return
        }
        const source = await this.fetchScript(drawer)
        if (manifest !== this.currentNetworkManifest) {
            throw new Error(
                'Mobile sidebar runtime changed during drawer download',
            )
        }
        this.networkOnlyDrawerSource = source
    }

    private async loadInitialCache(): Promise<void> {
        if (!this.isProduction) {
            this.envelope = {}
            return
        }
        try {
            this.envelope = await this.requireStorage().readEnvelope()
        } catch (error) {
            this.capture('load-initial-cache:storage-read', error)
            this.envelope = {}
        }
        this.setReadyMetadataFromEnvelope(this.envelope, false)
    }

    private async refreshCached(): Promise<void> {
        assertCompatibleUrl({
            manifestUrl: this.manifestUrl,
            isProduction: this.isProduction,
        })
        const checkedAt = this.now()
        await this.refreshFromManifest(checkedAt)
        await this.persistEnvelope((envelope) => ({
            ...envelope,
            lastCheckedAt: checkedAt,
            current: envelope.current
                ? { ...envelope.current, lastCheckedAt: checkedAt }
                : envelope.current,
        }))
    }

    private async refreshFromManifest(checkedAt: number): Promise<void> {
        try {
            const manifestResponse = await this.service.fetch(
                this.manifestUrl,
                { cache: 'no-store' },
            )
            if (!manifestResponse.ok) {
                throw new Error(
                    `Mobile sidebar manifest fetch failed: ${manifestResponse.status}`,
                )
            }
            const manifest = parseManifest(await manifestResponse.json())
            if (!manifest) {
                throw new Error('Mobile sidebar manifest is invalid')
            }
            await this.applyManifest(manifest, checkedAt)
        } catch (error) {
            if (this.isProduction) {
                throw error
            }
            this.capture('manifest-refresh:dev-fallback', error)
            await this.refreshFromDirectRuntimeScript(checkedAt)
        }
    }

    private async refreshFromDirectRuntimeScript(
        checkedAt: number,
    ): Promise<void> {
        const scriptUrl = getDirectRuntimeScriptUrl(this.manifestUrl)
        if (!scriptUrl) {
            throw new Error('Mobile sidebar direct runtime URL is unavailable')
        }
        const current = this.envelope.current
        if (
            !this.isProduction &&
            current?.source &&
            current.scriptUrl === scriptUrl &&
            this.readyMetadata === current
        ) {
            return
        }

        const scriptResponse = await this.service.fetch(scriptUrl, {
            cache: 'no-store',
        })
        if (!scriptResponse.ok) {
            throw new Error(
                `Mobile sidebar direct script fetch failed: ${scriptResponse.status}`,
            )
        }
        const source = await scriptResponse.text()
        if (!source.trim()) {
            throw new Error('Mobile sidebar direct script was empty')
        }
        await this.persistEnvelope((envelope) => ({
            current: {
                version: `direct:${scriptUrl}`,
                scriptUrl,
                protocolVersion: MOBILE_CONTENT_SCRIPT_PROTOCOL_VERSION,
                source,
                fetchedAt: checkedAt,
                lastCheckedAt: checkedAt,
            },
            previous: envelope.previous,
            lastCheckedAt: checkedAt,
        }))
        if (this.envelope.current) {
            this.setReadyMetadata(this.envelope.current, true)
        }
    }

    private async applyManifest(
        manifest: MobileContentScriptManifest,
        checkedAt: number,
    ): Promise<void> {
        validateManifestCompatibility({
            manifest,
            manifestUrl: this.manifestUrl,
            appVersion: this.appVersion,
            isProduction: this.isProduction,
        })
        const current = this.envelope.current
        const firstStage = getFirstStageManifest(manifest)
        if (
            current?.version === manifest.version &&
            current.scriptUrl === firstStage.scriptUrl &&
            current.sha256 === firstStage.sha256 &&
            current.drawer?.scriptUrl === manifest.stages?.drawer.scriptUrl &&
            current.drawer?.sha256 === manifest.stages?.drawer.sha256
        ) {
            if (
                !this.isProduction &&
                this.readyMetadata?.version === current.version
            ) {
                return
            }
            // The source stays on disk. Only a source that failed to read is
            // downloaded again.
            if (
                this.unreadableSourceVersion !== current.version &&
                this.isCompatibleMetadata(current) &&
                hasStoredSource(current)
            ) {
                this.setReadyMetadata(current, false)
                return
            }
        }

        // A staged runtime downloads only its core stage here. The drawer
        // stage downloads when a page first asks for it.
        const source = await this.fetchScript(firstStage)
        const nextMetadata: MobileContentScriptCacheMetadata = {
            version: manifest.version,
            scriptUrl: firstStage.scriptUrl,
            protocolVersion: manifest.protocolVersion,
            minAppVersion: manifest.minAppVersion,
            sha256: firstStage.sha256,
            source,
            fetchedAt: checkedAt,
            lastCheckedAt: checkedAt,
            drawer: manifest.stages
                ? {
                      scriptUrl: manifest.stages.drawer.scriptUrl,
                      sha256: manifest.stages.drawer.sha256,
                      entryDeps: manifest.stages.drawer.entryDeps,
                      chunks: manifest.stages.drawer.chunks,
                  }
                : undefined,
        }
        const replacesCurrent =
            current != null && current.version !== nextMetadata.version
        let droppedRuntime: MobileContentScriptCacheMetadata | null | undefined
        await this.persistEnvelope((envelope) => {
            const cachedDrawer = envelope.current?.drawer
            const nextDrawer = nextMetadata.drawer
            if (
                cachedDrawer &&
                nextDrawer &&
                envelope.current?.version === nextMetadata.version &&
                cachedDrawer.scriptUrl === nextDrawer.scriptUrl &&
                cachedDrawer.sha256 === nextDrawer.sha256
            ) {
                nextMetadata.drawer = { ...cachedDrawer, ...nextDrawer }
            }
            droppedRuntime = replacesCurrent ? envelope.previous : null
            return {
                current: nextMetadata,
                previous: replacesCurrent
                    ? envelope.current
                    : envelope.previous,
                lastCheckedAt: checkedAt,
            }
        })
        this.unreadableSourceVersion = null
        if (this.envelope.current) {
            this.setReadyMetadata(this.envelope.current, true)
        }
        await this.releaseRuntimeSources(
            [nextMetadata.version, this.envelope.previous?.version],
            droppedRuntime,
        )
    }

    private setReadyMetadataFromEnvelope(
        envelope: MobileContentScriptCacheEnvelope,
        notify: boolean,
    ): void {
        const candidate = [envelope.current, envelope.previous].find(
            (metadata): metadata is MobileContentScriptCacheMetadata =>
                metadata != null &&
                this.isCompatibleMetadata(metadata) &&
                hasStoredSource(metadata),
        )
        if (candidate) {
            this.setReadyMetadata(candidate, notify)
        }
    }

    private isCompatibleMetadata(
        metadata: MobileContentScriptCacheMetadata,
    ): boolean {
        return (
            SUPPORTED_PROTOCOL_VERSIONS.includes(metadata.protocolVersion) &&
            isAppVersionCompatible({
                appVersion: this.appVersion,
                minAppVersion: metadata.minAppVersion,
            })
        )
    }

    private async getCompatibleMetadataSource(
        metadata: MobileContentScriptCacheMetadata,
    ): Promise<string | null> {
        if (!this.isCompatibleMetadata(metadata)) {
            return null
        }

        // The download checks SHA-256 when the manifest supplies a hash.
        // Storage returns null for empty sources.
        return this.requireStorage().readSource(metadata)
    }

    private persistEnvelope(
        update: (
            envelope: MobileContentScriptCacheEnvelope,
        ) => MobileContentScriptCacheEnvelope,
    ): Promise<void> {
        const write = this.envelopeWrites.then(async () => {
            const envelope = update(this.envelope)
            this.envelope = this.isProduction
                ? await this.requireStorage().writeEnvelope(envelope)
                : envelope
        })
        // Callers receive write errors; later writes still run.
        this.envelopeWrites = write.catch(() => undefined)
        return write
    }

    private requireStorage(): MobileContentScriptStorageInterface {
        if (!this.storage) {
            throw new Error('Mobile content script storage is unavailable')
        }
        return this.storage
    }

    private capture(step: string, error: unknown): void {
        this.errorHandling.captureError(error, {
            context: `mobile-sidebar-runtime-cache:${step}`,
            errorClass: 'yellow',
        })
    }

    private setReadyMetadata(
        metadata: MobileContentScriptCacheMetadata,
        notify: boolean,
    ): void {
        const changed =
            metadata !== this.readyMetadata ||
            metadata.version !== this.readyRuntimeVersion
        this.readyMetadata = metadata
        this.readyRuntimeVersion = metadata.version
        if (changed && notify) {
            this.notify(metadata.version)
        }
    }

    private notify(runtimeVersion: string): void {
        for (const listener of this.listeners) {
            listener(runtimeVersion)
        }
    }
}
