import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import { X_OWN_KEY_SAVE_USAGE_MICROS } from '@app/common/features/entitlements/constants'
import { SAVE_INSUFFICIENT_CREDITS_ERROR_CODE } from '@app/common/features/entitlements/save-insufficient-credits-error'
import type {
    PrefetchedXPost,
    PrefetchedXProfile,
    SaveContentBatchOutput,
    SaveContentItemInput,
} from '@app/common/features/page-interactions/cloud-functions/types'
import {
    isSpecialTagType,
    X_BOOKMARK_FOLDER_TAG_TYPE,
    type SpecialTagType,
} from '@app/common/features/page-interactions/constants'
import { Logic } from '@app/common/features/core/logic/logic'
import { generateUUID } from '@app/common/utils/generate-uuid'
import type { TagEntity } from '@app/common/features/page-interactions/types'
import {
    X_SYNC_BOOKMARK_IMPORT_LIMIT,
    X_SYNC_IMPORT_FEEDS,
    type ManageXSyncInput,
    type ManageXSyncOutput,
    type RunXSyncImportStepOutput,
    type SweepXSyncInput,
    type SweepXSyncOutput,
    type XSyncImportEstimate,
    type XSyncImportFeed,
    type XSyncImportFeedState,
    type XSyncInteraction,
    type XSyncStatus,
} from '@app/common/features/x-sync/types'
import { normalizeTwitterHandle } from '@app/common/utils/twitter/normalize-twitter-handle'
import type {
    XAuth,
    XPostPage,
    XProfilePage,
    XRawRecord,
    XSyncApiServiceInterface,
} from '../services'
import type { XSyncConnection, XSyncStorage } from '../storage'
import type { UserXApiAccess } from '~/features/twitter/types'
import type { FunctionHandlerDeps } from '../../../functions/types'
import {
    buildOwnPostItems,
    buildPostItem,
    buildProfileItem,
    collectNewItems,
    describeError,
    snowflakeForNow,
    toOwnKeyAuth,
} from './x-sync-items'

const BASELINE_SIZE = 5
const LIKES_MIN_PAGE_SIZE = 5
const MEMEX_KEY_RUN_ITEM_LIMIT = 50
const OWN_KEY_RUN_ITEM_LIMIT = 500
const POST_PAGE_SIZE = 100
const MAX_POST_PAGES = 3
const IMPORT_PAGE_SIZE = 100
const IMPORT_MAX_PAGES_PER_CLAIM = 10
const INACTIVITY_PERIOD_MS = 30 * 24 * 60 * 60 * 1000
const FOLDER_RESYNC_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000
const DEFAULT_SWEEP_BATCH_SIZE = 10
const MAX_SWEEP_BATCH_SIZE = 50
const X_OWNED_READ_USD = 0.001
const HOSTED_OWN_KEY_CREDITS_PER_ITEM = 0.5

type XSyncFeed = SpecialTagType

export class XSyncInsufficientCreditsError extends Error {
    constructor() {
        super('Your credits ran out, so X sync is paused until you add more')
        this.name = 'XSyncInsufficientCreditsError'
    }
}

export interface XSyncLogicDeps {
    services: {
        xSync: XSyncApiServiceInterface
        logger: LoggerServiceInterface
    }
    storage: Pick<
        FunctionHandlerDeps['storage'],
        'user' | 'pageInteractions'
    > & {
        xSync: XSyncStorage
    }
    // Memex's webhook, used while a connection runs on Memex's keys.
    webhookId: string
    // Public URL of x-sync-webhook; own-key webhooks add a per-connection key.
    webhookBaseUrl: string
    isSelfHosted: boolean
    // Decides Memex keys versus the user's own keys; see
    // server/src/features/twitter/AGENTS.md.
    resolveXApiAccess(userId: string): Promise<UserXApiAccess>
    getUsageBalanceMicros(userId: string): Promise<number>
}

export type SaveXSyncBatch = (params: {
    userId: string
    items: SaveContentItemInput[]
}) => Promise<SaveContentBatchOutput>

function generateWebhookKey(): string {
    const bytes = new Uint8Array(24)
    crypto.getRandomValues(bytes)
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(
        '',
    )
}

export class XSyncLogic extends Logic<XSyncLogicDeps, Record<string, never>> {
    constructor(deps: XSyncLogicDeps) {
        super({ deps, initialState: {} })
    }

    private async getEnabledFeeds(userId: string): Promise<XSyncFeed[]> {
        const settings =
            await this.deps.storage.user.getUserSettingsForSettingsRoute(userId)
        return (settings?.xIntegration?.config?.enabledSaveTypes ?? []).filter(
            isSpecialTagType,
        )
    }

    private async enableFeed(userId: string, feed: XSyncFeed): Promise<void> {
        const settings =
            await this.deps.storage.user.getUserSettingsForSettingsRoute(userId)
        if (!settings) {
            return
        }
        await this.deps.storage.user.updateUserSettings(userId, {
            xIntegration: {
                ...settings.xIntegration,
                config: {
                    ...settings.xIntegration.config,
                    enabledSaveTypes: [
                        ...new Set([
                            ...settings.xIntegration.config.enabledSaveTypes,
                            feed,
                        ]),
                    ],
                },
            },
        })
    }

