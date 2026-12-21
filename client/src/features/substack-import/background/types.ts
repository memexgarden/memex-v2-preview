import type { BackgroundModuleRemoteInterface } from '@/background-worker/common'

export type SubstackImportStatus = 'pristine' | 'running' | 'success' | 'error'

export interface SubstackImportProgressCounts {
    discovered: number
    attempted: number
    imported: number
    skipped: number
    failed: number
}

export interface SubstackImportBackgroundState {
    status: SubstackImportStatus
    counts: SubstackImportProgressCounts
    lastError: string | null
    currentUrl: string | null
    currentTitle: string | null
    lastSuccessfulSyncAt: string | null
}

export type SubstackImportBackgroundEvent = {
    type: 'statusChanged'
    state: SubstackImportBackgroundState
}

export interface SubstackImportInput {
    url: string
    mode?: 'backfill' | 'delta' | 'single-post'
    limit?: number
    since?: string | null
}

export interface SubstackImportBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<SubstackImportBackgroundEvent> {
    getStatus(): Promise<SubstackImportBackgroundState>
    importFromUrl(
        input: SubstackImportInput,
    ): Promise<SubstackImportBackgroundState>
}
