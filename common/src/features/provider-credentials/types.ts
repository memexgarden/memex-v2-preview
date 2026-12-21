export type EncryptedProviderCredential = {
    ciphertext: string
    iv: string
}

export interface EncryptedProviderCredentialStatus {
    configured: boolean
    valid: boolean
    keyHint: string | null
    validatedAt: string | null
    invalidatedAt: string | null
    errorMessage: string | null
}

export interface StoredProviderCredential {
    encrypted: EncryptedProviderCredential
    status: EncryptedProviderCredentialStatus
}
