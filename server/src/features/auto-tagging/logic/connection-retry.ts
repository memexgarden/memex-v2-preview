import type { FunctionHandlerDeps } from '../../../functions/types'
import {
    AutoTaggingStorage,
    type AutoTaggingFailedStageRow,
    type AutoTaggingOutcomeRow,
} from '../storage'
import { enqueueAutoTaggingBackfillForContentEntities } from './backfill'

const BACKFILL_QUEUE_SOURCE = 'auto-tagging-backfill'

/**
 * Provider runtime messages for a task that found no usable connected
 * account. Rows that failed before `recordAiConnectionUnavailable` stored its
 * marker carry only these.
 */
const CONNECTION_UNAVAILABLE_ERROR_TEXTS = [
    'Connect an account for the selected AI model before using this feature',
    'Connect an AI provider subscription before using auto-tagging.',
    'The selected AI model is not available through a connected account',
]

export type ConnectionRetryUserResult = {
    userId: string
    connectedAt: string | null
    retryContentEntityIds: string[]
    ruleCount: number
    eligibleCount: number
    queuedCount: number
    updatedCount: number
    skippedAlreadyTaggedCount: number
}

function isConnectionUnavailableFailure(
    row: Pick<AutoTaggingFailedStageRow, 'error' | 'connectionUnavailable'>,
): boolean {
    if (row.connectionUnavailable) {
        return true
    }
    const error = row.error
    return (
        error != null &&
        CONNECTION_UNAVAILABLE_ERROR_TEXTS.some((text) => error.includes(text))
    )
}

function isActiveBackfillRow(row: AutoTaggingOutcomeRow): boolean {
    return (
        row.source === BACKFILL_QUEUE_SOURCE &&
        (row.overallStatus === 'queued' || row.overallStatus === 'running')
    )
}

function isTerminalAutoTaggingRow(row: AutoTaggingOutcomeRow): boolean {
    return (
        row.autoTaggingStatus === 'completed' ||
        row.autoTaggingStatus === 'failed' ||
        row.autoTaggingStatus === 'skipped'
    )
}

/**
 * An item needs a retry when its latest auto-tagging outcome is a failure
 * for want of a connected account, that failure happened before the user's
 * latest (re)connect, and no backfill row for it is waiting or running.
 */
function selectRetryContentEntityIds(params: {
    outcomes: AutoTaggingOutcomeRow[]
    connectedAt: string
}): string[] {
    const outcomesByContentEntityId = new Map<string, AutoTaggingOutcomeRow[]>()
    for (const outcome of params.outcomes) {
        const rows = outcomesByContentEntityId.get(outcome.contentEntityId)
        if (rows) {
            rows.push(outcome)
        } else {
            outcomesByContentEntityId.set(outcome.contentEntityId, [outcome])
        }
    }

    const connectedAtMs = Date.parse(params.connectedAt)
    const contentEntityIds: string[] = []
    for (const [contentEntityId, rows] of outcomesByContentEntityId) {
        if (rows.some(isActiveBackfillRow)) {
            continue
        }
        const latest = rows
            .filter(isTerminalAutoTaggingRow)
            .sort(
                (left, right) =>
                    Date.parse(right.finishedAt) - Date.parse(left.finishedAt),
            )[0]
        if (
            latest?.autoTaggingStatus === 'failed' &&
            isConnectionUnavailableFailure(latest) &&
            Date.parse(latest.finishedAt) < connectedAtMs
        ) {
            contentEntityIds.push(contentEntityId)
        }
    }
    return contentEntityIds
}

/**
 * Re-runs auto-tagging, through the backfill queue, for the user's items
 * whose auto-tagging failed because no connected account could run it.
 * Does nothing while the user has no connected account.
 */
export async function retryConnectionFailedAutoTagging(
    input: {
        userId: string
        /** Only failures that finished at or after this time. */
        failedSince?: string
        dryRun?: boolean
    },
    deps: FunctionHandlerDeps,
): Promise<ConnectionRetryUserResult> {
    const storage = new AutoTaggingStorage(deps.db)
    const result: ConnectionRetryUserResult = {
        userId: input.userId,
        connectedAt: null,
        retryContentEntityIds: [],
        ruleCount: 0,
        eligibleCount: 0,
        queuedCount: 0,
        updatedCount: 0,
        skippedAlreadyTaggedCount: 0,
    }

    const connections = await storage.listConnectedAiRuntimeConnections({
        userId: input.userId,
    })
    const connectedAt = connections
        .map((connection) => connection.connectedAt)
        .sort((left, right) => Date.parse(right) - Date.parse(left))[0]
    if (!connectedAt) {
        return result
    }
    result.connectedAt = connectedAt

    const failedContentEntityIds = [
        ...new Set(
            (
                await storage.listFailedAutoTaggingRows({
                    userId: input.userId,
                    failedSince: input.failedSince,
                })
            )
                .filter(isConnectionUnavailableFailure)
                .map((row) => row.contentEntityId),
        ),
    ]
    if (failedContentEntityIds.length === 0) {
        return result
    }

    result.retryContentEntityIds = selectRetryContentEntityIds({
        outcomes: await storage.listAutoTaggingOutcomeRows({
            userId: input.userId,
            contentEntityIds: failedContentEntityIds,
        }),
        connectedAt,
    })
    return {
        ...result,
        ...(await enqueueAutoTaggingBackfillForContentEntities({
            deps,
            userId: input.userId,
            contentEntityIds: result.retryContentEntityIds,
            dryRun: input.dryRun,
        })),
    }
}

/**
 * Runs `retryConnectionFailedAutoTagging` for every user with a connected
 * account (validated at or after `connectedSince`, when given).
 */
export async function retryConnectionFailedAutoTaggingAfterReconnect(
    input: {
        connectedSince?: string
        userId?: string
        failedSince?: string
        dryRun?: boolean
    },
    deps: FunctionHandlerDeps,
): Promise<{ users: ConnectionRetryUserResult[] }> {
    const storage = new AutoTaggingStorage(deps.db)
    const userIds = [
        ...new Set(
            (
                await storage.listConnectedAiRuntimeConnections({
                    userId: input.userId,
                    connectedSince: input.connectedSince,
                })
            ).map((connection) => connection.userId),
        ),
    ]

    const users: ConnectionRetryUserResult[] = []
    for (const userId of userIds) {
        users.push(
            await retryConnectionFailedAutoTagging(
                {
                    userId,
                    failedSince: input.failedSince,
                    dryRun: input.dryRun,
                },
                deps,
            ),
        )
    }
    return { users }
}
