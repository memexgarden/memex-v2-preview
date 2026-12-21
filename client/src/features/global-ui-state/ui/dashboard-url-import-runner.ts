import { Effect } from 'effect'
import { isSaveCreditsErrorCode } from '@app/common/features/entitlements/save-insufficient-credits-error'
import type { FailedUrlInboxEntry } from '@app/common/features/page-interactions/types'
import {
    detectContentType,
    getContentIdForUrl,
} from '@app/common/features/page-interactions/utils'
import { generateUUID } from '@app/common/utils/generate-uuid'
import { isAccountChangedError } from '@/features/auth/utils/require-current-account'
import type {
    SaveContentBulkImportProgressListItem,
    SaveContentBulkImportProgressTrigger,
} from './base-logic'
import { savePdfUrlToLibrary } from '@/utils/save-pdf-url'
import { getImportableWebUrl } from './importable-web-url'
import {
    getUrlImportCreditFailureMessage,
    PENDING_URL_IMPORT_ID_PREFIX,
    safeNormalizeUrl,
    type PendingUrlImportItem,
} from './pending-url-import'
import type { DashboardUrlImportController } from './dashboard-url-import-controller'
import type { DashboardUrlImportHost } from './dashboard-url-import-types'

const OPTIMISTIC_REQUEST_ID_PREFIX = 'optimistic-save-content-import:'

export type ImportDashboardUrlsParams = {
    tagIds?: string[]
    source?: FailedUrlInboxEntry['source']
    trigger?: SaveContentBulkImportProgressTrigger
} & (
    | { urls: [string]; expectedUserId?: string }
    | { urls: string[]; expectedUserId?: undefined }
)

const tryAsync = <A>(run: () => Promise<A>): Effect.Effect<A, unknown> =>
    Effect.tryPromise({ try: run, catch: (error) => error })

const recordFailureSafelyEffect = (
    host: DashboardUrlImportHost,
    params: Parameters<DashboardUrlImportHost['recordUrlImportFailure']>[0],
): Effect.Effect<FailedUrlInboxEntry | undefined, unknown> =>
    tryAsync(() => host.recordUrlImportFailure(params)).pipe(
        Effect.catch((inboxError) => {
            if (isAccountChangedError(inboxError)) {
                return Effect.fail(inboxError)
            }
            host.reportProcessingError(inboxError, 'record-url-import-failure')
            return Effect.succeed(undefined)
        }),
    )

