export const X_DEVELOPER_CREDENTIAL_FIELDS = [
    'bearerToken',
    'apiKey',
    'apiKeySecret',
    'accessToken',
    'accessTokenSecret',
    'clientId',
    'clientSecret',
] as const

// The values a user enters to run all of their X work on their own app. The
// app-only token is derived from the API key and secret.
export const X_OWN_KEY_REQUIRED_FIELDS = [
    'apiKey',
    'apiKeySecret',
    'accessToken',
    'accessTokenSecret',
] as const satisfies readonly (typeof X_DEVELOPER_CREDENTIAL_FIELDS)[number][]

export type XDeveloperCredentialField =
    (typeof X_DEVELOPER_CREDENTIAL_FIELDS)[number]

export type XDeveloperCredentials = Record<XDeveloperCredentialField, string>

export type XDeveloperCredentialInput = Partial<XDeveloperCredentials>

export interface XDeveloperCredentialStatus {
    configured: boolean
    valid: boolean
    fieldHints: Record<XDeveloperCredentialField, string | null>
    validatedAt: string | null
    invalidatedAt: string | null
    errorMessage: string | null
}

export function createEmptyXDeveloperCredentials(): XDeveloperCredentials {
    return {
        bearerToken: '',
        apiKey: '',
        apiKeySecret: '',
        accessToken: '',
        accessTokenSecret: '',
        clientId: '',
        clientSecret: '',
    }
}

export function createEmptyXDeveloperCredentialStatus(): XDeveloperCredentialStatus {
    return {
        configured: false,
        valid: false,
        fieldHints: {
            bearerToken: null,
            apiKey: null,
            apiKeySecret: null,
            accessToken: null,
            accessTokenSecret: null,
            clientId: null,
            clientSecret: null,
        },
        validatedAt: null,
        invalidatedAt: null,
        errorMessage: null,
    }
}

export function maskXDeveloperCredential(value: string): string | null {
    const normalized = value.trim()
    if (!normalized) return null
    return `••••${normalized.slice(-4)}`
}

export function createXDeveloperCredentialFieldHints(
    credentials: XDeveloperCredentials,
): XDeveloperCredentialStatus['fieldHints'] {
    return Object.fromEntries(
        X_DEVELOPER_CREDENTIAL_FIELDS.map((field) => [
            field,
            maskXDeveloperCredential(credentials[field]),
        ]),
    ) as XDeveloperCredentialStatus['fieldHints']
}