    private getSpecialTag(userId: string, feed: XSyncFeed): Promise<TagEntity> {
        return this.deps.storage.pageInteractions.getOrCreateSpecialTagByType(
            userId,
            feed,
        )
    }

    async manage({
        input,
        userId,
        saveBatch,
    }: {
        input: ManageXSyncInput
        userId: string | null
        saveBatch: SaveXSyncBatch
    }): Promise<ManageXSyncOutput> {
        if (!userId) {
            throw new Error('Authentication is required')
        }
        switch (input.action) {
            case 'status':
                return { status: await this.getStatus(userId) }
            case 'connect':
                await this.connectWithMemexKeys({
                    userId,
                    providerToken: input.providerToken,
                    providerRefreshToken: input.providerRefreshToken,
                })
                return { status: await this.getStatus(userId) }
            case 'connect-own-keys':
                await this.connectWithOwnKeys(userId)
                return { status: await this.getStatus(userId) }
            case 'disconnect':
                await this.disconnect(userId)
                return { status: await this.getStatus(userId) }
            case 'activity':
                await this.deps.storage.xSync.touchActivity({
                    userId,
                    memexUse: true,
                })
                return { status: await this.getStatus(userId) }
            case 'interaction':
                return {
                    status: await this.getStatus(userId),
                    savedItemCount: await this.handleInteraction({
                        userId,
                        interaction: input.interaction,
                        saveBatch,
                    }),
                }
            case 'settings-changed':
                await this.reconcileLikeSubscription(userId)
                return { status: await this.getStatus(userId) }
            case 'get-import-estimate':
                return {
                    status: await this.getStatus(userId),
                    estimate: await this.getImportEstimate(userId),
                }
            case 'start-import':
                await this.startImport(userId, input.feeds)
                return { status: await this.getStatus(userId) }
        }
    }

    private async getStatus(userId: string): Promise<XSyncStatus> {
        const connection = await this.deps.storage.xSync.getConnection(userId)
        return {
            connected: connection != null,
            authMode: connection?.authMode ?? null,
            xUsername: connection?.xUsername ?? null,
            status: connection?.status ?? null,
            pausedAt: connection?.pausedAt ?? null,
            lastSuccessAt: connection?.lastSuccessAt ?? null,
            lastErrorMessage: connection?.lastErrorMessage ?? null,
            importState: connection?.importState ?? {},
            canImport: connection?.authMode === 'own_keys',
        }
    }

    private async assertAccountAvailable(params: {
        userId: string
        xUserId: string
    }): Promise<void> {
        const existing = await this.deps.storage.xSync.getConnectionByXUserId(
            params.xUserId,
        )
        if (existing && existing.userId !== params.userId) {
            throw new Error(
                'This X account is already connected to another Memex account',
            )
        }
    }

    private async readBaselineIds(
        auth: XAuth,
        xUserId: string,
    ): Promise<XSyncConnection['baselineIds']> {
        const page = { auth, xUserId, maxResults: BASELINE_SIZE }
        const toIds = (posts: XRawRecord[]) =>
            posts.flatMap((post) =>
                typeof post.id === 'string' ? [post.id] : [],
            )
        return {
            bookmark: toIds(
                (await this.deps.services.xSync.listBookmarks(page)).posts,
            ),
            like: toIds(
                (await this.deps.services.xSync.listLikedPosts(page)).posts,
            ),
        }
    }

    private async connectWithMemexKeys(params: {
        userId: string
        providerToken: string
        providerRefreshToken: string
    }): Promise<void> {
        const access = await this.deps.resolveXApiAccess(params.userId)
        if (access.source === 'own_keys') {
            // Saved own keys always win. The sign-in token is only kept so the
            // connection can move back to Memex's keys if they are removed.
            await this.connectWithOwnKeys(
                params.userId,
                params.providerRefreshToken,
            )
            return
        }

        const auth: XAuth = {
            kind: 'oauth2',
            accessToken: params.providerToken,
        }
        const account = await this.deps.services.xSync.getAccount(auth)
        await this.assertAccountAvailable({
            userId: params.userId,
            xUserId: account.id,
        })
        await this.replaceConnection({
            userId: params.userId,
            auth,
            xUserId: account.id,
            xUsername: account.username,
            authMode: 'memex',
            refreshToken: params.providerRefreshToken,
        })
        await this.reconcileLikeSubscription(params.userId)
    }

    private async connectWithOwnKeys(
        userId: string,
        refreshToken: string | null = null,
    ): Promise<void> {
        const ownAuth = toOwnKeyAuth(await this.deps.resolveXApiAccess(userId))
        const account = await this.deps.services.xSync.getAccount(ownAuth.user)
        await this.assertAccountAvailable({ userId, xUserId: account.id })
        await this.replaceConnection({
            userId,
            auth: ownAuth.user,
            xUserId: account.id,
            xUsername: account.username,
            authMode: 'own_keys',
            refreshToken,
        })
        await this.reconcileLikeSubscription(userId)
    }

