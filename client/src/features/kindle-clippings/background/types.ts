import type { BackgroundModuleRemoteInterface } from '@/background-worker/common'
import type { StoredKindleClippingsImportState } from '../storage/import-state'

export type KindleClippingsToolBackgroundEvent = { type: 'nothing' }

export interface KindleClippingsToolBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<KindleClippingsToolBackgroundEvent> {
    getLastSuccessfulParseTime(): Promise<number | null>
    storeLastSuccessfulParseTime(timestamp: number): Promise<void>
    getLastImportState(): Promise<StoredKindleClippingsImportState | null>
    saveLastImportState(
        state: Omit<StoredKindleClippingsImportState, 'id'>,
    ): Promise<void>
    deleteLastImportState(): Promise<void>
    getLastManualImportStartedAt(): Promise<number | null>
    saveLastManualImportStartedAt(startedAt: number): Promise<void>
}
