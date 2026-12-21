import { EncryptedProviderCredentialStore } from '@app/common/features/provider-credentials/encrypted-provider-credential-store'
import {
    createEmptyXDeveloperCredentialStatus,
    createEmptyXDeveloperCredentials,
    createXDeveloperCredentialFieldHints,
    type XDeveloperCredentialStatus,
    type XDeveloperCredentials,
} from '@app/common/features/twitter/x-developer-credentials'
import type { BackendDatabaseClient } from '../../../types/database'

const X_PROVIDER = 'x'

export interface XDeveloperCredentialStorageInterface {
    saveCredentials(params: {
        userId: string
        credentials: XDeveloperCredentials
    }): Promise<XDeveloperCredentialStatus>
    getCredentialsForDispatch(userId: string): Promise<{
        status: XDeveloperCredentialStatus
        credentials: XDeveloperCredentials | null
    }>
    getCredentialStatus(userId: string): Promise<XDeveloperCredentialStatus>
    removeCredentials(userId: string): Promise<void>
}

function parseCredentials(value: string): XDeveloperCredentials {
    const parsed = JSON.parse(value) as Partial<XDeveloperCredentials>
    return {
        ...createEmptyXDeveloperCredentials(),
        ...parsed,
    }
}

function parseFieldHints(
    value: string | null,
): XDeveloperCredentialStatus['fieldHints'] {
    if (!value) {
        return createEmptyXDeveloperCredentialStatus().fieldHints
    }

    try {
        return {
            ...createEmptyXDeveloperCredentialStatus().fieldHints,
            ...(JSON.parse(value) as XDeveloperCredentialStatus['fieldHints']),
        }
    } catch {
        return createEmptyXDeveloperCredentialStatus().fieldHints
    }
}

export class XDeveloperCredentialStorage implements XDeveloperCredentialStorageInterface {
    private readonly store: EncryptedProviderCredentialStore

    constructor(db: BackendDatabaseClient, encryptionKey: string) {
        this.store = new EncryptedProviderCredentialStore({
            db: db,
            encryptionKey,
            encryptionKeyName: 'OPENROUTER_KEY_ENCRYPTION_KEY',
            provider: X_PROVIDER,
            createKeyHint: () => null,
        })
    }

    private mapStatus(
        status: Awaited<
            ReturnType<EncryptedProviderCredentialStore['getCredentialStatus']>
        >,
    ): XDeveloperCredentialStatus {
        return {
            configured: status.configured,
            valid: status.valid,
            fieldHints: parseFieldHints(status.keyHint),
            validatedAt: status.validatedAt,
            invalidatedAt: status.invalidatedAt,
            errorMessage: status.errorMessage,
        }
    }

    async saveCredentials(params: {
        userId: string
        credentials: XDeveloperCredentials
    }): Promise<XDeveloperCredentialStatus> {
        const fieldHints = createXDeveloperCredentialFieldHints(
            params.credentials,
        )
        const status = await this.store.saveValidCredential({
            userId: params.userId,
            credential: JSON.stringify(params.credentials),
            keyHint: JSON.stringify(fieldHints),
        })
        return this.mapStatus(status)
    }

    async getCredentialsForDispatch(userId: string): Promise<{
        status: XDeveloperCredentialStatus
        credentials: XDeveloperCredentials | null
    }> {
        const result = await this.store.getCredentialForDispatch(userId)
        return {
            status: this.mapStatus(result.status),
            credentials: result.credential
                ? parseCredentials(result.credential)
                : null,
        }
    }

    async getCredentialStatus(
        userId: string,
    ): Promise<XDeveloperCredentialStatus> {
        return this.mapStatus(await this.store.getCredentialStatus(userId))
    }

    async removeCredentials(userId: string): Promise<void> {
        await this.store.removeCredential(userId)
    }
}
