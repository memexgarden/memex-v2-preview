import type { CommonDataClient } from './database-client-types'
import type { PageInteractionsStorage } from '@app/common/features/page-interactions/storage'
import type { AIChatStorage } from '@app/common/features/ai-chat/storage'
import type { UsersStorage } from '@app/common/features/users/storage'
import type { PromptTemplatesStorage } from '@app/common/features/prompt-templates/storage'
import type { MediaTranscriptionStorage } from '@app/common/features/media-transcription/storage'
import type { BlogStorage } from '../features/blog/storage'
import type { TagPickerStorage } from '@app/common/features/tag-picker/storage'
import type { ViewsStorage } from '@app/common/features/views/storage'
import type { LibraryResourceStorage } from '../features/library-resources/storage'

export interface DBDocument {
    id: string
    created_at: number
    updated_at: number
}

export interface CreateParams<T> {
    data: T
    now?: number
}

export interface CreateResult {
    id: string
}

export interface UpdateResult {
    updated_at: number
}

export interface DeleteResult {
    deleted_at: number
}

export interface ReadResult<T> {
    data: T
}

export interface CommonStorageModuleDeps {
    storage: CommonDataClient
    getServerTimestamp?: () => number
}

export interface ClientStorageModuleDeps {
    storage: CommonDataClient
}

export type StorageChange<DBEntity> = {
    id: string
    data: DBEntity
    writePending: boolean
}

export interface StorageChanges<DBEntity> {
    created: Array<StorageChange<DBEntity>>
    updated: Array<StorageChange<DBEntity>>
    deleted: Array<StorageChange<never>>
}

export interface CommonStorageModules {
    pageInteractions: PageInteractionsStorage
    aiChat: AIChatStorage
    user: UsersStorage
    promptTemplates: PromptTemplatesStorage
    mediaTranscription: MediaTranscriptionStorage
    blog: BlogStorage
    tagPicker: TagPickerStorage
    views: ViewsStorage
    libraryResources: LibraryResourceStorage
}