    private async replaceConnection(params: {
        userId: string
        auth: XAuth
        xUserId: string
        xUsername: string
        authMode: XSyncConnection['authMode']
        refreshToken: string | null
    }): Promise<void> {
        const existing = await this.deps.storage.xSync.getConnection(
            params.userId,
        )
        if (existing) {
            await this.releaseLikeListener(existing)
        }

        await this.deps.storage.xSync.saveConnection({
            userId: params.userId,
            xUserId: params.xUserId,
            xUsername: params.xUsername,
            authMode: params.authMode,
            refreshToken: params.refreshToken,
            baselineIds: await this.readBaselineIds(
                params.auth,
                params.xUserId,
            ),
            postsSinceId: snowflakeForNow(),
        })
    }

    private async disconnect(userId: string): Promise<void> {
        const connection = await this.deps.storage.xSync.getConnection(userId)
        if (connection) {
            await this.releaseLikeListener(connection)
        }
        await this.deps.storage.xSync.deleteConnection(userId)
    }

    // Called around every change to the user's own X keys. Before the change
    // it removes the listener from the user's app while the old keys still
    // exist; afterwards it moves the connection onto whichever keys now apply.
    async beforeOwnKeysChange(userId: string): Promise<void> {
        const connection = await this.deps.storage.xSync.getConnection(userId)
        if (connection?.authMode !== 'own_keys') {
            return
        }
        try {
            await this.releaseLikeListener(connection)
        } catch (error) {
            // Record the cleanup failure and let the key change continue.
            // Removing the keys can clear the stored listener IDs or delete
            // the connection even if resources remain on the old X app.
            await this.deps.storage.xSync.failSync({
                userId,
                errorMessage: `Could not remove the likes listener from your X app: ${describeError(error)}`,
            })
        }
    }

    async afterOwnKeysChange(userId: string): Promise<void> {
        try {
            await this.applyKeySource(userId)
        } catch (error) {
            await this.deps.storage.xSync.failSync({
                userId,
                errorMessage: describeError(error),
            })
        }
    }

    // Keeps connection.authMode equal to the keys resolveXApiAccess picks.
    private async applyKeySource(userId: string): Promise<void> {
        const connection = await this.deps.storage.xSync.getConnection(userId)
        if (!connection) {
            return
        }

        const access = await this.deps.resolveXApiAccess(userId)
        if (access.source === 'own_keys') {
            if (connection.authMode !== 'own_keys') {
                const ownAuth = toOwnKeyAuth(access)
                const account = await this.deps.services.xSync.getAccount(
                    ownAuth.user,
                )
                if (account.id !== connection.xUserId) {
                    throw new Error(
                        `Your X API keys belong to @${account.username}, but X sync is connected to @${
                            connection.xUsername ?? connection.xUserId
                        }. Disconnect X sync and connect again.`,
                    )
                }
                await this.releaseLikeListener(connection)
                await this.deps.storage.xSync.setAuthMode({
                    userId,
                    authMode: 'own_keys',
                })
            }
        } else if (connection.authMode !== 'memex') {
            // The keys are gone, so the listener on the user's app can no
            // longer be removed from here; beforeOwnKeysChange removes it.
            if (!connection.refreshToken) {
                // Connected with own keys only, so there is no Memex sign-in
                // to continue with.
                await this.deps.storage.xSync.deleteConnection(userId)
                return
            }
            await this.deps.storage.xSync.setLikeSubscriptionId({
                userId,
                subscriptionId: null,
            })
            await this.deps.storage.xSync.setOwnWebhook({
                userId,
                webhookId: null,
                webhookKey: null,
            })
            await this.deps.storage.xSync.setAuthMode({
                userId,
                authMode: 'memex',
            })
        }
        await this.reconcileLikeSubscription(userId)
    }

    private async authorize(connection: XSyncConnection): Promise<XAuth> {
        const access = await this.deps.resolveXApiAccess(connection.userId)
        const expectedMode = access.source === 'own_keys' ? 'own_keys' : 'memex'
        if (connection.authMode !== expectedMode) {
            await this.applyKeySource(connection.userId)
            connection.authMode = expectedMode
        }
        if (access.source === 'own_keys') {
            return toOwnKeyAuth(access).user
        }
        if (!connection.refreshToken) {
            throw new Error('X connection has no refresh token')
        }

        const refreshed = await this.deps.services.xSync.refreshAccessToken(
            connection.refreshToken,
        )
        // X refresh tokens are single use, so the new one is stored first.
        if (refreshed.refreshToken) {
            await this.deps.storage.xSync.saveRefreshToken({
                userId: connection.userId,
                refreshToken: refreshed.refreshToken,
            })
        }
        return { kind: 'oauth2', accessToken: refreshed.accessToken }
    }

    // The like listener lives on the app whose keys the connection uses:
    // Memex's webhook for Memex keys, a webhook on the user's own app for own
    // keys, so X bills each event to that app.
    private async reconcileLikeSubscription(userId: string): Promise<void> {
        const connection = await this.deps.storage.xSync.getConnection(userId)
        if (!connection) {
            return
        }

        const wantsLikes =
            !connection.pausedAt &&
            (await this.getEnabledFeeds(userId)).includes('like')
        if (wantsLikes && !connection.likeSubscriptionId) {
            const subscriptionId =
                connection.authMode === 'own_keys'
                    ? await this.subscribeOnOwnApp(connection)
                    : await this.deps.services.xSync.createLikeSubscription({
                          auth: await this.authorize(connection),
                          xUserId: connection.xUserId,
                          webhookId: this.deps.webhookId,
                      })
            await this.deps.storage.xSync.setLikeSubscriptionId({
                userId,
                subscriptionId,
            })
        } else if (!wantsLikes && connection.likeSubscriptionId) {
            await this.deleteLikeSubscription(connection)
        }
    }

