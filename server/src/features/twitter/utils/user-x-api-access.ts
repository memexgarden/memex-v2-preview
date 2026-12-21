import crypto from 'node:crypto'
import {
    X_OWN_KEY_REQUIRED_FIELDS,
    type XDeveloperCredentials,
} from '@app/common/features/twitter/x-developer-credentials'
import {
    XOwnKeysUnavailableError,
    type UserXApiAccess,
    type XOwnKeys,
    type XOwnKeysServiceInterface,
} from '../types'
import type { XDeveloperCredentialStorageInterface } from '../storage/x-developer-credentials'

// The single place that decides whose X API keys a per-user request uses.
// Every X API call made for a user must go through resolveUserXApiAccess; see
// server/src/features/twitter/AGENTS.md.

export { XOwnKeysUnavailableError } from '../types'

const appBearerTokens = new Map<string, Promise<string>>()

function appBearerCacheKey(apiKey: string, apiKeySecret: string): string {
    return crypto
        .createHash('sha256')
        .update(`${apiKey}:${apiKeySecret}`)
        .digest('hex')
}

export function getXAppBearerToken(params: {
    apiKey: string
    apiKeySecret: string
    fetch?: typeof globalThis.fetch
    service: XOwnKeysServiceInterface
}): Promise<string> {
    const cacheKey = appBearerCacheKey(params.apiKey, params.apiKeySecret)
    const cached = appBearerTokens.get(cacheKey)
    if (cached) {
        return cached
    }

    const request = params.service.requestAppBearerToken({
        apiKey: params.apiKey,
        apiKeySecret: params.apiKeySecret,
        fetch: params.fetch ?? globalThis.fetch.bind(globalThis),
    })
    appBearerTokens.set(cacheKey, request)
    request.catch(() => appBearerTokens.delete(cacheKey))
    return request
}

function readOAuth1(credentials: XDeveloperCredentials): XOwnKeys['oauth1'] {
    return X_OWN_KEY_REQUIRED_FIELDS.every((field) => credentials[field])
        ? {
              apiKey: credentials.apiKey,
              apiKeySecret: credentials.apiKeySecret,
              accessToken: credentials.accessToken,
              accessTokenSecret: credentials.accessTokenSecret,
          }
        : null
}

export async function toXOwnKeys(
    credentials: XDeveloperCredentials,
    service: XOwnKeysServiceInterface,
    fetch?: typeof globalThis.fetch,
): Promise<XOwnKeys> {
    const oauth1 = readOAuth1(credentials)
    if (credentials.bearerToken) {
        return { bearerToken: credentials.bearerToken, oauth1 }
    }
    if (credentials.apiKey && credentials.apiKeySecret) {
        return {
            bearerToken: await getXAppBearerToken({
                apiKey: credentials.apiKey,
                apiKeySecret: credentials.apiKeySecret,
                fetch,
                service,
            }),
            oauth1,
        }
    }
    throw new XOwnKeysUnavailableError(
        'Your saved X API keys are incomplete. Add your API key, API key secret, access token and access token secret in Settings.',
    )
}

// Saved own keys always win. When they are saved but unusable, this throws
// instead of using Memex's keys, so a user's X work never silently moves back
// onto Memex's X account.
export async function resolveUserXApiAccess(params: {
    twitterCredentials: Pick<
        XDeveloperCredentialStorageInterface,
        'getCredentialsForDispatch'
    >
    xOwnKeys: XOwnKeysServiceInterface
    userId: string | null | undefined
    fetch?: typeof globalThis.fetch
}): Promise<UserXApiAccess> {
    if (!params.userId) {
        return { source: 'memex' }
    }

    const stored = await params.twitterCredentials.getCredentialsForDispatch(
        params.userId,
    )
    if (!stored.status.configured) {
        return { source: 'memex' }
    }
    if (!stored.status.valid || !stored.credentials) {
        throw new XOwnKeysUnavailableError(
            `Your X API keys stopped working${
                stored.status.errorMessage
                    ? `: ${stored.status.errorMessage}`
                    : ''
            }. Update them in Settings.`,
        )
    }

    return {
        source: 'own_keys',
        keys: await toXOwnKeys(
            stored.credentials,
            params.xOwnKeys,
            params.fetch,
        ),
    }
}

// Verifies the four OAuth 1.0a values with X's /2/users/me endpoint. If the user
// supplies an app bearer token, this check leaves that token unverified.
export async function verifyXOwnKeys(
    credentials: XDeveloperCredentials,
    service: XOwnKeysServiceInterface,
    fetch: typeof globalThis.fetch = globalThis.fetch.bind(globalThis),
): Promise<{ xUserId: string; username: string }> {
    const keys = await toXOwnKeys(credentials, service, fetch)
    if (!keys.oauth1) {
        throw new XOwnKeysUnavailableError(
            'Add your API key, API key secret, access token and access token secret',
        )
    }

    return service.getAuthenticatedAccount({ oauth1: keys.oauth1, fetch })
}
