import type {
    AnnotationEntity,
    ContentEntity,
    TagEntity,
} from '@app/common/features/page-interactions/types'
import type {
    SaveContentBulkImportProgressItem,
    SaveContentUnsavedReference,
} from '@app/common/features/page-interactions/cloud-functions/types'

export type GlobalUIOptimisticAnnotationEntity = AnnotationEntity & {
    unsaved: true
}

export type GlobalUIUnsavedAnnotationSaveEntry = {
    annotationId: AnnotationEntity['id']
    targetContentId: ContentEntity['id']
    referenceCacheKey?: string
    noteEntity: GlobalUIOptimisticAnnotationEntity & {
        localSaveFailed?: true
    }
    relatedContentIds?: ContentEntity['id'][]
    unsavedReferences: SaveContentUnsavedReference[]
    publicToken?: string
    sharedResourceId?: string
    tag_ids: TagEntity['id'][]
    isUpdate: boolean
    savedAt: number
}

export type GlobalUIUnsavedAnnotationSavesStorage = {
    entries: GlobalUIUnsavedAnnotationSaveEntry[]
}

export type GlobalUICachedBulkImportProgressItem = {
    processingRequestId: string
    url: string
    status: SaveContentBulkImportProgressItem['status']
    contentEntityId?: string
    error?: string
    entityFetched?: boolean
}

export type GlobalUICachedBulkImportProgressJob = {
    id: string
    trigger: 'add-content' | 'search-bar'
    items: GlobalUICachedBulkImportProgressItem[]
    tagIds: string[]
    isExpanded: boolean
    createdAt: number
}

export type GlobalUICachedBulkImportProgressState = {
    version: 1
    jobs: GlobalUICachedBulkImportProgressJob[]
}

export interface GlobalUIStorageInterface {
    getSaveContentBulkImportProgressCache(): Promise<unknown>
    setSaveContentBulkImportProgressCache(
        value: GlobalUICachedBulkImportProgressState,
    ): Promise<void>
    clearSaveContentBulkImportProgressCache(): Promise<void>
    getAskAiDebugPreference(): Promise<boolean>
    getUnsavedAnnotationSaves(): Promise<unknown>
    setUnsavedAnnotationSaves(
        value: GlobalUIUnsavedAnnotationSavesStorage,
    ): Promise<void>
    clearUnsavedAnnotationSaves(): Promise<void>
}
