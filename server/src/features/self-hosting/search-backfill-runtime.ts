import { setTimeout as delay } from 'node:timers/promises'
import { Effect } from 'effect'
import { combineSignals } from '@app/common/features/cancellation/combine-signals'
import type {
    InstanceFeatureSettings,
    InstanceSearchBackfill,
} from '@app/common/features/self-hosting/feature-settings'
import type { InstanceSetupStorage } from './storage/instance-setup-storage'

const QUEUE_BATCH_SIZE = 2_000
const WORKERS_START_TIMEOUT_MS = 30_000
const WORKERS_RETRY_MS = 1_000

const canReadPdfs = (
    settings: Pick<InstanceFeatureSettings, 'openRouter' | 'memexServices'>,
): boolean => settings.openRouter.configured || settings.memexServices.connected

/** Wakes the workers and lets them embed the queued chunks in the background. */
function runContentIndexingResume(params: {
    backgroundWorkersUrl?: string
    backgroundWorkerServiceToken: string
}): Effect.Effect<void, unknown> {
    return Effect.gen(function* () {
        if (!params.backgroundWorkersUrl) {
            return yield* Effect.fail(
                new Error(
                    'Missing required environment variable: BACKGROUND_WORKERS_URL',
                ),
            )
        }
        const timeoutSignal = AbortSignal.timeout(WORKERS_START_TIMEOUT_MS)
        const url = `${params.backgroundWorkersUrl.replace(/\/+$/, '')}/run/content-indexing-resume`
        for (;;) {
            const response = yield* Effect.tryPromise({
                try: (signal) =>
                    fetch(url, {
                        method: 'POST',
                        headers: {
                            Authorization: `Bearer ${params.backgroundWorkerServiceToken}`,
                        },
                        signal: combineSignals(timeoutSignal, signal),
                    }),
                catch: (error) => error,
            })
            yield* Effect.tryPromise({
                try: () => response.body?.cancel() ?? Promise.resolve(),
                catch: (error) => error,
            })
            if (response.ok) return
            // The workers answer 503 while they start or go to sleep.
            if (response.status !== 503) {
                return yield* Effect.fail(
                    new Error(
                        `The workers could not start the search backfill (HTTP ${response.status})`,
                    ),
                )
            }
            yield* Effect.tryPromise({
                try: (signal) =>
                    delay(WORKERS_RETRY_MS, undefined, {
                        signal: combineSignals(timeoutSignal, signal),
                    }),
                catch: (error) => error,
            })
        }
    })
}

// Indexes the content that was saved without embeddings. With Memex credits the
// workers start at once. A new OpenRouter key works only after a restart, and
// the workers take the queued work when they start: the content indexing resume
// pass embeds the chunks, and the PDF ingestion runner reads the PDF pages.
export function createSearchBackfillRuntime(params: {
    backgroundWorkersUrl?: string
    backgroundWorkerServiceToken: string
    /** The key as saved, which the running services may not have yet. */
    readSettings: () => Effect.Effect<
        Pick<InstanceFeatureSettings, 'openRouter' | 'memexServices'>,
        unknown
    >
    storage: Pick<
        InstanceSetupStorage,
        | 'countUnembeddedContent'
        | 'queueUnembeddedChunks'
        | 'queueUnreadPdfPages'
    >
}) {
    const { storage } = params

    const read = (): Effect.Effect<InstanceSearchBackfill, unknown> =>
        Effect.gen(function* () {
            const [all, withoutPdfs, settings] = yield* Effect.all(
                [
                    storage.countUnembeddedContent(true),
                    storage.countUnembeddedContent(false),
                    params.readSettings(),
                ],
                { concurrency: 'unbounded' },
            )
            return canReadPdfs(settings)
                ? { unindexedItems: all, pdfsWithoutKey: 0 }
                : {
                      unindexedItems: withoutPdfs,
                      pdfsWithoutKey: all - withoutPdfs,
                  }
        })

    return {
        read,

        queue(): Effect.Effect<InstanceSearchBackfill, unknown> {
            return Effect.gen(function* () {
                let queued: number
                do {
                    queued =
                        yield* storage.queueUnembeddedChunks(QUEUE_BATCH_SIZE)
                } while (queued === QUEUE_BATCH_SIZE)
                const settings = yield* params.readSettings()
                if (canReadPdfs(settings)) {
                    yield* storage.queueUnreadPdfPages()
                }
                if (!settings.openRouter.restartRequired) {
                    yield* runContentIndexingResume({
                        backgroundWorkersUrl: params.backgroundWorkersUrl,
                        backgroundWorkerServiceToken:
                            params.backgroundWorkerServiceToken,
                    })
                }
                return yield* read()
            })
        },
    }
}