    private async subscribeOnOwnApp(
        connection: XSyncConnection,
    ): Promise<string> {
        const ownAuth = toOwnKeyAuth(
            await this.deps.resolveXApiAccess(connection.userId),
        )
        const webhookKey = connection.ownWebhookKey ?? generateWebhookKey()
        let webhookId = connection.ownWebhookId
        if (!webhookId) {
            // Stored first: X checks the URL before registration returns.
            await this.deps.storage.xSync.setOwnWebhook({
                userId: connection.userId,
                webhookId: null,
                webhookKey,
            })
            const url = `${this.deps.webhookBaseUrl}/${webhookKey}`
            webhookId =
                (await this.deps.services.xSync.listWebhooks(ownAuth.app)).find(
                    (webhook) => webhook.url === url,
                )?.id ??
                (await this.deps.services.xSync.createWebhook({
                    appAuth: ownAuth.app,
                    url,
                }))
            await this.deps.storage.xSync.setOwnWebhook({
                userId: connection.userId,
                webhookId,
                webhookKey,
            })
        }

        return this.deps.services.xSync.createLikeSubscription({
            auth: ownAuth.user,
            xUserId: connection.xUserId,
            webhookId,
        })
    }

    private async ownAppAuth(connection: XSyncConnection): Promise<XAuth> {
        return toOwnKeyAuth(
            await this.deps.resolveXApiAccess(connection.userId),
        ).app
    }

    private async deleteLikeSubscription(
        connection: XSyncConnection,
    ): Promise<void> {
        if (!connection.likeSubscriptionId) {
            return
        }
        await this.deps.services.xSync.deleteSubscription({
            subscriptionId: connection.likeSubscriptionId,
            ...(connection.authMode === 'own_keys'
                ? { appAuth: await this.ownAppAuth(connection) }
                : {}),
        })
        await this.deps.storage.xSync.setLikeSubscriptionId({
            userId: connection.userId,
            subscriptionId: null,
        })
    }

    // Removes the subscription and, for own keys, the webhook on the user's
    // app. Must run while the keys that created them are still saved.
    private async releaseLikeListener(
        connection: XSyncConnection,
    ): Promise<void> {
        await this.deleteLikeSubscription(connection)
        if (connection.authMode === 'own_keys' && connection.ownWebhookId) {
            await this.deps.services.xSync.deleteWebhook({
                appAuth: await this.ownAppAuth(connection),
                webhookId: connection.ownWebhookId,
            })
        }
        if (connection.ownWebhookId || connection.ownWebhookKey) {
            await this.deps.storage.xSync.setOwnWebhook({
                userId: connection.userId,
                webhookId: null,
                webhookKey: null,
            })
        }
    }

    private async handleInteraction({
        userId,
        interaction,
        saveBatch,
    }: {
        userId: string
        interaction: XSyncInteraction
        saveBatch: SaveXSyncBatch
    }): Promise<number> {
        await this.deps.storage.xSync.touchActivity({ userId, memexUse: false })
        const connection = await this.deps.storage.xSync.getConnection(userId)
        if (!connection || connection.pausedAt) {
            return 0
        }

        // Likes arrive through the like webhook on either key source.
        if (interaction === 'like') {
            return 0
        }

        const feeds: XSyncFeed[] =
            interaction === 'bookmark' ? ['bookmark'] : ['retweet']
        const claimed = await this.deps.storage.xSync.claimConnection(userId)
        return claimed
            ? this.runClaimedSync({ connection: claimed, feeds, saveBatch })
            : 0
    }

    private async allFeedsForConnection(
        connection: XSyncConnection,
    ): Promise<XSyncFeed[]> {
        const enabled = await this.getEnabledFeeds(connection.userId)
        return enabled.filter((feed) => {
            if (feed === 'like') {
                // Likes arrive by webhook; a read only runs to catch up after
                // a pause.
                return false
            }
            if (feed === 'following' || feed === 'follower') {
                return (
                    connection.authMode === 'own_keys' &&
                    connection.importState[feed]?.status === 'completed'
                )
            }
            return true
        })
    }

    private async runClaimedSync({
        connection,
        feeds,
        saveBatch,
    }: {
        connection: XSyncConnection
        feeds: XSyncFeed[]
        saveBatch: SaveXSyncBatch
    }): Promise<number> {
        const savedCount = await this.syncConnection({
            connection,
            feeds,
            saveBatch,
        })
        const repeat = await this.deps.storage.xSync.takeResyncRequest(
            connection.userId,
        )
        if (!repeat) {
            return savedCount
        }
        const reclaimed = await this.deps.storage.xSync.claimConnection(
            connection.userId,
        )
        if (!reclaimed) {
            return savedCount
        }
        return (
            savedCount +
            (await this.syncConnection({
                connection: reclaimed,
                feeds,
                saveBatch,
            }))
        )
    }

