import { z } from 'zod'

export const X_CREDENTIAL_SETUP_SAVE_SCHEMA = z
    .object({
        setupToken: z.string().min(1).max(8192),
        encryptedCredentials: z
            .object({
                publicKey: z.string().min(1).max(1024),
                iv: z.string().length(16),
                ciphertext: z.string().min(1).max(49152),
            })
            .strict(),
    })
    .strict()

const requiredCredential = z.string().trim().min(1).max(4096)
const optionalCredential = z.string().trim().max(4096).optional()

export const X_CREDENTIAL_SETUP_CREDENTIALS_SCHEMA = z
    .object({
        apiKey: requiredCredential,
        apiKeySecret: requiredCredential,
        accessToken: requiredCredential,
        accessTokenSecret: requiredCredential,
        bearerToken: optionalCredential,
        clientId: optionalCredential,
        clientSecret: optionalCredential,
    })
    .strict()

export type XCredentialSetupSaveInput = z.infer<
    typeof X_CREDENTIAL_SETUP_SAVE_SCHEMA
>

export interface XCredentialSetupEnvelope {
    setupToken: string
    publicKey: string
    expiresAt: string
}
