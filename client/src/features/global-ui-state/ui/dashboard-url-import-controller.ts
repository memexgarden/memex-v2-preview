import { Effect, Result } from 'effect'
import type {
    ContentEntity,
    FailedUrlInboxEntry,
} from '@app/common/features/page-interactions/types'
import { isAccountChangedError } from '@/features/auth/utils/require-current-account'
import {
    doesEntityMatchPendingUrl,
    mergeSaveReplyWithCachedEntity,
    safeNormalizeUrl,
    type PendingUrlImportItem,
} from './pending-url-import'
import {
    runDashboardUrlImportEffect,
    type ImportDashboardUrlsParams,
} from './dashboard-url-import-runner'
import type {
    DashboardUrlImportHost,
    QueuedImportSuccess,
} from './dashboard-url-import-types'
import type { SaveContentBulkImportProgressTrigger } from './base-logic'

export type { DashboardUrlImportHost } from './dashboard-url-import-types'

export class DashboardUrlImportController {
    private readonly pendingById = new Map<string, PendingUrlImportItem>()
    private readonly activeEntityIds = new Map<string, string>()
    private readonly broadcastFetchedEntityIds = new Set<string>()

    constructor(private readonly host: DashboardUrlImportHost) {}

    hasRunningPendingImports(): boolean {
        for (const item of this.pendingById.values()) {
            if (item.loadState === 'running' && item.swappedEntityId == null) {
                return true
            }
        }
        return false
    }

    clear(): void {
        for (const item of this.pendingById.values()) {
            if (item.swappedEntityId) {
                this.host.setEntitySaving(item.swappedEntityId, false)
            }
        }
        for (const entityId of this.activeEntityIds.keys()) {
            this.host.setEntitySaving(entityId, false)
        }
        this.pendingById.clear()
        this.activeEntityIds.clear()
        this.broadcastFetchedEntityIds.clear()
    }

    markEntityFetchedFromBroadcast(entityId: string): void {
        if (
            this.activeEntityIds.has(entityId) ||
            this.hasRunningPendingImports()
        ) {
            this.broadcastFetchedEntityIds.add(entityId)
        }
    }

    getPendingTrigger(
        idOrInboxId: string,
    ): SaveContentBulkImportProgressTrigger | undefined {
        const direct = this.pendingById.get(idOrInboxId)
        if (direct) {
            return direct.trigger
        }
        for (const item of this.pendingById.values()) {
            if (
                item.failedUrlInboxEntryId === idOrInboxId ||
                item.normalizedUrl === idOrInboxId
            ) {
                return item.trigger
            }
        }
        return undefined
    }

    removePendingByFailedInboxId(idOrPendingId: string): void {
        const direct = this.pendingById.get(idOrPendingId)
        if (direct) {
            this.clearSavingForItem(direct)
            this.pendingById.delete(idOrPendingId)
            this.host.removePendingSearchEntry(idOrPendingId)
            this.host.emitSharedEvent({
                type: 'dashboardUrlImportPendingRemoved',
                pendingId: idOrPendingId,
                url: direct.url,
            })
            return
        }
        for (const [pendingId, item] of this.pendingById.entries()) {
            if (item.failedUrlInboxEntryId === idOrPendingId) {
                this.clearSavingForItem(item)
                this.pendingById.delete(pendingId)
                this.host.removePendingSearchEntry(pendingId)
                this.host.emitSharedEvent({
                    type: 'dashboardUrlImportPendingRemoved',
                    pendingId,
                    url: item.url,
                })
            }
        }
    }

    registerPendingItems(items: PendingUrlImportItem[]): void {
        const incomingNormalizedUrls = new Set(
            items.map((item) => item.normalizedUrl),
        )
        for (const [existingId, existingItem] of this.pendingById.entries()) {
            if (
                existingItem.loadState === 'error' &&
                incomingNormalizedUrls.has(existingItem.normalizedUrl)
            ) {
                this.pendingById.delete(existingId)
                this.host.removePendingSearchEntry(existingId)
                this.host.emitSharedEvent({
                    type: 'dashboardUrlImportPendingRemoved',
                    pendingId: existingId,
                    url: existingItem.url,
                })
            }
        }
        for (const item of items) {
            this.pendingById.set(item.pendingId, item)
            this.host.setPendingSearchEntry(item.pendingId, {
                url: item.url,
                loadState: 'running',
                contentType: item.contentType,
                tagIds: item.tagIds,
                createdAt: item.createdAt,
            })
        }
        this.host.emitSharedEvent({
            type: 'dashboardUrlImportPendingStarted',
            entries: items.map((item) => ({
                pendingId: item.pendingId,
                url: item.url,
                normalizedUrl: item.normalizedUrl,
                contentType: item.contentType,
                tagIds: item.tagIds,
                createdAt: item.createdAt,
            })),
        })
    }