    private async syncConnection({
        connection,
        feeds,
        saveBatch,
    }: {
        connection: XSyncConnection
        feeds: XSyncFeed[]
        saveBatch: SaveXSyncBatch
    }): Promise<number> {
        try {
            const auth = await this.authorize(connection)
            const enabled = await this.getEnabledFeeds(connection.userId)
            const wanted = feeds.filter((feed) => enabled.includes(feed))
            let savedCount = 0
            let postsSinceId: string | undefined
            let newBookmarks = false

            if (wanted.includes('bookmark')) {
                const saved = await this.syncPostFeed({
                    connection,
                    feed: 'bookmark',
                    saveBatch,
                    minPageSize: 1,
                    list: (page) =>
                        this.deps.services.xSync.listBookmarks({
                            auth,
                            xUserId: connection.xUserId,
                            ...page,
                        }),
                })
                savedCount += saved
                newBookmarks = saved > 0
            }
            if (wanted.includes('like')) {
                savedCount += await this.syncPostFeed({
                    connection,
                    feed: 'like',
                    saveBatch,
                    minPageSize: LIKES_MIN_PAGE_SIZE,
                    list: (page) =>
                        this.deps.services.xSync.listLikedPosts({
                            auth,
                            xUserId: connection.xUserId,
                            ...page,
                        }),
                })
            }
            if (wanted.includes('post') || wanted.includes('retweet')) {
                const result = await this.syncOwnPosts({
                    connection,
                    auth,
                    wanted,
                    saveBatch,
                })
                savedCount += result.savedCount
                postsSinceId = result.newestId
            }
            for (const feed of ['following', 'follower'] as const) {
                if (wanted.includes(feed)) {
                    savedCount += await this.syncProfileFeed({
                        connection,
                        auth,
                        feed,
                        saveBatch,
                    })
                }
            }

            const folderSyncedAt = await this.syncFoldersIfDue({
                connection,
                auth,
                newBookmarks,
                bookmarksEnabled: wanted.includes('bookmark'),
            })
            await this.deps.storage.xSync.completeSync({
                userId: connection.userId,
                postsSinceId,
                folderSyncedAt,
            })
            return savedCount
        } catch (error) {
            await this.deps.storage.xSync.failSync({
                userId: connection.userId,
                errorMessage: describeError(error),
            })
            throw error
        }
    }

    private getRunItemLimit(connection: XSyncConnection): number {
        return connection.authMode === 'memex'
            ? MEMEX_KEY_RUN_ITEM_LIMIT
            : OWN_KEY_RUN_ITEM_LIMIT
    }

    private async saveItems({
        userId,
        items,
        saveBatch,
    }: {
        userId: string
        items: SaveContentItemInput[]
        saveBatch: SaveXSyncBatch
    }): Promise<number> {
        if (items.length === 0) {
            return 0
        }

        const output = await saveBatch({ userId, items })
        const failed = output.results.filter((result) => !result.ok)
        if (
            failed.some(
                (result) =>
                    !result.ok &&
                    result.errorCode === SAVE_INSUFFICIENT_CREDITS_ERROR_CODE,
            )
        ) {
            throw new XSyncInsufficientCreditsError()
        }
        const firstFailure = failed[0]
        if (firstFailure && !firstFailure.ok) {
            throw new Error(`Failed to save X items: ${firstFailure.error}`)
        }

        return items.length
    }

    private async syncPostFeed(params: {
        connection: XSyncConnection
        feed: 'bookmark' | 'like'
        saveBatch: SaveXSyncBatch
        minPageSize: number
        list(page: {
            maxResults: number
            paginationToken?: string
        }): Promise<XPostPage>
    }): Promise<number> {
        const { connection, feed } = params
        const tag = await this.getSpecialTag(connection.userId, feed)
        const baseline = connection.baselineIds[feed] ?? []
        const includesByPostId = new Map<string, PrefetchedXPost['includes']>()
        const posts = await collectNewItems<XRawRecord>({
            logger: this.deps.services.logger,
            findKnownIds: async (ids) => [
                ...baseline.filter((id) => ids.includes(id)),
                ...(await this.deps.storage.xSync.findTaggedExternalIds({
                    tagId: tag.id,
                    since: connection.connectedAt,
                    externalIds: ids,
                })),
            ],
            limit: this.getRunItemLimit(connection),
            minPageSize: params.minPageSize,
            getId: (post) => (typeof post.id === 'string' ? post.id : null),
            list: async (page) => {
                const result = await params.list(page)
                for (const post of result.posts) {
                    if (typeof post.id === 'string') {
                        includesByPostId.set(post.id, result.includes)
                    }
                }
                return { items: result.posts, nextToken: result.nextToken }
            },
        })

        const items = posts.toReversed().flatMap((post) => {
            const item = buildPostItem({
                post,
                includes: includesByPostId.get(post.id as string),
                tagIds: [tag.id],
            })
            return item ? [item] : []
        })
        return this.saveItems({
            userId: connection.userId,
            items,
            saveBatch: params.saveBatch,
        })
    }

