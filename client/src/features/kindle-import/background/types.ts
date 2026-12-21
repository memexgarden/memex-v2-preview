import type {
    KindleImportAnnotation,
    KindleImportBook,
    KindleImportSettings,
    UpdateKindleImportSettingsInput,
} from '@app/common/features/books/kindle-import'
import type {
    KindleClippingBookCandidate,
    KindleClippingBookMetadata,
} from '@app/common/features/kindle-clippings/types'
import type { BackgroundModuleRemoteInterface } from '@/background-worker/common'

export interface KindleImportBackgroundState {
    isSyncing: boolean
    settings: KindleImportSettings | null
    lastError?: string | null
    needsReauth: boolean
}

export type KindleImportBackgroundEvent = {
    type: 'statusChanged'
    state: KindleImportBackgroundState
}

export interface KindleNotebookDomPayload {
    books: KindleImportBook[]
    annotations: KindleImportAnnotation[]
    diagnostics?: unknown
}

export interface KindleImportSyncInput {
    marketplaceDomain?: string
    mode?: 'full' | 'delta'
    since?: string | null
}

export interface KindleImportBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<KindleImportBackgroundEvent> {
    getStatus(): Promise<KindleImportBackgroundState>
    startLoginFlow(input?: {
        marketplaceDomain?: string
        syncsPerDay?: number
    }): Promise<KindleImportSettings>
    manualSync(
        input?: KindleImportSyncInput,
    ): Promise<KindleImportBackgroundState>
    manualSyncFromNotebookDom(
        input: KindleImportSyncInput & {
            payload: KindleNotebookDomPayload
        },
    ): Promise<KindleImportBackgroundState>
    updateSettings(
        input: UpdateKindleImportSettingsInput,
    ): Promise<KindleImportSettings>
    enrichClippingBookMetadata(input: {
        books: KindleClippingBookCandidate[]
    }): Promise<{ books: KindleClippingBookMetadata[] }>
    pause(): Promise<KindleImportSettings>
    resume(): Promise<KindleImportSettings>
}
