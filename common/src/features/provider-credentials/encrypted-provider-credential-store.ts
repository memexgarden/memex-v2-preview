import type { CommonDatabaseClient } from '@app/common/storage/database-client-types'
import { ProviderCredentialLogic } from './logic/provider-credential-logic'
import { ProviderCredentialCryptoService } from './services/provider-credential-crypto-service'
import { ProviderCredentialStorage } from './storage/provider-credential-storage'
import type { EncryptedProviderCredentialStatus } from './types'

export type { EncryptedProviderCredentialStatus } from './types'

export class EncryptedProviderCredentialStore {
    private readonly logic: ProviderCredentialLogic

    constructor(params: {
        db: CommonDatabaseClient
        encryptionKey: string
        encryptionKeyName: string
        provider: string
        createKeyHint: (credential: string) => string | null
    }) {
        this.logic = new ProviderCredentialLogic({
            storage: new ProviderCredentialStorage({
                db: params.db,
                provider: params.provider,
            }),
            crypto: new ProviderCredentialCryptoService({
                encryptionKey: params.encryptionKey,
                encryptionKeyName: params.encryptionKeyName,
            }),
            createKeyHint: params.createKeyHint,
        })
    }

    async saveCredential(params: {
        userId: string
        credential: string
        status: 'valid' | 'invalid'
        errorMessage?: string | null
        keyHint?: string | null
    }): Promise<EncryptedProviderCredentialStatus> {
        return this.logic.saveCredential(params)
    }

    async saveValidCredential(params: {
        userId: string
        credential: string
        keyHint?: string | null
    }): Promise<EncryptedProviderCredentialStatus> {
        return this.logic.saveValidCredential(params)
    }

    async getCredentialForDispatch(userId: string): Promise<{
        status: EncryptedProviderCredentialStatus
        credential: string | null
    }> {
        return this.logic.getCredentialForDispatch(userId)
    }

    async getCredentialStatus(
        userId: string,
    ): Promise<EncryptedProviderCredentialStatus> {
        return this.logic.getCredentialStatus(userId)
    }

    async markCredentialInvalid(params: {
        userId: string
        errorMessage: string
    }): Promise<void> {
        await this.logic.markCredentialInvalid(params)
    }

    async removeCredential(userId: string): Promise<void> {
        await this.logic.removeCredential(userId)
    }
}
