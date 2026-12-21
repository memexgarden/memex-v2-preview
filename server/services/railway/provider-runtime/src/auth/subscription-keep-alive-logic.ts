import type { AiRuntimeConnection } from '../types'
import type { AiRuntimeStorage } from '../storage/ai-runtime-storage'
import type { SubscriptionCredentialLogic } from './subscription-credential-logic'
import { subscriptionAuthenticationFailure } from './subscription-auth-failure'

const PAGE_SIZE = 100
// Refresh when no credential was committed for this long, so a daily sweep
// that starts a little earlier than yesterday's still keeps every account.
const KEEP_ALIVE_AFTER_MS = 20 * 60 * 60_000

/**
 * Providers with an OAuth refresh that does not run a model turn. Muse only
 * refreshes inside a real turn (it would spend the account's quota); Grok and
 * Kimi have no refresh path in the runtime, only their CLIs refresh in a run.
 */
function isKeepAliveConnection(connection: AiRuntimeConnection): boolean {
    return (
        connection.authMode === 'subscription' &&
        (connection.provider === 'claude' || connection.provider === 'codex')
    )
}

/**
 * Checks connected Claude and Codex subscription accounts at startup and
 * daily. Refreshes credentials when they reach the age or expiry threshold
 * and marks revoked logins for reauthentication.
 */
export class SubscriptionKeepAliveLogic {
    private timer?: NodeJS.Timeout
    private readonly abort = new AbortController()
    private cycle?: Promise<void>

    constructor(
        private readonly storage: Pick<
            AiRuntimeStorage,
            'listConnectedConnections'
        >,
        private readonly credentials: Pick<
            SubscriptionCredentialLogic,
            'refreshConnectionIfNeeded'
        >,
    ) {}

    /** Sweeps once at boot, which catches up a day missed while the runtime slept. */
    start(): void {
        if (this.timer || this.abort.signal.aborted) return
        void this.runCycle()
        this.scheduleDailyRefresh()
    }

    private scheduleDailyRefresh(): void {
        if (this.abort.signal.aborted) return
        const nextRefresh = new Date()
        // After the 03:05 UTC model catalog sweep.
        nextRefresh.setUTCHours(3, 30, 0, 0)
        if (nextRefresh.getTime() <= Date.now())
            nextRefresh.setUTCDate(nextRefresh.getUTCDate() + 1)
        this.timer = setTimeout(() => {
            void this.runCycle()
            this.scheduleDailyRefresh()
        }, nextRefresh.getTime() - Date.now())
        this.timer.unref()
    }

    stop(): void {
        if (this.timer) clearTimeout(this.timer)
        this.abort.abort(new Error('Provider runtime is shutting down'))
    }

    hasActiveWork(): boolean {
        return Boolean(this.cycle)
    }

    private runCycle(): Promise<void> {
        if (this.cycle) return this.cycle
        const cycle = this.refreshConnectedAccounts()
            .catch((error) => {
                if (!this.abort.signal.aborted)
                    console.error(
                        '[provider-runtime] subscription_keep_alive_scan_failed',
                        error,
                    )
            })
            .finally(() => {
                this.cycle = undefined
            })
        this.cycle = cycle
        return cycle
    }

    private async refreshConnectedAccounts(): Promise<void> {
        const counts = { refreshed: 0, fresh: 0, failed: 0 }
        let afterId: string | undefined
        while (!this.abort.signal.aborted) {
            const connections = await this.storage.listConnectedConnections(
                afterId,
                PAGE_SIZE,
            )
            // One connection at a time keeps CPU, Codex processes and provider
            // rate limits flat however many accounts there are.
            for (const connection of connections) {
                if (this.abort.signal.aborted) return
                if (!isKeepAliveConnection(connection)) continue
                counts[await this.refresh(connection)] += 1
            }
            const last = connections.at(-1)
            if (!last || connections.length < PAGE_SIZE) break
            afterId = last.id
        }
        if (this.abort.signal.aborted) return
        console.warn('[provider-runtime] subscription_keep_alive_completed', {
            ...counts,
        })
    }

    private async refresh(
        connection: AiRuntimeConnection,
    ): Promise<'refreshed' | 'fresh' | 'failed'> {
        try {
            // Shares the single-flight map and the Postgres claim with runs,
            // which re-checks the persisted time after another replica's refresh.
            const result = await this.credentials.refreshConnectionIfNeeded({
                userId: connection.userId,
                connectionId: connection.id,
                keepAliveAfterMs: KEEP_ALIVE_AFTER_MS,
                signal: this.abort.signal,
            })
            return result.refreshed ? 'refreshed' : 'fresh'
        } catch (error) {
            if (this.abort.signal.aborted) return 'failed'
            const reason =
                error instanceof Error ? error.message : String(error)
            // A rejected refresh token already marked the connection for
            // reauthentication inside refreshConnectionIfNeeded.
            console.warn('[provider-runtime] subscription_keep_alive_failed', {
                connectionId: connection.id,
                provider: connection.provider,
                authenticationFailure: Boolean(
                    subscriptionAuthenticationFailure(error),
                ),
                reason,
            })
            return 'failed'
        }
    }
}
