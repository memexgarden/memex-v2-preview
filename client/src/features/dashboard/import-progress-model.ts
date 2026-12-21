import type {
    SaveContentBulkImportProgressJob,
    SaveContentBulkImportProgressState,
    SaveContentBulkImportProgressTrigger,
} from '@/features/global-ui-state/ui/base-logic'

export type DashboardImportProgressJobStatus =
    | 'queued'
    | 'running'
    | 'completed'
    | 'failed'

export type DashboardImportProgressFailedItem = {
    id: string
    label: string
    errorMessage: string
}

export type DashboardImportProgressJob = {
    id: string
    kind: 'bulk-content'
    title: string
    description?: string
    status: DashboardImportProgressJobStatus
    successfulCount: number
    failedCount: number
    processedCount: number
    totalCount: number
    progressPercent: number
    errorMessage?: string
    failedItems?: DashboardImportProgressFailedItem[]
    isExpanded?: boolean
    bulkImportJobId?: string
}

export type DashboardImportProgressModel = {
    jobs: DashboardImportProgressJob[]
}

export function isDashboardImportProgressStatusTerminal(
    status: DashboardImportProgressJobStatus,
): boolean {
    return status === 'completed' || status === 'failed'
}

export function isDashboardImportProgressFinished(
    progress: DashboardImportProgressModel | null | undefined,
): boolean {
    return (
        progress != null &&
        progress.jobs.length > 0 &&
        progress.jobs.every((job) =>
            isDashboardImportProgressStatusTerminal(job.status),
        )
    )
}

export function filterSaveContentBulkImportProgressByTrigger(
    progress: SaveContentBulkImportProgressState | null | undefined,
    trigger: SaveContentBulkImportProgressTrigger,
): SaveContentBulkImportProgressState | null {
    const jobs = progress?.jobs.filter((job) => job.trigger === trigger) ?? []
    return jobs.length > 0 ? { jobs } : null
}

export function buildDashboardImportProgress(params: {
    bulkProgress?: SaveContentBulkImportProgressState | null
}): DashboardImportProgressModel | null {
    const jobs = params.bulkProgress?.jobs.map(mapBulkContentImportJob) ?? []

    return jobs.length > 0 ? { jobs } : null
}

function mapBulkContentImportJob(
    job: SaveContentBulkImportProgressJob,
): DashboardImportProgressJob {
    const totalCount = job.items.length
    const successfulCount = job.items.filter(
        (item) => item.status === 'succeeded',
    ).length
    const failedItems = job.items.filter((item) => item.status === 'failed')
    const failedCount = failedItems.length
    const processedCount = successfulCount + failedCount
    const status = getBulkContentImportJobStatus(job)

    return {
        id: `bulk-content:${job.id}`,
        kind: 'bulk-content',
        title: getBulkContentImportJobTitle(job, status),
        description:
            job.trigger === 'search-bar'
                ? 'Search bar import'
                : 'Add content import',
        status,
        successfulCount,
        failedCount,
        processedCount,
        totalCount,
        progressPercent:
            totalCount === 0
                ? 0
                : Math.round((processedCount / totalCount) * 100),
        failedItems: failedItems.map((item) => ({
            id: item.processingRequestId,
            label: item.url,
            errorMessage: item.error ?? 'Import failed',
        })),
        isExpanded: job.isExpanded,
        bulkImportJobId: job.id,
        errorMessage: job.errorMessage,
    }
}

function getBulkContentImportJobStatus(
    job: SaveContentBulkImportProgressJob,
): DashboardImportProgressJobStatus {
    if (job.items.some((item) => item.status === 'running')) {
        return 'running'
    }
    if (job.items.some((item) => item.status === 'queued')) {
        return 'queued'
    }
    if (
        job.items.length > 0 &&
        job.items.every((item) => item.status === 'failed')
    ) {
        return 'failed'
    }
    return 'completed'
}

function getBulkContentImportJobTitle(
    job: SaveContentBulkImportProgressJob,
    status: DashboardImportProgressJobStatus,
): string {
    const totalCount = job.items.length
    if (status === 'queued') {
        return totalCount === 1
            ? 'Import queued'
            : `${totalCount} imports queued`
    }
    if (status === 'running') {
        return totalCount === 1
            ? 'Importing URL'
            : `Importing ${totalCount} URLs`
    }
    if (status === 'failed') {
        return totalCount === 1
            ? 'Import failed'
            : `${totalCount} imports failed`
    }
    return totalCount === 1 ? 'Imported URL' : `Imported ${totalCount} URLs`
}

export function getDashboardImportJobStatusLabel(
    status: DashboardImportProgressJobStatus,
): string {
    if (status === 'queued') {
        return 'Queued'
    }
    if (status === 'running') {
        return 'Running'
    }
    if (status === 'failed') {
        return 'Failed'
    }
    return 'Done'
}