    cancelPendingItems(items: PendingUrlImportItem[]): void {
        for (const item of items) {
            this.clearSavingForItem(item)
            this.pendingById.delete(item.pendingId)
            this.host.removePendingSearchEntry(item.pendingId)
            this.host.emitSharedEvent({
                type: 'dashboardUrlImportPendingRemoved',
                pendingId: item.pendingId,
                url: item.url,
            })
        }
    }

    failPendingItems(
        items: PendingUrlImportItem[],
        errorMessage: string,
        failedEntries: Array<FailedUrlInboxEntry | undefined>,
    ): void {
        items.forEach((item, index) => {
            if (item.swappedEntityId) {
                this.clearSavingForItem(item)
                this.pendingById.delete(item.pendingId)
                return
            }
            this.markPendingFailed({
                pendingId: item.pendingId,
                errorMessage,
                failedUrlInboxEntryId: failedEntries[index]?.id,
            })
        })
    }

    findMatchingRunningPending(
        entity: ContentEntity,
    ): PendingUrlImportItem | null {
        for (const item of this.pendingById.values()) {
            if (item.loadState !== 'running' || item.swappedEntityId != null) {
                continue
            }
            if (doesEntityMatchPendingUrl(entity, item)) {
                return item
            }
        }
        return null
    }

    findPendingByProcessingRequestOrUrl(params: {
        processingRequestId?: string
        url?: string
    }): PendingUrlImportItem | null {
        if (params.processingRequestId) {
            for (const item of this.pendingById.values()) {
                if (item.processingRequestId === params.processingRequestId) {
                    return item
                }
            }
        }
        if (params.url) {
            const normalized = safeNormalizeUrl(params.url)
            for (const item of this.pendingById.values()) {
                if (
                    item.loadState === 'running' &&
                    item.normalizedUrl === normalized
                ) {
                    return item
                }
            }
        }
        return null
    }

    /**
     * Applies a save-reply entity directly to cache without re-fetching,
     * preserving any newer broadcast fields or tags already in the cache.
     */
    applySaveReplyEntitySnapshot(entity: ContentEntity): ContentEntity {
        const matchedPending = this.findMatchingRunningPending(entity)
        const isActiveImport =
            matchedPending != null || this.activeEntityIds.has(entity.id)
        if (!isActiveImport) {
            this.host.addContentEntitiesToCache([entity])
            return entity
        }

        const merged = mergeSaveReplyWithCachedEntity(
            entity,
            this.host.getCachedContentEntity(entity.id),
            {
                preferCachedOnTie: this.broadcastFetchedEntityIds.has(
                    entity.id,
                ),
            },
        )
        this.host.addContentEntitiesToCache([merged])
        if (matchedPending && matchedPending.swappedEntityId == null) {
            this.markSwappedFromBroadcast(matchedPending.pendingId, merged, {
                keepSaving: true,
            })
        }
        return merged
    }

    markSwappedFromBroadcast(
        pendingId: string,
        entity: ContentEntity,
        options?: { keepSaving?: boolean },
    ): void {
        const item = this.pendingById.get(pendingId)
        if (!item) {
            return
        }
        item.swappedEntityId = entity.id
        this.activeEntityIds.set(entity.id, pendingId)
        this.host.removePendingSearchEntry(pendingId)
        if (options?.keepSaving !== false) {
            this.host.setEntitySaving(entity.id, true)
        } else {
            this.host.setEntitySaving(entity.id, false)
        }
        this.host.emitSharedEvent({
            type: 'dashboardUrlImportPendingSwapped',
            pendingId,
            url: item.url,
            entity,
        })
    }