    private async syncOwnPosts({
        connection,
        auth,
        wanted,
        saveBatch,
    }: {
        connection: XSyncConnection
        auth: XAuth
        wanted: XSyncFeed[]
        saveBatch: SaveXSyncBatch
    }): Promise<{ savedCount: number; newestId?: string }> {
        const postTag = wanted.includes('post')
            ? await this.getSpecialTag(connection.userId, 'post')
            : null
        const retweetTag = wanted.includes('retweet')
            ? await this.getSpecialTag(connection.userId, 'retweet')
            : null
        const sinceId = connection.postsSinceId ?? snowflakeForNow()
        let paginationToken: string | undefined
        let savedCount = 0
        let newestId: string | undefined

        for (let page = 0; page < MAX_POST_PAGES; page += 1) {
            const result = await this.deps.services.xSync.listOwnPosts({
                auth,
                xUserId: connection.xUserId,
                maxResults: POST_PAGE_SIZE,
                sinceId,
                paginationToken,
            })
            if (result.posts.length === 0) {
                break
            }

            const firstId = result.posts[0]?.id
            if (!newestId && typeof firstId === 'string') {
                newestId = firstId
            }
            savedCount += await this.saveItems({
                userId: connection.userId,
                saveBatch,
                items: buildOwnPostItems({
                    posts: result.posts,
                    includes: result.includes,
                    postTagId: postTag?.id ?? null,
                    retweetTagId: retweetTag?.id ?? null,
                }),
            })
            if (!result.nextToken) {
                break
            }
            paginationToken = result.nextToken
        }

        return { savedCount, newestId }
    }

    private async syncProfileFeed({
        connection,
        auth,
        feed,
        saveBatch,
    }: {
        connection: XSyncConnection
        auth: XAuth
        feed: 'following' | 'follower'
        saveBatch: SaveXSyncBatch
    }): Promise<number> {
        const tag = await this.getSpecialTag(connection.userId, feed)
        const list = (page: {
            maxResults: number
            paginationToken?: string
        }): Promise<XProfilePage> =>
            feed === 'following'
                ? this.deps.services.xSync.listFollowing({
                      auth,
                      xUserId: connection.xUserId,
                      ...page,
                  })
                : this.deps.services.xSync.listFollowers({
                      auth,
                      xUserId: connection.xUserId,
                      ...page,
                  })
        const profiles = await collectNewItems<PrefetchedXProfile>({
            logger: this.deps.services.logger,
            findKnownIds: (ids) =>
                this.deps.storage.xSync.findTaggedExternalIds({
                    tagId: tag.id,
                    since: connection.connectedAt,
                    externalIds: ids,
                }),
            limit: this.getRunItemLimit(connection),
            minPageSize: 1,
            getId: (profile) => normalizeTwitterHandle(profile.username),
            list: async (page) => {
                const result = await list(page)
                return { items: result.profiles, nextToken: result.nextToken }
            },
        })

        return this.saveItems({
            userId: connection.userId,
            saveBatch,
            items: profiles
                .toReversed()
                .map((profile) => buildProfileItem(profile, [tag.id])),
        })
    }

    private async syncFoldersIfDue(params: {
        connection: XSyncConnection
        auth: XAuth
        newBookmarks: boolean
        bookmarksEnabled: boolean
    }): Promise<string | undefined> {
        const { connection, auth } = params
        const lastSyncedMs = connection.lastFolderSyncAt
            ? Date.parse(connection.lastFolderSyncAt)
            : 0
        const weeklyPassDue =
            params.bookmarksEnabled &&
            Date.now() - lastSyncedMs >= FOLDER_RESYNC_INTERVAL_MS
        if (!params.newBookmarks && !weeklyPassDue) {
            return undefined
        }

        const folders = await this.deps.services.xSync.listBookmarkFolders({
            auth,
            xUserId: connection.xUserId,
        })
        for (const folder of folders) {
            const postIds =
                await this.deps.services.xSync.listBookmarkFolderPostIds({
                    auth,
                    xUserId: connection.xUserId,
                    folderId: folder.id,
                })
            const tag =
                await this.deps.storage.pageInteractions.upsertExternalTagEntity(
                    {
                        id: generateUUID(),
                        name: folder.name,
                        tag_type: X_BOOKMARK_FOLDER_TAG_TYPE,
                        external_id: folder.id,
                    },
                    connection.userId,
                )
            await this.deps.storage.xSync.tagLibraryPosts({
                userId: connection.userId,
                tagId: tag.id,
                postIds,
            })
        }

        return new Date().toISOString()
    }

    async handleWebhookEvent(event: {
        saveBatch: SaveXSyncBatch
        // Set when the event came through a webhook on the user's own app.
        webhookKey?: string
        eventType?: string
        xUserId?: string
        likingUserId?: string
        likedPostId?: string
        includes?: PrefetchedXPost['includes']
    }): Promise<void> {
        if (
            event.eventType !== 'like.create' ||
            !event.xUserId ||
            !event.likedPostId ||
            event.likingUserId !== event.xUserId
        ) {
            return
        }

        const connection = await this.deps.storage.xSync.getConnectionByXUserId(
            event.xUserId,
        )
        if (!connection || connection.pausedAt) {
            return
        }
        const deliveredOnOwnApp = event.webhookKey != null
        if (
            deliveredOnOwnApp !== (connection.authMode === 'own_keys') ||
            (deliveredOnOwnApp && connection.ownWebhookKey !== event.webhookKey)
        ) {
            return
        }

        await this.deps.storage.xSync.touchActivity({
            userId: connection.userId,
            memexUse: false,
        })
        if (!(await this.getEnabledFeeds(connection.userId)).includes('like')) {
            return
        }

        const post = event.includes?.tweets?.find(
            (tweet) => tweet.id === event.likedPostId,
        )
        const tag = await this.getSpecialTag(connection.userId, 'like')
        await this.saveItems({
            userId: connection.userId,
            saveBatch: event.saveBatch,
            items: [
                post
                    ? {
                          data: {
                              type: 'twitter',
                              external_id: event.likedPostId,
                          },
                          tag_ids: [tag.id],
                          prefetchedXPost: {
                              data: post,
                              includes: event.includes,
                          },
                      }
                    : {
                          data: {
                              type: 'twitter',
                              external_id: event.likedPostId,
                          },
                          tag_ids: [tag.id],
                      },
            ],
        })
    }

