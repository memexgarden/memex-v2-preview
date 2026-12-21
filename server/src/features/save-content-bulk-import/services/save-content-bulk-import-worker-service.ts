export type SaveContentBulkImportQueuedItem = {
    id: string
    parent_request_id: string | null
}

export type SaveContentBulkImportItemOutcome = {
    ok: true
    claimed?: boolean
    failed?: boolean
}

export interface SaveContentBulkImportWorkerServiceInterface {
    invokeQueuedItem(input: {
        item: SaveContentBulkImportQueuedItem
        staleAfterMinutes: number
    }): Promise<SaveContentBulkImportItemOutcome>
}

export class SaveContentBulkImportWorkerService implements SaveContentBulkImportWorkerServiceInterface {
    constructor(
        private readonly config: {
            functionUrl: string
            serviceRoleKey: string
            workerServiceToken: string
            fetch: typeof globalThis.fetch
        },
    ) {}

    async invokeQueuedItem(input: {
        item: SaveContentBulkImportQueuedItem
        staleAfterMinutes: number
    }): Promise<SaveContentBulkImportItemOutcome> {
        const response = await this.config.fetch(this.config.functionUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-memex-key': this.config.serviceRoleKey,
                Authorization: `Bearer ${this.config.serviceRoleKey}`,
                'x-background-worker-token': this.config.workerServiceToken,
            },
            body: JSON.stringify({
                action: 'processQueuedSaveContentBulkImportItem',
                processingRequestId: input.item.id,
                staleAfterMinutes: input.staleAfterMinutes,
            }),
        })
        if (!response.ok) {
            const body = await response.text().catch(() => '')
            throw new Error(
                `save-content-entity queue item invocation failed for ${input.item.id} (status ${response.status}): ${body}`,
            )
        }
        const result: unknown = await response.json()
        if (
            !result ||
            typeof result !== 'object' ||
            !('ok' in result) ||
            result.ok !== true
        ) {
            throw new Error(
                `save-content-entity queue item invocation returned an invalid response for ${input.item.id}`,
            )
        }
        return {
            ok: true,
            ...('claimed' in result
                ? { claimed: Boolean(result.claimed) }
                : {}),
            ...('failed' in result ? { failed: Boolean(result.failed) } : {}),
        }
    }
}
