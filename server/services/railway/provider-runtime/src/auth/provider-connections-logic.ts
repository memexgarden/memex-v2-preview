import type { AiRuntimeModel } from '@app/common/features/ai-runtime'
import type { OpenRouterBillingCredential } from '@app/common/features/ai-runtime/provider-runtime-service'
import { subscriptionAuthenticationFailure } from './subscription-auth-failure'
import type { SubscriptionCredentialLease } from './subscription-credential-logic'
import { Logic } from '@app/common/features/core/logic/logic'
import type {
    AiRuntimeCapabilitySnapshot,
    AiRuntimeConnection,
    AiRuntimeProvider,
} from '../types'
import type { AiRuntimeStorage } from '../storage/ai-runtime-storage'

interface ProviderConnectionsDeps {
    storage: Pick<
        AiRuntimeStorage,
        | 'listConnections'
        | 'getConnection'
        | 'getConnectionCredential'
        | 'revokeConnection'
        | 'saveOpenRouterCredential'
        | 'createConnection'
    >
    validateApiKey: (
        provider: AiRuntimeProvider,
        apiKey: string,
    ) => Promise<string>
    capabilities: (provider: AiRuntimeProvider) => AiRuntimeCapabilitySnapshot
    initializeModels: (connection: AiRuntimeConnection) => void
    cancelConnection: (userId: string, connectionId: string) => void
    acquireCredentials(params: {
        userId: string
        connectionId: string
    }): Promise<SubscriptionCredentialLease>
    listModels(params: {
        connection: AiRuntimeConnection
        credential: string
        nativeHome?: string
        signal?: AbortSignal
    }): Promise<AiRuntimeModel[]>
}

export class ProviderConnectionsLogic extends Logic<
    ProviderConnectionsDeps,
    Record<string, never>
> {
    constructor(deps: ProviderConnectionsDeps) {
        super({ deps, initialState: {} })
    }

    list(userId: string) {
        return this.deps.storage.listConnections(userId)
    }

    get(userId: string, connectionId: string) {
        return this.deps.storage.getConnection(userId, connectionId)
    }

    async revoke(userId: string, connectionId: string): Promise<void> {
        await this.deps.storage.revokeConnection(userId, connectionId)
        this.deps.cancelConnection(userId, connectionId)
    }

    async connectApiKey(params: {
        userId: string
        provider: AiRuntimeProvider
        apiKey: string
        label?: string
        billingCredential?: OpenRouterBillingCredential
    }): Promise<{ connection: AiRuntimeConnection; created: boolean }> {
        const { userId, provider, apiKey, label } = params
        const credential = await this.deps.validateApiKey(provider, apiKey)
        const capabilities = this.deps.capabilities(provider)
        if (provider === 'openrouter') {
            const billing = params.billingCredential
            if (
                typeof billing?.ciphertext !== 'string' ||
                !billing.ciphertext ||
                typeof billing.iv !== 'string' ||
                !billing.iv ||
                typeof billing.keyHint !== 'string' ||
                !billing.keyHint
            ) {
                throw new Error(
                    'An encrypted OpenRouter billing credential is required',
                )
            }
            const connection = await this.deps.storage.saveOpenRouterCredential(
                {
                    userId,
                    credential,
                    capabilities,
                    billing,
                },
            )
            const created = connection.createdAt === connection.updatedAt
            if (created) this.deps.initializeModels(connection)
            return { connection, created }
        }
        const connection = await this.deps.storage.createConnection({
            userId,
            provider,
            authMode: 'api_key',
            displayName: label?.trim() || `${provider} API key`,
            credential,
            capabilities,
        })
        this.deps.initializeModels(connection)
        return { connection, created: true }
    }

    async discoverModels(params: {
        userId: string
        connectionId: string
    }): Promise<AiRuntimeModel[]> {
        const stored = await this.deps.storage.getConnectionCredential(
            params.userId,
            params.connectionId,
        )
        const refreshableSubscription =
            stored.connection.authMode === 'subscription' &&
            (stored.connection.provider === 'codex' ||
                stored.connection.provider === 'claude' ||
                stored.connection.provider === 'muse')
        if (!refreshableSubscription) return this.deps.listModels(stored)
        const lease = await this.deps.acquireCredentials(params)
        try {
            try {
                return await this.deps.listModels({
                    connection: lease.connection,
                    credential: lease.credential,
                    nativeHome: lease.path,
                    signal: lease.signal,
                })
            } catch (error) {
                // Keep newly rotated credentials even when a later provider call fails.
                await lease.flush()
                if (subscriptionAuthenticationFailure(error))
                    await lease.requireReauthentication()
                throw error
            }
        } finally {
            await lease.close()
        }
    }
}
