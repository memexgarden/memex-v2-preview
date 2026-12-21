import type {
    ContentEntity,
    FailedUrlInboxEntry,
} from '@app/common/features/page-interactions/types'
import type { ExtDependencies } from '@/types'
import type { ExtUIEvent } from '@/ui-scripts/types'
import type {
    EnsureCreditsResult,
    PendingSearchEntry,
    SaveContentBulkImportProgressListItem,
    SaveContentBulkImportProgressTrigger,
} from './base-logic'

export interface DashboardUrlImportHost {
    readonly bgModules: ExtDependencies['bgModules']
    getSignal(): AbortSignal
    getCachedContentEntity(id: string): ContentEntity | undefined
    addContentEntitiesToCache(entities: ContentEntity[]): void
    setPendingSearchEntry(id: string, entry: PendingSearchEntry): void
    removePendingSearchEntry(id: string): void
    setEntitySaving(entityId: string, saving: boolean): void
    loadAutoTaggingRules(): Promise<unknown>
    ensureTagEntitiesLoaded(tagIds: string[]): Promise<unknown>
    emitSharedEvent(event: ExtUIEvent): void
    createBulkImportJobId(trigger: SaveContentBulkImportProgressTrigger): string
    startOptimisticBulkImportProgress(params: {
        jobId: string
        urls: string[]
        tagIds: string[]
        trigger: SaveContentBulkImportProgressTrigger
    }): void
    startBulkImportProgress(params: {
        jobId: string
        items: SaveContentBulkImportProgressListItem[]
        tagIds: string[]
        trigger: SaveContentBulkImportProgressTrigger
    }): void
    removeCancelledBulkImportProgress(jobId: string | null): void
    ensureCreditsOrPromptUpgrade(params: {
        source: 'shared-url-import'
    }): Promise<EnsureCreditsResult>
    showOutOfCreditsOverlay(): void
    reportProcessingError(error: unknown, step: string): void
    recordUrlImportFailure(params: {
        url: string
        normalizedUrl: string
        source: FailedUrlInboxEntry['source']
        failureCode?: string
        failureMessage: string
        expectedUserId?: string
    }): Promise<FailedUrlInboxEntry | undefined>
}

export interface QueuedImportSuccess {
    processingRequestId: string
    contentEntityId: string
    url: string
    entity?: ContentEntity
}