    async sweep(
        input: SweepXSyncInput,
        saveBatch: SaveXSyncBatch,
    ): Promise<SweepXSyncOutput> {
        const batchSize = Math.min(
            Math.max(
                Math.trunc(input.batchSize ?? DEFAULT_SWEEP_BATCH_SIZE),
                1,
            ),
            MAX_SWEEP_BATCH_SIZE,
        )
        const output: SweepXSyncOutput = {
            processedUserCount: 0,
            failedUserCount: 0,
            pausedUserCount: 0,
            savedItemCount: 0,
        }

        for (const connection of await this.deps.storage.xSync.listConnectionsToPause(
            {
                limit: batchSize,
                cutoff: new Date(
                    Date.now() - INACTIVITY_PERIOD_MS,
                ).toISOString(),
            },
        )) {
            await this.pause(connection)
            output.pausedUserCount += 1
        }
        for (const connection of await this.deps.storage.xSync.listPausedConnections(
            {
                limit: batchSize,
                shouldResume: ({ pausedAt, lastMemexActiveAt }) =>
                    !!pausedAt && lastMemexActiveAt > pausedAt,
            },
        )) {
            await this.resume({ connection, output, saveBatch })
        }

        const claimed =
            await this.deps.storage.xSync.claimDueConnections(batchSize)
        for (const connection of claimed) {
            try {
                output.savedItemCount += await this.runClaimedSync({
                    connection,
                    feeds: await this.allFeedsForConnection(connection),
                    saveBatch,
                })
                output.processedUserCount += 1
            } catch (error) {
                output.failedUserCount += 1
                this.deps.services.logger.warn('[x-sync] Sync failed', {
                    userId: connection.userId,
                    error,
                })
            }
        }

        return output
    }

    private async pause(connection: XSyncConnection): Promise<void> {
        await this.deleteLikeSubscription(connection)
        await this.deps.storage.xSync.setPaused({
            userId: connection.userId,
            paused: true,
        })
    }

    private async resume({
        connection,
        output,
        saveBatch,
    }: {
        connection: XSyncConnection
        output: SweepXSyncOutput
        saveBatch: SaveXSyncBatch
    }): Promise<void> {
        await this.deps.storage.xSync.setPaused({
            userId: connection.userId,
            paused: false,
        })
        const claimed = await this.deps.storage.xSync.claimConnection(
            connection.userId,
        )
        if (!claimed) {
            return
        }

        try {
            // Likes missed during the pause are read once, then the webhook
            // takes over again.
            const feeds = await this.allFeedsForConnection(claimed)
            const catchUpFeeds = (
                await this.getEnabledFeeds(connection.userId)
            ).includes('like')
                ? [...new Set<XSyncFeed>([...feeds, 'like'])]
                : feeds
            output.savedItemCount += await this.runClaimedSync({
                connection: claimed,
                feeds: catchUpFeeds,
                saveBatch,
            })
            await this.reconcileLikeSubscription(connection.userId)
            output.processedUserCount += 1
        } catch (error) {
            output.failedUserCount += 1
            this.deps.services.logger.warn('[x-sync] Resume failed', {
                userId: connection.userId,
                error,
            })
        }
    }

    private async getImportEstimate(
        userId: string,
    ): Promise<XSyncImportEstimate> {
        const connection = await this.deps.storage.xSync.getConnection(userId)
        if (connection?.authMode !== 'own_keys') {
            throw new Error('Importing requires your own X API keys')
        }

        const account = await this.deps.services.xSync.getAccount(
            await this.authorize(connection),
        )
        const counts: Record<
            XSyncImportFeed,
            { count: number; isUpperLimit: boolean }
        > = {
            bookmark: {
                count: X_SYNC_BOOKMARK_IMPORT_LIMIT,
                isUpperLimit: true,
            },
            like: { count: account.likeCount, isUpperLimit: false },
            post: { count: account.postCount, isUpperLimit: true },
            following: { count: account.followingCount, isUpperLimit: false },
            follower: { count: account.followersCount, isUpperLimit: false },
        }
        const creditsPerItem = this.deps.isSelfHosted
            ? 0
            : HOSTED_OWN_KEY_CREDITS_PER_ITEM

        return {
            items: X_SYNC_IMPORT_FEEDS.map((feed) => ({
                feed,
                ...counts[feed],
                xCostUsd: counts[feed].count * X_OWNED_READ_USD,
                memexCredits: counts[feed].count * creditsPerItem,
            })),
        }
    }

