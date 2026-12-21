import crypto from 'node:crypto'
import type { PrefetchedXProfile } from '@app/common/features/page-interactions/cloud-functions/types'
import { buildOAuth1AuthorizationHeader } from '../../../utils/oauth1-authorization-header'

const API_BASE_URL = 'https://api.x.com'

const POST_QUERY = {
    'tweet.fields':
        'author_id,created_at,entities,attachments,referenced_tweets,note_tweet,article',
    expansions:
        'author_id,attachments.media_keys,referenced_tweets.id,referenced_tweets.id.author_id',
    'user.fields': 'name,username,profile_image_url,verified,verified_type',
    'media.fields':
        'type,url,preview_image_url,variants,duration_ms,width,height,alt_text',
}

const USER_FIELDS = 'name,username,description,profile_image_url'

export type XAuth =
    | { kind: 'oauth2'; accessToken: string }
    | {
          kind: 'oauth1'
          apiKey: string
          apiKeySecret: string
          accessToken: string
          accessTokenSecret: string
      }

export type XRawRecord = Record<string, unknown>

export interface XPostPage {
    posts: XRawRecord[]
    includes: {
        users?: XRawRecord[]
        media?: XRawRecord[]
        tweets?: XRawRecord[]
    }
    nextToken?: string
}

export interface XProfilePage {
    profiles: PrefetchedXProfile[]
    nextToken?: string
}

export interface XBookmarkFolder {
    id: string
    name: string
}

export interface XAccount {
    id: string
    username: string
    followersCount: number
    followingCount: number
    likeCount: number
    postCount: number
}

export interface XSyncApiServiceInterface {
    getAccount(auth: XAuth): Promise<XAccount>
    refreshAccessToken(refreshToken: string): Promise<{
        accessToken: string
        refreshToken?: string
    }>
    listBookmarks(params: XPageParams): Promise<XPostPage>
    listLikedPosts(params: XPageParams): Promise<XPostPage>
    listOwnPosts(params: XPageParams & { sinceId?: string }): Promise<XPostPage>
    listFollowing(params: XPageParams): Promise<XProfilePage>
    listFollowers(params: XPageParams): Promise<XProfilePage>
    listBookmarkFolders(params: {
        auth: XAuth
        xUserId: string
    }): Promise<XBookmarkFolder[]>
    listBookmarkFolderPostIds(params: {
        auth: XAuth
        xUserId: string
        folderId: string
    }): Promise<string[]>
    createLikeSubscription(params: {
        auth: XAuth
        xUserId: string
        webhookId: string
    }): Promise<string>
    // appAuth is the app-only token of the app that owns the subscription;
    // omitted means Memex's app.
    deleteSubscription(params: {
        subscriptionId: string
        appAuth?: XAuth
    }): Promise<void>
    listWebhooks(appAuth: XAuth): Promise<{ id: string; url: string }[]>
    createWebhook(params: { appAuth: XAuth; url: string }): Promise<string>
    deleteWebhook(params: { appAuth: XAuth; webhookId: string }): Promise<void>
    // consumerSecret is the API key secret of the app that owns the webhook;
    // omitted means Memex's app.
    getWebhookCrcResponseToken(
        crcToken: string,
        consumerSecret?: string,
    ): string
    verifyWebhookSignature(params: {
        rawBody: string
        signature: string | null
        consumerSecret?: string
    }): boolean
}

export interface XPageParams {
    auth: XAuth
    xUserId: string
    maxResults: number
    paginationToken?: string
}

export class XSyncApiError extends Error {
    constructor(
        message: string,
        readonly status: number,
    ) {
        super(message)
        this.name = 'XSyncApiError'
    }
}

function asRecord(value: unknown): XRawRecord | null {
    return value != null && typeof value === 'object' && !Array.isArray(value)
        ? (value as XRawRecord)
        : null
}

function asRecordArray(value: unknown): XRawRecord[] {
    return Array.isArray(value)
        ? value.filter((entry): entry is XRawRecord => asRecord(entry) != null)
        : []
}

function asOptionalString(value: unknown): string | undefined {
    return typeof value === 'string' && value ? value : undefined
}

