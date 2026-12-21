import type { EncryptedProviderCredentialStore } from '@app/common/features/provider-credentials/encrypted-provider-credential-store'
import type { ElevenLabsCredentialStatus } from '@app/common/features/transcription/elevenlabs-credentials'

export class ElevenLabsCredentialStorage {
    constructor(private readonly store: EncryptedProviderCredentialStore) {}

    async saveApiKey(params: {
        userId: string
        apiKey: string
    }): Promise<ElevenLabsCredentialStatus> {
        return this.store.saveValidCredential({
            userId: params.userId,
            credential: params.apiKey,
        })
    }

    async getApiKeyForDispatch(userId: string): Promise<{
        status: ElevenLabsCredentialStatus
        apiKey: string | null
    }> {
        const result = await this.store.getCredentialForDispatch(userId)
        return {
            status: result.status,
            apiKey: result.credential,
        }
    }

    async getCredentialStatus(
        userId: string,
    ): Promise<ElevenLabsCredentialStatus> {
        return this.store.getCredentialStatus(userId)
    }

    async removeApiKey(userId: string): Promise<void> {
        await this.store.removeCredential(userId)
    }
}
