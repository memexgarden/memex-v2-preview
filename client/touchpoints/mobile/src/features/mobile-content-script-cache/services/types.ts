import type {
    MobileContentScriptCacheListener,
    MobileContentScriptRefreshReason,
} from '../types'

export type {
    MobileContentScriptCacheListener,
    MobileContentScriptCacheMetadata,
    MobileContentScriptManifest,
    MobileContentScriptRefreshReason,
} from '../types'

export interface MobileContentScriptCacheServiceInterface {
    initialize(): Promise<void>
    refreshIfStale(reason: MobileContentScriptRefreshReason): Promise<void>
    getReadySource(): Promise<string | null>
    getReadyRuntimeVersion(): Promise<string | null>
    subscribe(listener: MobileContentScriptCacheListener): () => void
}

export interface MobileContentScriptFetchResponse {
    ok: boolean
    status: number
    json(): Promise<unknown>
    text(): Promise<string>
}

export interface MobileContentScriptServiceInterface {
    fetch(
        url: string,
        init?: { cache?: 'no-store' },
    ): Promise<MobileContentScriptFetchResponse>
}

export interface MobileContentScriptServiceDeps {
    fetch: (
        url: string,
        init?: { cache?: 'no-store' },
    ) => Promise<MobileContentScriptFetchResponse>
}
