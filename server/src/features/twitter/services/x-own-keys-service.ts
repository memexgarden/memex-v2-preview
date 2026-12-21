import crypto from 'node:crypto'
import { buildOAuth1AuthorizationHeader } from '../../../utils/oauth1-authorization-header'
import {
    XOwnKeysUnavailableError,
    type XOwnKeys,
    type XOwnKeysServiceInterface,
} from '../types'

const X_API_BASE_URL = 'https://api.x.com'

export class XOwnKeysService implements XOwnKeysServiceInterface {
    async requestAppBearerToken(params: {
        apiKey: string
        apiKeySecret: string
        fetch: typeof globalThis.fetch
    }): Promise<string> {
        const basic = btoa(
            `${encodeURIComponent(params.apiKey)}:${encodeURIComponent(params.apiKeySecret)}`,
        )
        const response = await params.fetch(`${X_API_BASE_URL}/oauth2/token`, {
            method: 'POST',
            headers: {
                Authorization: `Basic ${basic}`,
                'Content-Type':
                    'application/x-www-form-urlencoded;charset=UTF-8',
            },
            body: 'grant_type=client_credentials',
        })
        const payload = (await response.json().catch(() => null)) as {
            access_token?: unknown
        } | null
        if (!response.ok || typeof payload?.access_token !== 'string') {
            throw new XOwnKeysUnavailableError(
                `X rejected your API key and secret (${response.status})`,
            )
        }
        return payload.access_token
    }

    async getAuthenticatedAccount({
        oauth1,
        fetch,
    }: {
        oauth1: NonNullable<XOwnKeys['oauth1']>
        fetch: typeof globalThis.fetch
    }): Promise<{ xUserId: string; username: string }> {
        const url = new URL('/2/users/me', X_API_BASE_URL)
        const response = await fetch(url, {
            headers: {
                Authorization: buildOAuth1AuthorizationHeader(
                    'GET',
                    `${url.origin}${url.pathname}`,
                    {
                        oauth_consumer_key: oauth1.apiKey,
                        oauth_nonce: crypto.randomBytes(16).toString('hex'),
                        oauth_signature_method: 'HMAC-SHA1',
                        oauth_timestamp: `${Math.floor(Date.now() / 1000)}`,
                        oauth_token: oauth1.accessToken,
                        oauth_version: '1.0',
                    },
                    oauth1.apiKeySecret,
                    oauth1.accessTokenSecret,
                    {},
                ),
            },
        })
        const payload = (await response.json().catch(() => null)) as {
            data?: { id?: unknown; username?: unknown }
        } | null
        if (
            !response.ok ||
            typeof payload?.data?.id !== 'string' ||
            typeof payload.data.username !== 'string'
        ) {
            throw new XOwnKeysUnavailableError(
                `X rejected your access token and secret (${response.status})`,
            )
        }

        return { xUserId: payload.data.id, username: payload.data.username }
    }
}