function asCount(value: unknown): number {
    return typeof value === 'number' ? value : 0
}

function toProfile(user: XRawRecord): PrefetchedXProfile | null {
    const id = asOptionalString(user.id)
    const name = asOptionalString(user.name)
    const username = asOptionalString(user.username)
    if (!id || !name || !username) {
        return null
    }

    return {
        id,
        name,
        username,
        description: asOptionalString(user.description),
        profileImageUrl: asOptionalString(user.profile_image_url),
    }
}

function signatureMatches(expected: string, provided: string): boolean {
    const encoder = new TextEncoder()
    const expectedBytes = encoder.encode(expected)
    const providedBytes = encoder.encode(provided)
    return (
        expectedBytes.length === providedBytes.length &&
        crypto.timingSafeEqual(expectedBytes, providedBytes)
    )
}

export class XSyncApiService implements XSyncApiServiceInterface {
    constructor(
        private readonly config: {
            fetch: typeof globalThis.fetch
            oauthClientId: string
            oauthClientSecret: string
            consumerSecret: string
            bearerToken: string
        },
    ) {}

    private authorizationHeader(
        auth: XAuth,
        method: string,
        url: URL,
        query: Record<string, string>,
    ): string {
        if (auth.kind === 'oauth2') {
            return `Bearer ${auth.accessToken}`
        }

        return buildOAuth1AuthorizationHeader(
            method,
            `${url.origin}${url.pathname}`,
            {
                oauth_consumer_key: auth.apiKey,
                oauth_nonce: crypto.randomBytes(16).toString('hex'),
                oauth_signature_method: 'HMAC-SHA1',
                oauth_timestamp: `${Math.floor(Date.now() / 1000)}`,
                oauth_token: auth.accessToken,
                oauth_version: '1.0',
            },
            auth.apiKeySecret,
            auth.accessTokenSecret,
            query,
        )
    }

    private async request(params: {
        method: 'GET' | 'POST' | 'DELETE'
        path: string
        auth: XAuth | 'app'
        query?: Record<string, string>
        body?: unknown
    }): Promise<XRawRecord> {
        const query = params.query ?? {}
        const url = new URL(params.path, API_BASE_URL)
        for (const [key, value] of Object.entries(query)) {
            url.searchParams.set(key, value)
        }

        const response = await this.config.fetch(url, {
            method: params.method,
            headers: {
                Authorization:
                    params.auth === 'app'
                        ? `Bearer ${this.config.bearerToken}`
                        : this.authorizationHeader(
                              params.auth,
                              params.method,
                              url,
                              query,
                          ),
                ...(params.body ? { 'Content-Type': 'application/json' } : {}),
            },
            ...(params.body ? { body: JSON.stringify(params.body) } : {}),
        })
        const payload = asRecord(await response.json().catch(() => null)) ?? {}
        if (!response.ok) {
            const detail =
                asOptionalString(payload.detail) ??
                asOptionalString(payload.title) ??
                JSON.stringify(payload.errors ?? null)
            throw new XSyncApiError(
                `X API ${params.method} ${url.pathname} failed (${response.status}): ${detail}`,
                response.status,
            )
        }

        return payload
    }

    private async listPosts(
        path: string,
        params: XPageParams,
        extraQuery: Record<string, string> = {},
    ): Promise<XPostPage> {
        const payload = await this.request({
            method: 'GET',
            path,
            auth: params.auth,
            query: {
                ...POST_QUERY,
                ...extraQuery,
                max_results: String(params.maxResults),
                ...(params.paginationToken
                    ? { pagination_token: params.paginationToken }
                    : {}),
            },
        })
        const includes = asRecord(payload.includes) ?? {}
        return {
            posts: asRecordArray(payload.data),
            includes: {
                users: asRecordArray(includes.users),
                media: asRecordArray(includes.media),
                tweets: asRecordArray(includes.tweets),
            },
            nextToken: asOptionalString(asRecord(payload.meta)?.next_token),
        }
    }

