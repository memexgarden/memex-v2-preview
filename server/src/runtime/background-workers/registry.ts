import type { BackgroundWorkerRunnerFactory } from './types'

export const backgroundRunnerFactories = new Map<
    string,
    BackgroundWorkerRunnerFactory
>([
    [
        'qdrant-search-sync',
        async (options) => {
            const module = await import('./runners/qdrant-search-sync.js')
            return module.createQdrantSearchSyncRunner(options)
        },
    ],
    [
        'chat-thread-indexing',
        async (options) => {
            const module = await import('./runners/chat-thread-indexing.js')
            return module.createChatThreadIndexingRunner(options)
        },
    ],
    [
        'pdf-ingestion',
        async (options) => {
            const module = await import('./runners/pdf-ingestion.js')
            return module.createPdfIngestionRunner(options)
        },
    ],
    [
        'auto-tagging-backfill',
        async (options) => {
            const module = await import('./runners/auto-tagging-backfill.js')
            return module.createAutoTaggingBackfillRunner(options)
        },
    ],
    [
        'named-entity-indexing',
        async (options) => {
            const module = await import('./runners/named-entity-indexing.js')
            return module.createNamedEntityIndexingRunner(options)
        },
    ],
    [
        'save-content-bulk-import',
        async (options) => {
            const module = await import('./runners/save-content-bulk-import.js')
            return module.createSaveContentBulkImportRunner(options)
        },
    ],
    [
        'x-history-import',
        async (options) => {
            const module = await import('./runners/x-history-import.js')
            return module.createXHistoryImportRunner(options)
        },
    ],
    [
        'media-transcription',
        async (options) => {
            const module = await import('./runners/media-transcription.js')
            return module.createMediaTranscriptionRunner(options)
        },
    ],
    [
        'x-sync-sweep',
        async (options) => {
            const module = await import('./runners/x-sync-sweep.js')
            return module.createXSyncSweepRunner(options)
        },
    ],
    [
        'model-catalog-refresh',
        async (options) => {
            const module = await import('./runners/model-catalog-refresh.js')
            return module.createModelCatalogRefreshRunner(options)
        },
    ],
    [
        'content-body-cleanup',
        async (options) => {
            const module = await import('./runners/content-body-cleanup.js')
            return module.createContentBodyCleanupRunner(options)
        },
    ],
    [
        'content-indexing-resume',
        async (options) => {
            const module = await import('./runners/content-indexing-resume.js')
            return module.createContentIndexingResumeRunner(options)
        },
    ],
])

export function getAvailableBackgroundRunnerNames() {
    return [...backgroundRunnerFactories.keys()].sort()
}