    markPendingFailed(params: {
        pendingId: string
        errorMessage: string
        failedUrlInboxEntryId?: string
    }): void {
        const item = this.pendingById.get(params.pendingId)
        if (!item) {
            return
        }
        item.loadState = 'error'
        item.errorMessage = params.errorMessage
        item.failedUrlInboxEntryId = params.failedUrlInboxEntryId
        this.host.setPendingSearchEntry(params.pendingId, {
            url: item.url,
            loadState: 'error',
            errorMessage: params.errorMessage,
            contentType: item.contentType,
            tagIds: item.tagIds,
            createdAt: item.createdAt,
            failedUrlInboxEntryId: params.failedUrlInboxEntryId,
        })
        this.host.emitSharedEvent({
            type: 'dashboardUrlImportPendingFailed',
            pendingId: params.pendingId,
            url: item.url,
            errorMessage: params.errorMessage,
            failedUrlInboxEntryId: params.failedUrlInboxEntryId,
        })
    }

    // The bulk import's completion pass is Promise code, so it keeps this facade.
    finalizeQueuedBulkImportSuccess(
        params: QueuedImportSuccess,
    ): Promise<void> {
        return Effect.runPromise(
            this.finalizeQueuedBulkImportSuccessEffect(params),
        )
    }

    private finalizeQueuedBulkImportSuccessEffect(
        params: QueuedImportSuccess,
    ): Effect.Effect<void, unknown> {
        return Effect.gen({ self: this }, function* () {
            const item = this.findPendingByProcessingRequestOrUrl({
                processingRequestId: params.processingRequestId,
                url: params.url,
            })
            let resolvedEntity: ContentEntity | null = params.entity ?? null
            let loadError: unknown = null

            if (!resolvedEntity) {
                const read = yield* Effect.result(
                    Effect.tryPromise({
                        try: () =>
                            this.fetchFreshEntity(params.contentEntityId),
                        catch: (error) => error,
                    }),
                )
                if (Result.isFailure(read)) loadError = read.failure
                else resolvedEntity = read.success
                if (this.host.getSignal().aborted) {
                    return
                }
            }

            if (!resolvedEntity) {
                const failureMessage =
                    loadError instanceof Error
                        ? loadError.message
                        : 'Saved link could not be loaded into your library.'
                this.host.reportProcessingError(
                    loadError ??
                        new Error(
                            `Queued URL import entity missing (${params.contentEntityId})`,
                        ),
                    'queued-url-import-load-entity',
                )
                this.host.emitSharedEvent({
                    type: 'showError',
                    errorCategory: 'red',
                    message: failureMessage,
                })
                this.clearSavingForItem(item, params.contentEntityId)
                if (item && item.swappedEntityId == null) {
                    this.markPendingFailed({
                        pendingId: item.pendingId,
                        errorMessage: failureMessage,
                    })
                } else if (item) {
                    this.pendingById.delete(item.pendingId)
                }
                return
            }

            const merged = mergeSaveReplyWithCachedEntity(
                resolvedEntity,
                this.host.getCachedContentEntity(resolvedEntity.id),
                {
                    preferCachedOnTie: this.broadcastFetchedEntityIds.has(
                        resolvedEntity.id,
                    ),
                },
            )
            this.host.addContentEntitiesToCache([merged])
            this.clearSavingForItem(item, merged.id)
            if (item && item.swappedEntityId == null) {
                this.markSwappedFromBroadcast(item.pendingId, merged, {
                    keepSaving: false,
                })
            } else {
                this.host.emitSharedEvent({
                    type: 'entityUpdated',
                    entity: merged,
                })
            }
            this.host.emitSharedEvent({
                type: 'dashboardUrlImportPendingFinished',
                entity: merged,
            })
            if (item) {
                this.pendingById.delete(item.pendingId)
            }
            yield* this.ensureTagsLoadedSafelyEffect(merged.tag_ids ?? [])
        })
    }

    markQueuedBulkImportFailed(params: {
        processingRequestId: string
        url: string
        errorMessage: string
    }): void {
        const item = this.findPendingByProcessingRequestOrUrl({
            processingRequestId: params.processingRequestId,
            url: params.url,
        })
        if (!item) {
            return
        }
        if (item.swappedEntityId) {
            this.clearSavingForItem(item)
            this.pendingById.delete(item.pendingId)
            return
        }
        this.markPendingFailed({
            pendingId: item.pendingId,
            errorMessage: params.errorMessage,
        })
    }

