import type { FunctionHandlerDeps } from '../../../functions/types'
import { normalizeSearchError } from '.'
import { warmQdrantLibrary } from './qdrant-index-warm-up'

const WARM_UP_CONNECTION_TIMEOUT_MS = 2_500

export async function warmUpSearchConnections(
    deps: FunctionHandlerDeps,
): Promise<void> {
    const tasks: Array<{
        target: 'postgrest' | 'qdrant' | 'library-index'
        promise: Promise<void>
    }> = []

    if (typeof deps.storage?.search?.warmConnection === 'function') {
        tasks.push({
            target: 'postgrest',
            promise: deps.storage.search.warmConnection({
                timeoutMs: WARM_UP_CONNECTION_TIMEOUT_MS,
            }),
        })
    }

    if (typeof deps.storage?.searchQdrant?.warmConnection === 'function') {
        tasks.push({
            target: 'qdrant',
            promise: deps.storage.searchQdrant.warmConnection({
                timeoutMs: WARM_UP_CONNECTION_TIMEOUT_MS,
            }),
        })
        if (deps.userId && !deps.isServiceRequest) {
            tasks.push({
                target: 'library-index',
                promise: warmQdrantLibrary(
                    deps.storage.searchQdrant,
                    deps.userId,
                    deps.request.signal,
                ),
            })
        }
    }

    if (tasks.length === 0) {
        return
    }

    const results = await Promise.allSettled(tasks.map((task) => task.promise))
    for (let index = 0; index < results.length; index += 1) {
        const result = results[index]
        if (result.status !== 'rejected') {
            continue
        }
        const target = tasks[index].target
        const normalizedError =
            result.reason instanceof Error
                ? result.reason
                : new Error(normalizeSearchError(result.reason))
        deps.services.logger.warn('[stream-search] Warm-up failed', {
            target,
            error: normalizedError,
        })
        try {
            deps.services?.backendSentry?.captureException(normalizedError, {
                context: `stream-search:warm-up:${target}`,
            })
        } catch (captureError) {
            deps.services.logger.warn(
                '[stream-search] Failed to capture warm-up connection error',
                { error: captureError },
            )
        }
    }
}
