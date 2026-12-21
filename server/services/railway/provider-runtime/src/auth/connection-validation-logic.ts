import type { AiRuntimeConnection, AiRuntimeProvider } from '../types'
import { AiRuntimeStorage } from '../storage/ai-runtime-storage'
import type { SubscriptionCredentialOwner } from './subscription-credential-logic'
import type { SubscriptionConnectionValidator } from './subscription-validation-service'
import { subscriptionAuthenticationFailure } from './subscription-auth-failure'

export class ConnectionValidationLogic {
    constructor(
        private readonly storage: AiRuntimeStorage,
        private readonly credentials: SubscriptionCredentialOwner,
        private readonly subscriptions: SubscriptionConnectionValidator,
        private readonly validateApiKey: (
            provider: AiRuntimeProvider,
            credential: string,
        ) => Promise<string>,
    ) {}

    async validate(
        userId: string,
        connectionId: string,
    ): Promise<AiRuntimeConnection> {
        const stored = await this.storage.getConnectionCredential(
            userId,
            connectionId,
        )
        const { provider, authMode } = stored.connection
        if (
            authMode === 'subscription' &&
            (provider === 'codex' ||
                provider === 'claude' ||
                provider === 'muse')
        ) {
            const lease = await this.credentials.acquire({
                userId,
                connectionId,
                forValidation: true,
            })
            try {
                try {
                    await this.subscriptions.validate({
                        provider,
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
                await lease.confirmValidation()
            } finally {
                await lease.close()
            }
            return this.storage.getConnection(userId, connectionId)
        }

        try {
            if (authMode === 'api_key')
                await this.validateApiKey(provider, stored.credential)
            else
                await this.subscriptions.validate({
                    provider,
                    credential: stored.credential,
                })
        } catch (error) {
            if (
                subscriptionAuthenticationFailure(error) ||
                /rejected the supplied API key/.test(
                    error instanceof Error ? error.message : '',
                )
            ) {
                await this.storage.setConnectionValidation({
                    userId,
                    connectionId,
                    credentialIv: stored.credentialIv,
                    valid: false,
                    error:
                        error instanceof Error ? error.message : String(error),
                })
            }
            throw error
        }
        return this.storage.setConnectionValidation({
            userId,
            connectionId,
            credentialIv: stored.credentialIv,
            valid: true,
        })
    }
}
