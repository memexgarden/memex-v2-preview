import { Deferred, Effect } from 'effect'
import {
    MEMEX_PRICES,
    type MemexPrices,
} from '@app/common/features/memex-services/prices'
import type { MemexPricesService } from '../services/memex-prices-service'

// memex.garden changes its prices rarely; an hour old list is current enough
// and keeps a busy server from asking on each page view.
const CACHE_MS = 60 * 60 * 1000
const FETCH_TIMEOUT_MS = 10_000

type Dependencies = {
    /** Null on memex.garden, which answers with its own prices. */
    memexGarden: Pick<MemexPricesService, 'fetchPrices'> | null
    now: () => number
}

/** The prices of memex.garden's services, as memex.garden publishes them. */
export class MemexPricesLogic {
    private cached: { prices: MemexPrices; at: number } | null = null
    private pending: Deferred.Deferred<MemexPrices, Error> | null = null

    constructor(private readonly deps: Dependencies) {}

    read(): Effect.Effect<MemexPrices, Error> {
        return Effect.suspend(() => {
            const { memexGarden } = this.deps
            if (!memexGarden) return Effect.succeed(MEMEX_PRICES)
            if (this.cached && this.deps.now() - this.cached.at < CACHE_MS) {
                return Effect.succeed(this.cached.prices)
            }
            if (this.pending) {
                return Deferred.await(this.pending)
            }
            const deferred = Deferred.makeUnsafe<MemexPrices, Error>()
            this.pending = deferred
            // One request for all callers: a caller's abort must not fail the others.
            const load = memexGarden.fetchPrices().pipe(
                Effect.timeoutOrElse({
                    duration: FETCH_TIMEOUT_MS,
                    orElse: () =>
                        Effect.fail(
                            new Error(
                                'memex.garden timed out answering the prices request',
                            ),
                        ),
                }),
                Effect.tap((prices) =>
                    Effect.sync(() => {
                        this.cached = { prices, at: this.deps.now() }
                    }),
                ),
                Effect.onExit((exit) =>
                    Effect.sync(() => {
                        if (this.pending === deferred) {
                            this.pending = null
                        }
                    }).pipe(Effect.andThen(Deferred.done(deferred, exit))),
                ),
            )
            return Effect.forkDetach(load).pipe(
                Effect.andThen(Deferred.await(deferred)),
            )
        })
    }
}
