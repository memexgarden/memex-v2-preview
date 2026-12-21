import type { CommonDatabaseClient } from '@app/common/storage/database-client-types'
import type { OpenRouterBillingCredential } from '@app/common/features/ai-runtime/provider-runtime-service'
import { maskOpenRouterApiKey } from '@app/common/features/users/settings-storage'
import { ProviderCredentialLogic } from '@app/common/features/provider-credentials/logic/provider-credential-logic'
import { ProviderCredentialCryptoService } from '@app/common/features/provider-credentials/services/provider-credential-crypto-service'
import { ProviderCredentialStorage } from '@app/common/features/provider-credentials/storage/provider-credential-storage'
import type { OpenRouterCredentialStatus } from './ai-billing'

export class OpenRouterCredentialStore {
    private readonly crypto: ProviderCredentialCryptoService
    private readonly logic: ProviderCredentialLogic
    private readonly db: CommonDatabaseClient

    constructor(params: { db: CommonDatabaseClient; encryptionKey: string }) {
        this.db = params.db
        this.crypto = new ProviderCredentialCryptoService({
            encryptionKey: params.encryptionKey,
            encryptionKeyName: 'OPENROUTER_KEY_ENCRYPTION_KEY',
        })
        this.logic = new ProviderCredentialLogic({
            storage: new ProviderCredentialStorage({
                db: params.db,
                provider: 'openrouter',
            }),
            crypto: this.crypto,
            createKeyHint: maskOpenRouterApiKey,
        })
    }

    /** The runtime commits both encrypted representations in one transaction. */
    async prepareCredential(
        apiKey: string,
    ): Promise<OpenRouterBillingCredential> {
        const keyHint = maskOpenRouterApiKey(apiKey)
        if (!keyHint) throw new Error('An OpenRouter API key is required')
        return { ...(await this.crypto.encryptCredential(apiKey)), keyHint }
    }

    async getCredentialForDispatch(userId: string): Promise<{
        status: OpenRouterCredentialStatus
        apiKey: string | null
        credentialIv?: string
    }> {
        const result = await this.logic.getCredentialForDispatch(userId)
        return {
            status: result.status,
            apiKey: result.credential,
            credentialIv: result.credentialIv,
        }
    }

    async getCredentialStatus(
        userId: string,
    ): Promise<OpenRouterCredentialStatus> {
        return this.logic.getCredentialStatus(userId)
    }

    async markCredentialInvalid(params: {
        userId: string
        credentialIv: string
    }): Promise<void> {
        const { error } = await this.db.rpc(
            'invalidate_openrouter_credential',
            {
                p_user_id: params.userId,
                p_expected_iv: params.credentialIv,
            },
        )
        if (error) throw error
    }

    async removeCredential(userId: string): Promise<void> {
        const { error } = await this.db.rpc('remove_openrouter_credential', {
            p_user_id: userId,
        })
        if (error) throw error
    }
}
