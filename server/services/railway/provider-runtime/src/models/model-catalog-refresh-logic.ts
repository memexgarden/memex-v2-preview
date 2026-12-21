import { Logic } from '@app/common/features/core/logic/logic'
import { combineSignals } from '@app/common/features/cancellation/combine-signals'
import type {
    AiRuntimeConnection,
    AiRuntimeModel,
} from '@app/common/features/ai-runtime'
import type { ProviderRuntimeLogicProps } from '../types'
import type { AiIqCatalog } from '@app/common/features/ai-runtime/model-capabilities'
import { enrichModelCapabilities } from './model-capability-policy'
import {
    cachedModelCatalog,
    cachedModels,
    describeOpenRouterChatModels,
    parseModelPrices,
    priceAccountModels,
} from './model-catalog-policy'
import type { ModelPrice } from './provider-model-catalog-storage'

type Account = { userId: string; connectionId: string }
type CatalogSnapshot = {
    checkedAt: string
    models: ModelPrice[]
    capabilities: AiIqCatalog
}

interface ModelCatalogRefreshDeps extends ProviderRuntimeLogicProps<
    'aiRuntime' | 'providerModelCatalog'
> {
    discover: (account: Account) => Promise<AiRuntimeModel[]>
}

export class ModelCatalogPendingError extends Error {
    constructor(lastError?: string) {
        super(
            lastError
                ? `The model catalog could not be refreshed: ${lastError}`
                : 'The model catalog is refreshing. Please retry shortly.',
        )
    }
}

/**
 * Discovers each connection's own models from its provider, with the user's
 * credential, and serves them from the connection's cache, priced and
 * classified from the shared OpenRouter and AI IQ catalogs. Discovery runs when
 * an account is linked, when a connection has no cached list yet, and when the
 * user asks for a refresh; never on a schedule.
 */
export class ModelCatalogRefreshLogic extends Logic<
    ModelCatalogRefreshDeps,
    Record<string, never>
