import type { SubstackImportInput } from '../background/types'

export interface SubstackImportHttpServiceInterface {
    fetchWithCredentials(
        input: RequestInfo | URL,
        init?: RequestInit,
    ): Promise<Response>
}

export interface SubstackImportHttpServiceDeps {
    fetch: typeof fetch
}

export interface SubstackImportBridgeServiceInterface {
    canUseDirectExtensionRuntime(): boolean
    sendStartImportCommand(input: SubstackImportInput): Promise<void>
}

interface SubstackImportStartMessage {
    url?: unknown
    mode?: SubstackImportInput['mode']
    limit?: unknown
    since?: unknown
}

interface SubstackImportStartResponse {
    status: 'success' | 'error'
    message?: string
}

export interface SubstackImportBrowserServiceInterface {
    listenForStartImport(
        listener: (
            message: SubstackImportStartMessage,
            sendResponse: (response: SubstackImportStartResponse) => void,
        ) => boolean,
    ): () => void
    hasHostPermission(origin: string): Promise<boolean>
    requestHostPermission(origin: string): Promise<boolean>
    extractHtmlFromPopup(url: string): Promise<string | null>
}
