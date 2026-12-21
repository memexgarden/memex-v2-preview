// `app-active` and `page-open` check the manifest only once the last check is
// stale; `manual` always checks it.
export type MobileContentScriptRefreshReason =
    | 'app-load'
    | 'app-active'
    | 'page-open'
    | 'manual'

/**
 * The sidebar runtime ships in two stages: `core` loads with every page,
 * `drawer` only when the core stage asks for it.
 */
export type MobileContentScriptStage = 'core' | 'drawer'

export interface MobileContentScriptStageManifest {
    scriptUrl: string
    sha256?: string
}

/**
 * The drawer stage is a chunked build. Injecting it means injecting the
 * `entryDeps` chunks and then the drawer script; the page's chunk registry
 * asks for the other chunks when the drawer needs them. Chunk ids are the
 * drawer build's chunk file names.
 */
export interface MobileContentScriptDrawerStageManifest extends MobileContentScriptStageManifest {
    entryDeps: string[]
    chunks: Record<string, MobileContentScriptStageManifest>
}

export interface MobileContentScriptStagesManifest {
    core: MobileContentScriptStageManifest
    drawer: MobileContentScriptDrawerStageManifest
}

export interface MobileContentScriptManifest {
    enabled: boolean
    protocolVersion: number
    version: string
    /** The single script of a runtime that does not ship in stages. */
    scriptUrl?: string
    sha256?: string
    /** Present when the runtime ships in stages (the sidebar runtime). */
    stages?: MobileContentScriptStagesManifest
    minAppVersion?: string
    createdAt?: string
}

/** A cached stage script with its source inline or in a separate file. */
export interface MobileContentScriptStageCacheMetadata {
    scriptUrl: string
    sha256?: string
    source?: string
    sourceFileUri?: string
    /** Drawer stage only: chunks injected with the drawer script. */
    entryDeps?: string[]
    /**
     * Drawer stage only: every chunk the page may ask for. Each downloads on
     * first use into a folder of its runtime version.
     */
    chunks?: Record<string, MobileContentScriptStageManifest>
}

export interface MobileContentScriptCacheMetadata {
    version: string
    /**
     * The script injected first: the core stage when the runtime ships in
     * stages, the full runtime otherwise. `source` and `sourceFileUri` hold it.
     */
    scriptUrl: string
    protocolVersion: number
    minAppVersion?: string
    sha256?: string
    source?: string
    sourceFileUri?: string
    fetchedAt: number
    lastCheckedAt: number
    /**
     * The drawer stage of a staged runtime. Its source is downloaded only when
     * a page first asks for the drawer.
     */
    drawer?: MobileContentScriptStageCacheMetadata
}

export interface MobileContentScriptCacheEnvelope {
    current?: MobileContentScriptCacheMetadata | null
    previous?: MobileContentScriptCacheMetadata | null
    lastCheckedAt?: number
}

// Tells that a new runtime version is ready on disk; read its source with
// `getReadySource` when a page opens. A page that already runs a version keeps
// it: injecting another version reloads the page.
export type MobileContentScriptCacheListener = (runtimeVersion: string) => void