export function runDashboardUrlImportEffect(
    controller: DashboardUrlImportController,
    host: DashboardUrlImportHost,
    params: ImportDashboardUrlsParams,
): Effect.Effect<void, unknown> {
    return Effect.suspend(() => {
        const source = params.source ?? 'dashboard-manual'
        const trigger = params.trigger ?? 'add-content'
        const tagIds = [...new Set((params.tagIds ?? []).filter(Boolean))]
        const { expectedUserId } = params
        const importableUrls: string[] = []
        let jobId: string | null = null
        let receivedSaveResult = false
        let pendingItems: PendingUrlImportItem[] = []

        const workflow = Effect.gen(function* () {
            for (const url of params.urls) {
                const trimmedUrl = url.trim()
                if (!trimmedUrl) {
                    continue
                }

                const importableUrl = getImportableWebUrl(trimmedUrl)
                if (!importableUrl) {
                    yield* tryAsync(() =>
                        host.recordUrlImportFailure({
                            url: trimmedUrl,
                            normalizedUrl: trimmedUrl,
                            source,
                            failureCode: 'invalid-url-payload',
                            failureMessage: 'URL could not be imported.',
                            expectedUserId,
                        }),
                    )
                    continue
                }

                importableUrls.push(importableUrl)
            }

            if (importableUrls.length === 0) {
                return
            }

            const now = Date.now()
            pendingItems = importableUrls.map((url, index) => ({
                pendingId: `${PENDING_URL_IMPORT_ID_PREFIX}${generateUUID()}`,
                url,
                normalizedUrl: safeNormalizeUrl(url),
                contentType: detectContentType(url),
                tagIds,
                trigger,
                createdAt: now + (importableUrls.length - index),
                loadState: 'running',
            }))
            controller.registerPendingItems(pendingItems)
            yield* Effect.forkDetach(
                tryAsync(() => host.loadAutoTaggingRules()).pipe(
                    Effect.asVoid,
                    Effect.catch((error) => {
                        host.reportProcessingError(
                            error,
                            'load-auto-tagging-rules',
                        )
                        return Effect.void
                    }),
                ),
                { startImmediately: true },
            )

            jobId = host.createBulkImportJobId(trigger)
            host.startOptimisticBulkImportProgress({
                jobId,
                urls: importableUrls,
                tagIds,
                trigger,
            })

            const creditCheck = yield* tryAsync(() =>
                host.ensureCreditsOrPromptUpgrade({
                    source: 'shared-url-import',
                }),
            )
            if (!creditCheck.allowed) {
                const failureMessage =
                    getUrlImportCreditFailureMessage(creditCheck)
                const failedEntries = yield* Effect.forEach(
                    importableUrls,
                    (url) =>
                        recordFailureSafelyEffect(host, {
                            url,
                            normalizedUrl: safeNormalizeUrl(url),
                            source,
                            failureCode: 'INSUFFICIENT_CREDITS',
                            failureMessage,
                            expectedUserId,
                        }),
                    { concurrency: 'unbounded' },
                )
                pendingItems.forEach((item, index) => {
                    controller.markPendingFailed({
                        pendingId: item.pendingId,
                        errorMessage: failureMessage,
                        failedUrlInboxEntryId: failedEntries[index]?.id,
                    })
                })
                host.startBulkImportProgress({
                    jobId,
                    items: importableUrls.map((url, index) => ({
                        processingRequestId: `${OPTIMISTIC_REQUEST_ID_PREFIX}${jobId}:credit-failed:${index}`,
                        url,
                        status: 'failed',
                        error: failureMessage,
                    })),
                    tagIds,
                    trigger,
                })
                return
            }

            if (importableUrls.length === 1) {
                const url = importableUrls[0] as string
                const pendingItem = pendingItems[0] as PendingUrlImportItem
                const entity =
                    detectContentType(url) === 'pdf'
                        ? yield* tryAsync(() =>
                              savePdfUrlToLibrary({
                                  url,
                                  pageInteractions:
                                      host.bgModules.pageInteractions,
                                  tagIds,
                                  expectedUserId,
                              }),
                          )
                        : yield* tryAsync(() =>
                              host.bgModules.pageInteractions.saveContentEntity(
                                  {
                                      data: {
                                          url,
                                          external_id: getContentIdForUrl(url),
                                      },
                                      ...(tagIds.length > 0
                                          ? { tag_ids: tagIds }
                                          : {}),
                                      ...(expectedUserId !== undefined
                                          ? { expectedUserId }
                                          : {}),
                                  },
                              ),
                          )
                receivedSaveResult = true
                host.startBulkImportProgress({
                    jobId,
                    items: [
                        {
                            processingRequestId: `${OPTIMISTIC_REQUEST_ID_PREFIX}${jobId}:complete:0`,
                            url,
                            status: 'succeeded',
                            contentEntityId: entity.id,
                            entityFetched: true,
                        },
                    ],
                    tagIds,
                    trigger,
                })
                yield* controller.finalizePendingImport({
                    pendingId: pendingItem.pendingId,
                    url,
                    entity,
                    expectedUserId,
                })
                return
            }

            const result = yield* tryAsync(() =>
                host.bgModules.pageInteractions.saveContentEntityBatch({
                    items: importableUrls.map((url) => ({
                        data: {
                            url,
                            external_id: getContentIdForUrl(url),
                        },
                        ...(tagIds.length > 0 ? { tag_ids: tagIds } : {}),
                    })),
                }),
            )
            receivedSaveResult = true
            const batchJobId = jobId
            if (!batchJobId) {
                return
            }

            const progressItems: SaveContentBulkImportProgressListItem[] = []
            const ranOutOfCredits = result.results.some(
                (item) => !item.ok && isSaveCreditsErrorCode(item.errorCode),
            )
            result.results.forEach((item, index) => {
                const url = importableUrls[index]
                const pendingItem = pendingItems[index]
                if (!url || !pendingItem) {
                    return
                }

                if (!item.ok) {
                    progressItems.push({
                        processingRequestId: `${OPTIMISTIC_REQUEST_ID_PREFIX}${batchJobId}:failed:${index}`,
                        url,
                        status: 'failed',
                        error: item.error,
                    })
                    return
                }

                if ('queued' in item) {
                    pendingItem.processingRequestId = item.processingRequestId
                    progressItems.push({
                        processingRequestId: item.processingRequestId,
                        url,
                        status: 'queued',
                    })
                    return
                }

                progressItems.push({
                    processingRequestId: `${OPTIMISTIC_REQUEST_ID_PREFIX}${batchJobId}:complete:${index}`,
                    url,
                    status: 'succeeded',
                    contentEntityId: item.entity.id,
                    entityFetched: true,
                })
            })

            host.startBulkImportProgress({
                jobId: batchJobId,
                items: progressItems,
                tagIds,
                trigger,
            })

            if (ranOutOfCredits) {
                host.showOutOfCreditsOverlay()
            }

            yield* Effect.forEach(
                result.results,
                (item, index) =>
                    Effect.gen(function* () {
                        const url = importableUrls[index]
                        const pendingItem = pendingItems[index]
                        if (!url || !pendingItem) {
                            return
                        }

                        if (!item.ok) {
                            if (!isSaveCreditsErrorCode(item.errorCode)) {
                                host.reportProcessingError(
                                    new Error(item.error),
                                    'dashboard-url-import-item',
                                )
                            }
                            const failedEntry =
                                yield* recordFailureSafelyEffect(host, {
                                    url,
                                    normalizedUrl: safeNormalizeUrl(url),
                                    source,
                                    failureCode:
                                        item.errorCode ??
                                        'save-content-entity-error',
                                    failureMessage: item.error,
                                })
                            controller.markPendingFailed({
                                pendingId: pendingItem.pendingId,
                                errorMessage: item.error,
                                failedUrlInboxEntryId: failedEntry?.id,
                            })
                            return
                        }

                        if ('queued' in item) {
                            return
                        }

                        yield* controller.finalizePendingImport({
                            pendingId: pendingItem.pendingId,
                            url,
                            entity: item.entity,
                        })
                    }),
                { concurrency: 'unbounded' },
            )
        })

        return workflow.pipe(
            Effect.catch((error) =>
                Effect.gen(function* () {
                    if (isAccountChangedError(error)) {
                        controller.cancelPendingItems(pendingItems)
                        host.removeCancelledBulkImportProgress(jobId)
                        return yield* Effect.fail(error)
                    }
                    const failureMessage =
                        error instanceof Error &&
                        error.message.trim().length > 0
                            ? error.message
                            : 'Import failed'
                    if (receivedSaveResult) {
                        host.reportProcessingError(
                            error,
                            'finalize-dashboard-url-import',
                        )
                        return
                    }
                    const errorCode =
                        error && typeof error === 'object'
                            ? (error as { errorCode?: unknown }).errorCode
                            : undefined
                    const ranOutOfCredits = isSaveCreditsErrorCode(errorCode)
                    if (!ranOutOfCredits) {
                        host.reportProcessingError(
                            error,
                            'dashboard-url-import',
                        )
                    }
                    const failedEntries: Array<
                        FailedUrlInboxEntry | undefined
                    > = []
                    yield* Effect.forEach(importableUrls, (url) =>
                        recordFailureSafelyEffect(host, {
                            url,
                            normalizedUrl: safeNormalizeUrl(url),
                            source,
                            failureCode: 'save-content-entity-error',
                            failureMessage,
                            expectedUserId,
                        }).pipe(
                            Effect.tap((entry) =>
                                Effect.sync(() => {
                                    failedEntries.push(entry)
                                }),
                            ),
                        ),
                    ).pipe(
                        Effect.catch((inboxError) => {
                            if (isAccountChangedError(inboxError)) {
                                controller.cancelPendingItems(pendingItems)
                                host.removeCancelledBulkImportProgress(jobId)
                            } else {
                                controller.failPendingItems(
                                    pendingItems,
                                    failureMessage,
                                    failedEntries,
                                )
                            }
                            return Effect.fail(inboxError)
                        }),
                    )
                    controller.failPendingItems(
                        pendingItems,
                        failureMessage,
                        failedEntries,
                    )
                    if (jobId) {
                        host.startBulkImportProgress({
                            jobId,
                            items: importableUrls.map((url, index) => ({
                                processingRequestId: `${OPTIMISTIC_REQUEST_ID_PREFIX}${jobId}:error:${index}`,
                                url,
                                status: 'failed',
                                error: failureMessage,
                            })),
                            tagIds,
                            trigger,
                        })
                    }
                    if (ranOutOfCredits) {
                        host.showOutOfCreditsOverlay()
                    }
                    return yield* Effect.fail(error)
                }),
            ),
        )
    })
}