    private async startImport(
        userId: string,
        feeds: XSyncImportFeed[],
    ): Promise<void> {
        const connection = await this.deps.storage.xSync.getConnection(userId)
        if (connection?.authMode !== 'own_keys') {
            throw new Error('Importing requires your own X API keys')
        }

        const importState = { ...connection.importState }
        for (const feed of feeds) {
            if (!X_SYNC_IMPORT_FEEDS.includes(feed)) {
                throw new Error(`Unknown X import feed: ${feed}`)
            }
            importState[feed] = { status: 'queued', processedCount: 0 }
        }
        await this.deps.storage.xSync.saveImportState({ userId, importState })
    }

    private async importPage(params: {
        connection: XSyncConnection
        auth: XAuth
        feed: XSyncImportFeed
        paginationToken?: string
    }): Promise<{ items: SaveContentItemInput[]; nextToken?: string }> {
        const { connection, auth, feed, paginationToken } = params
        const page = {
            auth,
            xUserId: connection.xUserId,
            maxResults: IMPORT_PAGE_SIZE,
            paginationToken,
        }

        if (feed === 'following' || feed === 'follower') {
            const tag = await this.getSpecialTag(connection.userId, feed)
            const result =
                feed === 'following'
                    ? await this.deps.services.xSync.listFollowing(page)
                    : await this.deps.services.xSync.listFollowers(page)
            return {
                items: result.profiles.map((profile) =>
                    buildProfileItem(profile, [tag.id]),
                ),
                nextToken: result.nextToken,
            }
        }

        if (feed === 'post') {
            const postTag = await this.getSpecialTag(connection.userId, 'post')
            const retweetTag = await this.getSpecialTag(
                connection.userId,
                'retweet',
            )
            const result = await this.deps.services.xSync.listOwnPosts(page)
            return {
                items: buildOwnPostItems({
                    posts: result.posts,
                    includes: result.includes,
                    postTagId: postTag.id,
                    retweetTagId: retweetTag.id,
                }),
                nextToken: result.nextToken,
            }
        }

        const tag = await this.getSpecialTag(connection.userId, feed)
        const result =
            feed === 'bookmark'
                ? await this.deps.services.xSync.listBookmarks(page)
                : await this.deps.services.xSync.listLikedPosts(page)
        return {
            items: result.posts.flatMap((post) => {
                const item = buildPostItem({
                    post,
                    includes: result.includes,
                    tagIds: [tag.id],
                })
                return item ? [item] : []
            }),
            nextToken: result.nextToken,
        }
    }

    private async assertImportCredits(
        userId: string,
        itemCount: number,
    ): Promise<void> {
        if (this.deps.isSelfHosted) {
            return
        }

        const requiredMicros = itemCount * X_OWN_KEY_SAVE_USAGE_MICROS
        if ((await this.deps.getUsageBalanceMicros(userId)) < requiredMicros) {
            throw new XSyncInsufficientCreditsError()
        }
    }

    private async runImportForConnection(
        connection: XSyncConnection,
        saveBatch: SaveXSyncBatch,
    ): Promise<number> {
        const importState = { ...connection.importState }
        const feed = X_SYNC_IMPORT_FEEDS.find((candidate) => {
            const status = importState[candidate]?.status
            return status === 'queued' || status === 'running'
        })
        if (!feed) {
            await this.deps.storage.xSync.saveImportState({
                userId: connection.userId,
                importState,
                releaseLease: true,
            })
            return 0
        }

        let state: XSyncImportFeedState = {
            ...importState[feed]!,
            status: 'running',
        }
        let processed = 0
        try {
            const auth = toOwnKeyAuth(
                await this.deps.resolveXApiAccess(connection.userId),
            ).user
            for (let page = 0; page < IMPORT_MAX_PAGES_PER_CLAIM; page += 1) {
                const { items, nextToken } = await this.importPage({
                    connection,
                    auth,
                    feed,
                    paginationToken: state.paginationToken,
                })
                await this.assertImportCredits(connection.userId, items.length)
                await this.saveItems({
                    userId: connection.userId,
                    items,
                    saveBatch,
                })
                processed += items.length
                state = {
                    status: nextToken ? 'running' : 'completed',
                    paginationToken: nextToken,
                    processedCount: state.processedCount + items.length,
                }
                importState[feed] = state
                await this.deps.storage.xSync.saveImportState({
                    userId: connection.userId,
                    importState,
                })
                if (!nextToken) {
                    if (feed === 'following' || feed === 'follower') {
                        await this.enableFeed(connection.userId, feed)
                    }
                    break
                }
            }
        } catch (error) {
            importState[feed] = {
                ...state,
                status: 'failed',
                errorMessage: describeError(error).slice(0, 500),
            }
            await this.deps.storage.xSync.saveImportState({
                userId: connection.userId,
                importState,
            })
        }

        await this.deps.storage.xSync.saveImportState({
            userId: connection.userId,
            importState,
            releaseLease: true,
        })
        return processed
    }

    async runImportStep(
        saveBatch: SaveXSyncBatch,
    ): Promise<RunXSyncImportStepOutput> {
        const [connection] = await this.deps.storage.xSync.claimImports(1)
        if (!connection) {
            return { claimed: false, processedCount: 0 }
        }

        return {
            claimed: true,
            processedCount: await this.runImportForConnection(
                connection,
                saveBatch,
            ),
        }
    }
}
