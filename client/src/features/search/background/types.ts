import type { BackgroundModuleRemoteInterface } from '@/background-worker/common'

export type SearchPersistenceBackgroundEvent = { type: 'nothing' }

export interface SearchPersistenceBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<SearchPersistenceBackgroundEvent> {
    getGridMaxColumnCount(): Promise<unknown>
    setGridMaxColumnCount(columnCount: number): Promise<void>
    getSelectedContentIds(): Promise<unknown>
    setSelectedContentIds(contentIds: string[]): Promise<void>
    getPendingMobileSharePayload(): Promise<string | null>
    removePendingMobileSharePayload(): Promise<void>
}