    private async listProfiles(
        path: string,
        params: XPageParams,
    ): Promise<XProfilePage> {
        const payload = await this.request({
            method: 'GET',
            path,
            auth: params.auth,
            query: {
                'user.fields': USER_FIELDS,
                max_results: String(params.maxResults),
                ...(params.paginationToken
                    ? { pagination_token: params.paginationToken }
                    : {}),
            },
        })
        return {
            profiles: asRecordArray(payload.data).flatMap((user) => {
                const profile = toProfile(user)
                return profile ? [profile] : []
            }),
            nextToken: asOptionalString(asRecord(payload.meta)?.next_token),
        }
    }

    async getAccount(auth: XAuth): Promise<XAccount> {
        const payload = await this.request({
            method: 'GET',
            path: '/2/users/me',
            auth,
            query: { 'user.fields': 'public_metrics' },
        })
        const user = asRecord(payload.data)
        const metrics = asRecord(user?.public_metrics)
        const id = asOptionalString(user?.id)
        const username = asOptionalString(user?.username)
        if (!id || !username) {
            throw new Error('X did not return the connected account')
        }

        return {
            id,
            username,
            followersCount: asCount(metrics?.followers_count),
            followingCount: asCount(metrics?.following_count),
            likeCount: asCount(metrics?.like_count),
            postCount: asCount(metrics?.tweet_count),
        }
    }

    async refreshAccessToken(refreshToken: string): Promise<{
        accessToken: string
        refreshToken?: string
    }> {
        const { oauthClientId, oauthClientSecret } = this.config
        if (!oauthClientId || !oauthClientSecret) {
            throw new Error(
                'X_OAUTH_CLIENT_ID and X_OAUTH_CLIENT_SECRET are required for X sync',
            )
        }

        const response = await this.config.fetch(
            `${API_BASE_URL}/2/oauth2/token`,
            {
                method: 'POST',
                headers: {
                    Authorization: `Basic ${btoa(`${oauthClientId}:${oauthClientSecret}`)}`,
                    'Content-Type': 'application/x-www-form-urlencoded',
                },
                body: new URLSearchParams({
                    grant_type: 'refresh_token',
                    refresh_token: refreshToken,
                }),
            },
        )
        const payload = asRecord(await response.json().catch(() => null))
        const accessToken = asOptionalString(payload?.access_token)
        if (!response.ok || !accessToken) {
            throw new XSyncApiError(
                `X token refresh failed (${response.status}): ${
                    asOptionalString(payload?.error_description) ??
                    asOptionalString(payload?.error) ??
                    'no details'
                }`,
                response.status,
            )
        }

        return {
            accessToken,
            refreshToken: asOptionalString(payload?.refresh_token),
        }
    }

    listBookmarks(params: XPageParams): Promise<XPostPage> {
        return this.listPosts(`/2/users/${params.xUserId}/bookmarks`, params)
    }

    listLikedPosts(params: XPageParams): Promise<XPostPage> {
        return this.listPosts(`/2/users/${params.xUserId}/liked_tweets`, params)
    }

    listOwnPosts(
        params: XPageParams & { sinceId?: string },
    ): Promise<XPostPage> {
        return this.listPosts(`/2/users/${params.xUserId}/tweets`, params, {
            exclude: 'replies',
            ...(params.sinceId ? { since_id: params.sinceId } : {}),
        })
    }

    listFollowing(params: XPageParams): Promise<XProfilePage> {
        return this.listProfiles(`/2/users/${params.xUserId}/following`, params)
    }

    listFollowers(params: XPageParams): Promise<XProfilePage> {
        return this.listProfiles(`/2/users/${params.xUserId}/followers`, params)
    }

    async listBookmarkFolders(params: {
        auth: XAuth
        xUserId: string
    }): Promise<XBookmarkFolder[]> {
        const folders: XBookmarkFolder[] = []
        let paginationToken: string | undefined
        do {
            const payload = await this.request({
                method: 'GET',
                path: `/2/users/${params.xUserId}/bookmarks/folders`,
                auth: params.auth,
                query: {
                    max_results: '100',
                    ...(paginationToken
                        ? { pagination_token: paginationToken }
                        : {}),
                },
            })
            for (const folder of asRecordArray(payload.data)) {
                const id = asOptionalString(folder.id)
                const name = asOptionalString(folder.name)
                if (id && name) {
                    folders.push({ id, name })
                }
            }
            paginationToken = asOptionalString(
                asRecord(payload.meta)?.next_token,
            )
        } while (paginationToken)

        return folders
    }

