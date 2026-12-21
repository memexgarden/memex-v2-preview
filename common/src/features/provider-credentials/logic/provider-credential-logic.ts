import type { ProviderCredentialCryptoServiceInterface } from '../services/provider-credential-crypto-service'
import type { ProviderCredentialStorageInterface } from '../storage/provider-credential-storage'
import type { EncryptedProviderCredentialStatus } from '../types'

function emptyCredentialStatus(): EncryptedProviderCredentialStatus {
    return {
        configured: false,
        valid: false,
        keyHint: null,
        validatedAt: null,
        invalidatedAt: null,
        errorMessage: null,
    }
}

export class ProviderCredentialLogic {
    constructor(
        private readonly deps: {
            storage: ProviderCredentialStorageInterface
            crypto: ProviderCredentialCryptoServiceInterface
            createKeyHint: (credential: string) => string | null
        },
    ) {}

    async saveCredential(params: {
        userId: string
        credential: string
        status: 'valid' | 'invalid'
        errorMessage?: string | null
        keyHint?: string | null
    }): Promise<EncryptedProviderCredentialStatus> {
        const encrypted = await this.deps.crypto.encryptCredential(
            params.credential,
        )
        const now = new Date().toISOString()
        const keyHint =
            params.keyHint ?? this.deps.createKeyHint(params.credential)
        const isValid = params.status === 'valid'
        const status: EncryptedProviderCredentialStatus = {
            configured: true,
            valid: isValid,
            keyHint,
            validatedAt: isValid ? now : null,
            invalidatedAt: isValid ? null : now,
            errorMessage: params.errorMessage ?? null,
        }

        await this.deps.storage.saveCredential({
            userId: params.userId,
            encrypted,
            keyHint,
            status: params.status,
            validatedAt: status.validatedAt,
            invalidatedAt: status.invalidatedAt,
            errorMessage: status.errorMessage,
            updatedAt: now,
        })
        return status
    }

    async saveValidCredential(params: {
        userId: string
        credential: string
        keyHint?: string | null
    }): Promise<EncryptedProviderCredentialStatus> {
        return this.saveCredential({ ...params, status: 'valid' })
    }

    async getCredentialForDispatch(userId: string): Promise<{
        status: EncryptedProviderCredentialStatus
        credential: string | null
        credentialIv?: string
    }> {
        const stored = await this.deps.storage.getCredential(userId)
        if (!stored) {
            return { status: emptyCredentialStatus(), credential: null }
        }

        return {
            status: stored.status,
            credentialIv: stored.encrypted.iv,
            credential: stored.status.valid
                ? await this.deps.crypto.decryptCredential(stored.encrypted)
                : null,
        }
    }

    async getCredentialStatus(
        userId: string,
    ): Promise<EncryptedProviderCredentialStatus> {
        const stored = await this.deps.storage.getCredential(userId)
        return stored?.status ?? emptyCredentialStatus()
    }

    async markCredentialInvalid(params: {
        userId: string
        errorMessage: string
    }): Promise<void> {
        const now = new Date().toISOString()
        await this.deps.storage.markCredentialInvalid({
            ...params,
            invalidatedAt: now,
            updatedAt: now,
        })
    }

    async removeCredential(userId: string): Promise<void> {
        await this.deps.storage.removeCredential(userId)
    }
}