> {
    private readonly abort = new AbortController()
    private queue: Promise<void> = Promise.resolve()
    private readonly pending = new Map<string, Promise<void>>()
    private snapshot?: {
        checkedOn: string
        promise: Promise<CatalogSnapshot>
        retryAfter?: number
    }
    private lastSnapshot?: CatalogSnapshot

    constructor(deps: ModelCatalogRefreshDeps) {
        super({ deps, initialState: {} })
    }

    stop(): void {
        this.abort.abort()
    }

    hasActiveWork(): boolean {
        return this.pending.size > 0
    }

    async list(
        account: Account & {
            connection?: AiRuntimeConnection
            /** OpenRouter models are looked up by ID, never listed in full. */
            modelIds?: string[]
        },
    ): Promise<AiRuntimeModel[]> {
        const connection =
            account.connection ??
            (await this.deps.storage.aiRuntime.getConnection(
                account.userId,
                account.connectionId,
            ))
        if (
            connection.status !== 'connected' ||
            connection.userId !== account.userId ||
            connection.id !== account.connectionId
        )
            throw new Error('Runtime connection is not connected')
        if (connection.provider === 'openrouter') {
            if (!account.modelIds?.length) return []
            return describeOpenRouterChatModels(
                await this.deps.storage.providerModelCatalog.listOpenRouterModelRows(
                    {
                        modelIds: account.modelIds,
                        isAvailable: true,
                        // Codex always sends tools.
                        supportsTools: true,
                    },
                ),
            )
        }
        const models = cachedModels(connection)
        if (models) return this.enrich(models)
        const lastError = cachedModelCatalog(connection).lastError
        if (typeof lastError === 'string' && lastError)
            throw new ModelCatalogPendingError(lastError)
        this.schedule(account).catch((error) => {
            if (!this.abort.signal.aborted)
                console.error('Account model discovery failed', {
                    connectionId: account.connectionId,
                    error,
                })
        })
        throw new ModelCatalogPendingError()
    }

    /**
     * The models cached on a connection that is not connected right now, for
     * example to classify a saved model while its account needs reconnecting.
     */
    async listCached(
        connection: AiRuntimeConnection,
    ): Promise<AiRuntimeModel[]> {
        if (connection.provider === 'openrouter') return []
        const models = cachedModels(connection)
        return models ? this.enrich(models) : []
    }

    async initializeConnection(account: Account): Promise<void> {
        const connection = await this.deps.storage.aiRuntime.getConnection(
            account.userId,
            account.connectionId,
        )
        if (connection.provider === 'openrouter' || cachedModels(connection))
            return
        await this.schedule(account)
    }

    /** Discovers the connection's models now and returns the stored list. */
    async refresh(account: Account): Promise<AiRuntimeModel[]> {
        const connection = await this.deps.storage.aiRuntime.getConnection(
            account.userId,
            account.connectionId,
        )
        if (connection.status !== 'connected')
            throw new Error('Runtime connection is not connected')
        if (connection.provider === 'openrouter')
            throw new Error(
                'OpenRouter models come from the shared OpenRouter catalog',
            )
        await this.schedule(account, true)
        return this.list(account)
    }

    private async enrich(models: AiRuntimeModel[]): Promise<AiRuntimeModel[]> {
        const snapshot = await this.getSnapshot()
        return enrichModelCapabilities(
            priceAccountModels(models, snapshot.models, snapshot.checkedAt),
            snapshot.capabilities,
        )
    }

    /** Prices and AI IQ classifications, read again once a day. */
    private getSnapshot(): Promise<CatalogSnapshot> {
        const checkedAt = new Date().toISOString()
        const checkedOn = checkedAt.slice(0, 10)
        if (
            this.snapshot?.checkedOn !== checkedOn ||
            (this.snapshot.retryAfter != null &&
                this.snapshot.retryAfter <= Date.now())
        ) {
            const entry: NonNullable<ModelCatalogRefreshLogic['snapshot']> = {
                checkedOn,
                promise: Promise.all([
                    this.deps.storage.providerModelCatalog
                        .listPriceRows(
                            combineSignals(
                                this.abort.signal,
                                AbortSignal.timeout(20_000),
                            ),
                        )
                        .then(parseModelPrices),
                    this.deps.storage.providerModelCatalog.readCapabilities(
                        combineSignals(
                            this.abort.signal,
                            AbortSignal.timeout(20_000),
                        ),
                    ),
                ])
                    .then(([models, capabilities]) => {
                        const snapshot = { checkedAt, models, capabilities }
                        this.lastSnapshot = snapshot
                        return snapshot
                    })
                    .catch((error) => {
                        entry.retryAfter = Date.now() + 5 * 60_000
                        if (!this.abort.signal.aborted)
                            console.error(
                                'Shared model catalog read failed',
                                error,
                            )
                        if (this.lastSnapshot) return this.lastSnapshot
                        throw new ModelCatalogPendingError(
                            error instanceof Error
                                ? error.message
                                : String(error),
                        )
                    }),
            }
            this.snapshot = entry
        }
        return this.snapshot.promise
    }

    /**
     * Runs one discovery at a time across all connections. A forced refresh
     * joins a discovery that is already running for the same connection.
     */
    private schedule(account: Account, force = false): Promise<void> {
        const existing = this.pending.get(account.connectionId)
        if (existing) return existing
        const operation = this.queue
            .then(() => this.discoverAndStore(account, force))
            .finally(() => {
                this.pending.delete(account.connectionId)
            })
        this.pending.set(account.connectionId, operation)
        this.queue = operation.catch(() => undefined)
        return operation
    }

    private async discoverAndStore(
        account: Account,
        force: boolean,
    ): Promise<void> {
        this.abort.signal.throwIfAborted()
        const connection = await this.deps.storage.aiRuntime.getConnection(
            account.userId,
            account.connectionId,
        )
        if (connection.status !== 'connected')
            throw new Error('Runtime connection is not connected')
        if (!force && cachedModels(connection)) return
        const previous = cachedModelCatalog(connection)
        const attemptedAt = new Date().toISOString()
        let models: AiRuntimeModel[]
        try {
            models = await this.deps.discover(account)
        } catch (error) {
            // Keep any cached list and record the refresh error. A regular
            // list call returns cached models when available.
            await this.deps.storage.aiRuntime
                .replaceConnectionModelCatalog({
                    ...account,
                    expectedLastAttemptAt: previous.lastAttemptAt,
                    catalog: {
                        ...previous,
                        version: 1,
                        lastAttemptAt: attemptedAt,
                        lastError:
                            error instanceof Error
                                ? error.message
                                : String(error),
                        refreshState: 'failed',
                    },
                })
                .catch((recordError) => {
                    console.error(
                        'Recording a model discovery failure failed',
                        {
                            connectionId: account.connectionId,
                            error: recordError,
                        },
                    )
                })
            throw error
        }
        this.abort.signal.throwIfAborted()
        const applied =
            await this.deps.storage.aiRuntime.replaceConnectionModelCatalog({
                ...account,
                expectedLastAttemptAt: previous.lastAttemptAt,
                catalog: {
                    version: 1,
                    refreshedAt: attemptedAt,
                    lastAttemptAt: attemptedAt,
                    lastError: null,
                    refreshState: 'ready',
                    // Prices live in the shared catalog, not duplicated into account records.
                    models: JSON.parse(JSON.stringify(models)),
                },
            })
        if (!applied)
            throw new Error(
                'The connection changed during model discovery. Refresh its models again.',
            )
    }
}
