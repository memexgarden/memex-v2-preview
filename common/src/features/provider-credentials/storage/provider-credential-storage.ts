import type { CommonDatabaseClient } from '@app/common/storage/database-client-types'
import type {
    EncryptedProviderCredential,
    StoredProviderCredential,
} from '../types'

export interface ProviderCredentialStorageInterface {
    getCredential(userId: string): Promise<StoredProviderCredential | null>
    saveCredential(params: {
        userId: string
        encrypted: EncryptedProviderCredential
        keyHint: string | null
        status: 'valid' | 'invalid'
        validatedAt: string | null
        invalidatedAt: string | null
        errorMessage: string | null
        updatedAt: string
    }): Promise<void>
    markCredentialInvalid(params: {
        userId: string
        errorMessage: string
        invalidatedAt: string
        updatedAt: string
    }): Promise<void>
    removeCredential(userId: string): Promise<void>
}

export class ProviderCredentialStorage implements ProviderCredentialStorageInterface {
    constructor(
        private readonly params: {
            db: CommonDatabaseClient
            provider: string
        },
    ) {}

    async getCredential(
        userId: string,
    ): Promise<StoredProviderCredential | null> {
        const { data, error } = await this.params.db
            .from('model_provider_credentials')
            .select('*')
            .eq('user_id', userId)
            .eq('provider', this.params.provider)
            .maybeSingle()
        if (error) throw error
        if (!data) return null

        return {
            encrypted: {
                ciphertext: data.api_key_ciphertext,
                iv: data.api_key_iv,
            },
            status: {
                configured: true,
                valid: data.status === 'valid',
                keyHint: data.key_hint,
                validatedAt: data.validated_at,
                invalidatedAt: data.invalidated_at,
                errorMessage: data.last_error_message,
            },
        }
    }

    async saveCredential(params: {
        userId: string
        encrypted: EncryptedProviderCredential
        keyHint: string | null
        status: 'valid' | 'invalid'
        validatedAt: string | null
        invalidatedAt: string | null
        errorMessage: string | null
        updatedAt: string
    }): Promise<void> {
        const { error } = await this.params.db
            .from('model_provider_credentials')
            .upsert(
                {
                    user_id: params.userId,
                    provider: this.params.provider,
                    api_key_ciphertext: params.encrypted.ciphertext,
                    api_key_iv: params.encrypted.iv,
                    key_hint: params.keyHint,
                    status: params.status,
                    validated_at: params.validatedAt,
                    invalidated_at: params.invalidatedAt,
                    last_error_message: params.errorMessage,
                    updated_at: params.updatedAt,
                },
                { onConflict: 'user_id,provider' },
            )
        if (error) throw error
    }

    async markCredentialInvalid(params: {
        userId: string
        errorMessage: string
        invalidatedAt: string
        updatedAt: string
    }): Promise<void> {
        const { error } = await this.params.db
            .from('model_provider_credentials')
            .update({
                status: 'invalid',
                invalidated_at: params.invalidatedAt,
                last_error_message: params.errorMessage,
                updated_at: params.updatedAt,
            })
            .eq('user_id', params.userId)
            .eq('provider', this.params.provider)
        if (error) throw error
    }

    async removeCredential(userId: string): Promise<void> {
        const { error } = await this.params.db
            .from('model_provider_credentials')
            .delete()
            .eq('user_id', userId)
            .eq('provider', this.params.provider)
        if (error) throw error
    }
}