    finalizePendingImport(params: {
        pendingId: string
        url: string
        entity: ContentEntity
        expectedUserId?: string
    }): Effect.Effect<void, unknown> {
        return Effect.gen({ self: this }, function* () {
            // Preserve the pre-swap account check when expectedUserId is supplied.
            if (params.expectedUserId !== undefined) {
                yield* this.deleteFailedInboxEntryEffect(
                    params.url,
                    params.expectedUserId,
                )
                if (this.host.getSignal().aborted) return
            }

            const item = this.pendingById.get(params.pendingId)
            const merged = mergeSaveReplyWithCachedEntity(
                params.entity,
                this.host.getCachedContentEntity(params.entity.id),
                {
                    preferCachedOnTie: this.broadcastFetchedEntityIds.has(
                        params.entity.id,
                    ),
                },
            )
            this.host.addContentEntitiesToCache([merged])
            this.clearSavingForItem(item, merged.id)

            if (item && item.swappedEntityId == null) {
                this.markSwappedFromBroadcast(item.pendingId, merged, {
                    keepSaving: false,
                })
            } else {
                this.host.emitSharedEvent({
                    type: 'entityUpdated',
                    entity: merged,
                })
            }
            this.host.emitSharedEvent({
                type: 'dashboardUrlImportPendingFinished',
                entity: merged,
            })
            this.pendingById.delete(params.pendingId)

            yield* this.ensureTagsLoadedSafelyEffect(merged.tag_ids ?? [])
            if (this.host.getSignal().aborted) return

            if (params.expectedUserId === undefined) {
                yield* this.deleteFailedInboxEntryEffect(params.url, undefined)
            }
        })
    }

    private deleteFailedInboxEntryEffect(
        url: string,
        expectedUserId: string | undefined,
    ): Effect.Effect<void, unknown> {
        return Effect.tryPromise({
            try: () =>
                this.host.bgModules.pageInteractions.deleteFailedUrlInboxEntryByNormalizedUrl(
                    {
                        normalizedUrl: safeNormalizeUrl(url),
                        ...(expectedUserId !== undefined
                            ? { expectedUserId }
                            : {}),
                    },
                ),
            catch: (error) => error,
        }).pipe(
            Effect.asVoid,
            Effect.catch((error) => {
                if (isAccountChangedError(error)) {
                    return expectedUserId !== undefined
                        ? Effect.fail(error)
                        : Effect.void
                }
                this.host.reportProcessingError(
                    error,
                    'delete-failed-url-inbox-entry',
                )
                return Effect.void
            }),
        )
    }

    private ensureTagsLoadedSafelyEffect(
        tagIds: string[],
    ): Effect.Effect<void> {
        if (tagIds.length === 0) {
            return Effect.void
        }
        return Effect.tryPromise({
            try: () => this.host.ensureTagEntitiesLoaded(tagIds),
            catch: (error) => error,
        }).pipe(
            Effect.asVoid,
            Effect.catch((error) => {
                this.host.reportProcessingError(error, 'load-url-import-tags')
                return Effect.void
            }),
        )
    }

    importDashboardUrls = (params: ImportDashboardUrlsParams): Promise<void> =>
        Effect.runPromise(runDashboardUrlImportEffect(this, this.host, params))

    private clearSavingForItem(
        item: PendingUrlImportItem | null | undefined,
        replyEntityId?: string,
    ): void {
        const entityIds = new Set<string>()
        if (replyEntityId) {
            entityIds.add(replyEntityId)
        }
        if (item?.swappedEntityId) {
            entityIds.add(item.swappedEntityId)
        }
        for (const entityId of entityIds) {
            this.host.setEntitySaving(entityId, false)
            this.activeEntityIds.delete(entityId)
            this.broadcastFetchedEntityIds.delete(entityId)
        }
    }

    private async fetchFreshEntity(
        entityId: string,
    ): Promise<ContentEntity | null> {
        const [entity] =
            await this.host.bgModules.pageInteractions.getContentEntities({
                contentIds: [entityId],
            })
        return entity ?? null
    }
}
