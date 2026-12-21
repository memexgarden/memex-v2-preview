import type {
    SaveContentBulkImportQueuedItem,
    SaveContentBulkImportWorkerServiceInterface,
} from '../services/save-content-bulk-import-worker-service'

export type SaveContentBulkImportDrainInput = {
    parentRequestId?: string
    claimBatchSize: number
    refillBatchSize: number
    concurrency: number
    staleAfterMinutes: number
}

export type SaveContentBulkImportDrainResult = {
    claimed: number
    completed: number
    failed: number
}

export interface SaveContentBulkImportWorkerStorage {
    listQueuedItems(input: {
        limit: number
        parentRequestId?: string
        staleAfterMinutes: number
    }): Promise<SaveContentBulkImportQueuedItem[]>
}

export class SaveContentBulkImportWorkerLogic {
    constructor(
        private readonly deps: {
            storage: SaveContentBulkImportWorkerStorage
            service: SaveContentBulkImportWorkerServiceInterface
        },
    ) {}

    async drain(
        input: SaveContentBulkImportDrainInput,
    ): Promise<SaveContentBulkImportDrainResult> {
        const pendingItems: SaveContentBulkImportQueuedItem[] = []
        const activeItems = new Map<string, Promise<void>>()
        let hasLoadedInitialQueue = false
        let exhaustedQueue = false
        let claimed = 0
        let completed = 0
        let failed = 0

        const loadMoreItems = async () => {
            const limit = hasLoadedInitialQueue
                ? input.refillBatchSize
                : input.claimBatchSize
            hasLoadedInitialQueue = true
            const items = await this.deps.storage.listQueuedItems({
                limit,
                parentRequestId: input.parentRequestId,
                staleAfterMinutes: input.staleAfterMinutes,
            })
            if (items.length === 0) {
                exhaustedQueue = true
                return
            }
            pendingItems.push(...items)
        }
        const startNextItems = () => {
            while (
                activeItems.size < input.concurrency &&
                pendingItems.length > 0
            ) {
                const item = pendingItems.shift()
                if (!item?.id || activeItems.has(item.id)) continue
                const promise = this.deps.service
                    .invokeQueuedItem({
                        item,
                        staleAfterMinutes: input.staleAfterMinutes,
                    })
                    .then((result) => {
                        if (!result.claimed) return
                        claimed += 1
                        completed += 1
                        if (result.failed) failed += 1
                    })
                    .finally(() => {
                        activeItems.delete(item.id)
                    })
                activeItems.set(item.id, promise)
            }
        }
        while (true) {
            if (pendingItems.length === 0 && !exhaustedQueue)
                await loadMoreItems()
            startNextItems()
            if (activeItems.size === 0) {
                if (exhaustedQueue) break
                continue
            }
            await Promise.race(activeItems.values())
        }
        return { claimed, completed, failed }
    }
}