    async listBookmarkFolderPostIds(params: {
        auth: XAuth
        xUserId: string
        folderId: string
    }): Promise<string[]> {
        const postIds: string[] = []
        let paginationToken: string | undefined
        do {
            const payload = await this.request({
                method: 'GET',
                path: `/2/users/${params.xUserId}/bookmarks/folders/${params.folderId}`,
                auth: params.auth,
                query: {
                    max_results: '100',
                    ...(paginationToken
                        ? { pagination_token: paginationToken }
                        : {}),
                },
            })
            for (const post of asRecordArray(payload.data)) {
                const id = asOptionalString(post.id)
                if (id) {
                    postIds.push(id)
                }
            }
            paginationToken = asOptionalString(
                asRecord(payload.meta)?.next_token,
            )
        } while (paginationToken)

        return postIds
    }

    async createLikeSubscription(params: {
        auth: XAuth
        xUserId: string
        webhookId: string
    }): Promise<string> {
        const payload = await this.request({
            method: 'POST',
            path: '/2/activity/subscriptions',
            auth: params.auth,
            body: {
                event_type: 'like.create',
                filter: { user_id: params.xUserId, direction: 'outbound' },
                webhook_id: params.webhookId,
            },
        })
        const subscriptionId = asOptionalString(
            asRecord(asRecord(payload.data)?.subscription)?.subscription_id,
        )
        if (!subscriptionId) {
            throw new Error('X did not return a like subscription id')
        }

        return subscriptionId
    }

    async deleteSubscription(params: {
        subscriptionId: string
        appAuth?: XAuth
    }): Promise<void> {
        await this.request({
            method: 'DELETE',
            path: `/2/activity/subscriptions/${params.subscriptionId}`,
            auth: params.appAuth ?? 'app',
        })
    }

    async listWebhooks(appAuth: XAuth): Promise<{ id: string; url: string }[]> {
        const payload = await this.request({
            method: 'GET',
            path: '/2/webhooks',
            auth: appAuth,
        })
        return asRecordArray(payload.data).flatMap((webhook) => {
            const id = asOptionalString(webhook.id)
            const url = asOptionalString(webhook.url)
            return id && url ? [{ id, url }] : []
        })
    }

    // X calls the URL with a CRC check before it answers, so the endpoint must
    // already be able to find the owning connection.
    async createWebhook(params: {
        appAuth: XAuth
        url: string
    }): Promise<string> {
        const payload = await this.request({
            method: 'POST',
            path: '/2/webhooks',
            auth: params.appAuth,
            body: { url: params.url },
        })
        const webhookId = asOptionalString(asRecord(payload.data)?.id)
        if (!webhookId) {
            throw new Error('X did not return a webhook id')
        }
        return webhookId
    }

    async deleteWebhook(params: {
        appAuth: XAuth
        webhookId: string
    }): Promise<void> {
        await this.request({
            method: 'DELETE',
            path: `/2/webhooks/${params.webhookId}`,
            auth: params.appAuth,
        })
    }

    private signWebhookValue(value: string, consumerSecret?: string): string {
        return crypto
            .createHmac('sha256', consumerSecret ?? this.config.consumerSecret)
            .update(value)
            .digest('base64')
    }

    getWebhookCrcResponseToken(
        crcToken: string,
        consumerSecret?: string,
    ): string {
        return `sha256=${this.signWebhookValue(crcToken, consumerSecret)}`
    }

    verifyWebhookSignature(params: {
        rawBody: string
        signature: string | null
        consumerSecret?: string
    }): boolean {
        const provided = params.signature?.replace(/^sha256=/i, '').trim()
        return (
            !!provided &&
            signatureMatches(
                this.signWebhookValue(params.rawBody, params.consumerSecret),
                provided,
            )
        )
    }
}
