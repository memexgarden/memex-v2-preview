import type {
    MobileContentScriptCacheListener,
    MobileContentScriptRefreshReason,
    MobileContentScriptStage,
} from '../types'

export interface MobileContentScriptBackgroundRemoteInterface {
    initialize(): Promise<void>
    refreshIfStale(reason: MobileContentScriptRefreshReason): Promise<void>
    getReadySource(): Promise<string | null>
    getReadyRuntime(): Promise<{ source: string; version: string } | null>
    getReadyRuntimeVersion(): Promise<string | null>
    ensureStageReady(
        stage: MobileContentScriptStage,
        runtimeVersion?: string,
    ): Promise<void>
    /**
     * `drawer` returns the drawer script with the chunks its entry requires
     * in front, as one script to inject.
     */
    getReadyStageSource(
        stage: MobileContentScriptStage,
        runtimeVersion?: string,
    ): Promise<string | null>
    /** The drawer chunks a page's chunk registry asked for, as one script. */
    getDrawerChunksSource(
        chunkIds: string[],
        runtimeVersion?: string,
    ): Promise<string>
    subscribe(listener: MobileContentScriptCacheListener): () => void
}

export type MobileContentScriptBackgroundInterface =
    MobileContentScriptBackgroundRemoteInterface
