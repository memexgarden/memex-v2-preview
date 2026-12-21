import type {
    SaveContentBulkImportProgressJob,
    SaveContentBulkImportProgressListItem,
    SaveContentBulkImportProgressState,
    SaveContentBulkImportProgressTrigger,
} from './base-logic'

export const SAVE_CONTENT_BULK_IMPORT_OPTIMISTIC_REQUEST_ID_PREFIX =
    'optimistic-save-content-import:'
export const SAVE_CONTENT_BULK_IMPORT_PROGRESS_CACHE_VERSION = 1

export type CachedSaveContentBulkImportProgressItem = Pick<
    SaveContentBulkImportProgressListItem,
    | 'processingRequestId'
    | 'url'
    | 'status'
    | 'contentEntityId'
    | 'error'
    | 'entityFetched'
>

export type CachedSaveContentBulkImportProgressJob = {
    id: string
    trigger: SaveContentBulkImportProgressTrigger
    items: CachedSaveContentBulkImportProgressItem[]
    tagIds: string[]
    isExpanded: boolean
    createdAt: number
}

export type CachedSaveContentBulkImportProgressState = {
    version: typeof SAVE_CONTENT_BULK_IMPORT_PROGRESS_CACHE_VERSION
    jobs: CachedSaveContentBulkImportProgressJob[]
}

export function normalizeImportProgressErrorMessage(error: unknown): string {
    if (error instanceof Error && error.message.trim()) {
        return error.message
    }
    if (typeof error === 'string' && error.trim()) {
        return error
    }
    return 'Import progress could not be loaded.'
}

function isSaveContentBulkImportProgressTrigger(
    value: unknown,
): value is SaveContentBulkImportProgressTrigger {
    return value === 'add-content' || value === 'search-bar'
}

function isSaveContentBulkImportProgressStatus(
    value: unknown,
): value is SaveContentBulkImportProgressListItem['status'] {
    return (
        value === 'queued' ||
        value === 'running' ||
        value === 'succeeded' ||
        value === 'failed'
    )
}

function getImportProgressCacheRecord(
    value: unknown,
): Record<string, unknown> | null {
    return value != null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null
}

function normalizeCachedSaveContentBulkImportProgressItem(
    value: unknown,
): CachedSaveContentBulkImportProgressItem | null {
    const record = getImportProgressCacheRecord(value)
    if (!record || typeof record.processingRequestId !== 'string') {
        return null
    }

    return {
        processingRequestId: record.processingRequestId,
        url: typeof record.url === 'string' ? record.url : '',
        status: isSaveContentBulkImportProgressStatus(record.status)
            ? record.status
            : 'queued',
        ...(typeof record.contentEntityId === 'string'
            ? { contentEntityId: record.contentEntityId }
            : {}),
        ...(typeof record.error === 'string' ? { error: record.error } : {}),
        ...(typeof record.entityFetched === 'boolean'
            ? { entityFetched: record.entityFetched }
            : {}),
    }
}

function normalizeCachedSaveContentBulkImportProgressJob(
    value: unknown,
): CachedSaveContentBulkImportProgressJob | null {
    const record = getImportProgressCacheRecord(value)
    if (
        !record ||
        typeof record.id !== 'string' ||
        !isSaveContentBulkImportProgressTrigger(record.trigger) ||
        !Array.isArray(record.items)
    ) {
        return null
    }

    const items = record.items.flatMap((item) => {
        const normalizedItem =
            normalizeCachedSaveContentBulkImportProgressItem(item)
        return normalizedItem ? [normalizedItem] : []
    })
    if (items.length === 0) {
        return null
    }

    return {
        id: record.id,
        trigger: record.trigger,
        items,
        tagIds: Array.isArray(record.tagIds)
            ? record.tagIds.filter((id): id is string => typeof id === 'string')
            : [],
        isExpanded:
            typeof record.isExpanded === 'boolean' ? record.isExpanded : false,
        createdAt: typeof record.createdAt === 'number' ? record.createdAt : 0,
    }
}

export function normalizeCachedSaveContentBulkImportProgressState(
    value: unknown,
): CachedSaveContentBulkImportProgressState | null {
    const record = getImportProgressCacheRecord(value)
    if (
        !record ||
        record.version !== SAVE_CONTENT_BULK_IMPORT_PROGRESS_CACHE_VERSION ||
        !Array.isArray(record.jobs)
    ) {
        return null
    }

    const jobs = record.jobs.flatMap((job) => {
        const normalizedJob =
            normalizeCachedSaveContentBulkImportProgressJob(job)
        return normalizedJob ? [normalizedJob] : []
    })

    return jobs.length > 0
        ? {
              version: SAVE_CONTENT_BULK_IMPORT_PROGRESS_CACHE_VERSION,
              jobs,
          }
        : null
}

export function isSaveContentBulkImportItemCloudBacked(
    item: Pick<SaveContentBulkImportProgressListItem, 'processingRequestId'>,
): boolean {
    return !item.processingRequestId.startsWith(
        SAVE_CONTENT_BULK_IMPORT_OPTIMISTIC_REQUEST_ID_PREFIX,
    )
}

export function isSaveContentBulkImportItemTerminal(
    item: SaveContentBulkImportProgressListItem,
): boolean {
    return (
        item.status === 'failed' ||
        (item.status === 'succeeded' &&
            (item.entityFetched === true ||
                !isSaveContentBulkImportItemCloudBacked(item)))
    )
}

export function isSaveContentBulkImportJobTerminal(
    job: SaveContentBulkImportProgressJob,
): boolean {
    return (
        job.items.length > 0 &&
        job.items.every((item) => isSaveContentBulkImportItemTerminal(item))
    )
}

export function getCachedSaveContentBulkImportProgressJobs(
    progress: SaveContentBulkImportProgressState | null | undefined,
): CachedSaveContentBulkImportProgressJob[] {
    return (
        progress?.jobs
            .filter((job) => !isSaveContentBulkImportJobTerminal(job))
            .map((job) => ({
                id: job.id,
                trigger: job.trigger,
                items: job.items
                    .filter((item) =>
                        isSaveContentBulkImportItemCloudBacked(item),
                    )
                    .map((item) => ({
                        processingRequestId: item.processingRequestId,
                        url: item.url,
                        status: item.status,
                        ...(item.contentEntityId
                            ? { contentEntityId: item.contentEntityId }
                            : {}),
                        ...(item.error ? { error: item.error } : {}),
                        ...(item.entityFetched != null
                            ? { entityFetched: item.entityFetched }
                            : {}),
                    })),
                tagIds: job.tagIds,
                isExpanded: job.isExpanded,
                createdAt: job.createdAt,
            }))
            .filter((job) => job.items.length > 0) ?? []
    )
}
