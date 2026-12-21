import type {
    XSyncAuthMode,
    XSyncImportState,
} from '@app/common/features/x-sync/types'
import type { BackendDatabaseClient } from '../../../types/database'
import { decryptToken, encryptToken } from '../../../utils/token-encryption'

const TOKEN_ENCRYPTION = {
    missingKeyMessage:
        'X_SYNC_TOKEN_ENCRYPTION_KEY is required to store X refresh tokens',
}

export type XSyncBaselineFeed = 'bookmark' | 'like'

type ConnectionRow = {
    user_id: string
    x_user_id: string
    x_username: string | null
    auth_mode: XSyncAuthMode
    refresh_token_ciphertext: string | null
    refresh_token_iv: string | null
    status: 'connected' | 'syncing' | 'failed'
    like_subscription_id: string | null
    own_webhook_id: string | null
    own_webhook_key: string | null
    posts_since_id: string | null
    baseline_ids: Partial<Record<XSyncBaselineFeed, string[]>>
    import_state: XSyncImportState
    connected_at: string
    last_memex_active_at: string
    last_folder_sync_at: string | null
    resync_requested: boolean
    paused_at: string | null
    last_success_at: string | null
    last_error_message: string | null
}

export type XSyncConnection = {
    userId: string
    xUserId: string
    xUsername: string | null
    authMode: XSyncAuthMode
    refreshToken: string | null
    status: ConnectionRow['status']
    likeSubscriptionId: string | null
    ownWebhookId: string | null
    ownWebhookKey: string | null
    postsSinceId: string | null
    baselineIds: ConnectionRow['baseline_ids']
    importState: XSyncImportState
    connectedAt: string
    lastMemexActiveAt: string
    lastFolderSyncAt: string | null
    pausedAt: string | null
    lastSuccessAt: string | null
    lastErrorMessage: string | null
}

type DbError = { message?: string }

type DbResult<T = unknown> = {
    data: T
    error: DbError | null
}

type QueryBuilder = PromiseLike<DbResult<unknown>> & {
    select(columns: string): QueryBuilder
    upsert(values: unknown, options?: unknown): QueryBuilder
    update(values: unknown): QueryBuilder
    delete(): QueryBuilder
    eq(column: string, value: unknown): QueryBuilder
    is(column: string, value: null): QueryBuilder
    not(column: string, operator: string, value: unknown): QueryBuilder
    lt(column: string, value: unknown): QueryBuilder
    gte(column: string, value: unknown): QueryBuilder
    in(column: string, values: unknown[]): QueryBuilder
    order(column: string, options: { ascending: boolean }): QueryBuilder
    limit(count: number): QueryBuilder
    maybeSingle(): QueryBuilder
}

type XSyncDb = {
    from(table: string): QueryBuilder
    rpc(
        fn: string,
        args?: Record<string, unknown>,
    ): PromiseLike<DbResult<unknown>>
}

function assertNoError(error: DbError | null, action: string): void {
    if (error) {
        throw new Error(`Failed to ${action}: ${error.message ?? 'unknown'}`)
    }
}

const TABLE = 'x_sync_connections'

export class XSyncStorage {
    constructor(
        private readonly client: BackendDatabaseClient,
        private readonly encryptionKey: string,
    ) {}

    private get db(): XSyncDb {
        return this.client as unknown as XSyncDb
    }

    private async mapRow(row: ConnectionRow): Promise<XSyncConnection> {
        return {
            userId: row.user_id,
            xUserId: row.x_user_id,
            xUsername: row.x_username,
            authMode: row.auth_mode,
            refreshToken:
                row.refresh_token_ciphertext && row.refresh_token_iv
                    ? await decryptToken(
                          {
                              ciphertext: row.refresh_token_ciphertext,
                              iv: row.refresh_token_iv,
                          },
                          { ...TOKEN_ENCRYPTION, secret: this.encryptionKey },
                      )
                    : null,
            status: row.status,
            likeSubscriptionId: row.like_subscription_id,
            ownWebhookId: row.own_webhook_id,
            ownWebhookKey: row.own_webhook_key,
            postsSinceId: row.posts_since_id,
            baselineIds: row.baseline_ids ?? {},
            importState: row.import_state ?? {},
            connectedAt: row.connected_at,
            lastMemexActiveAt: row.last_memex_active_at,
            lastFolderSyncAt: row.last_folder_sync_at,
            pausedAt: row.paused_at,
            lastSuccessAt: row.last_success_at,
            lastErrorMessage: row.last_error_message,
        }
    }

    private async encryptRefreshToken(refreshToken: string | null) {
        if (!refreshToken) {
            return { refresh_token_ciphertext: null, refresh_token_iv: null }
        }

        const encrypted = await encryptToken({
            token: refreshToken,
            ...TOKEN_ENCRYPTION,
            secret: this.encryptionKey,
        })
        return {
            refresh_token_ciphertext: encrypted.ciphertext,
            refresh_token_iv: encrypted.iv,
        }
    }

    async getConnection(userId: string): Promise<XSyncConnection | null> {
        const { data, error } = await this.db
            .from(TABLE)
            .select('*')
            .eq('user_id', userId)
            .maybeSingle()
        assertNoError(error, 'load X sync connection')
        return data ? this.mapRow(data as ConnectionRow) : null
    }

    async getConnectionByXUserId(
        xUserId: string,
    ): Promise<XSyncConnection | null> {
        const { data, error } = await this.db
            .from(TABLE)
            .select('*')
            .eq('x_user_id', xUserId)
            .maybeSingle()
        assertNoError(error, 'load X sync connection')
        return data ? this.mapRow(data as ConnectionRow) : null
    }

    async getConnectionByWebhookKey(
        webhookKey: string,
    ): Promise<XSyncConnection | null> {
        const { data, error } = await this.db
            .from(TABLE)
            .select('*')
            .eq('own_webhook_key', webhookKey)
            .maybeSingle()
        assertNoError(error, 'load X sync connection')
        return data ? this.mapRow(data as ConnectionRow) : null
    }

    async setAuthMode(params: {
        userId: string
        authMode: XSyncAuthMode
    }): Promise<void> {
        const { error } = await this.db
            .from(TABLE)
            .update({ auth_mode: params.authMode })
            .eq('user_id', params.userId)
        assertNoError(error, 'save X sync key source')
    }

    async setOwnWebhook(params: {
        userId: string
        webhookId: string | null
        webhookKey: string | null
    }): Promise<void> {
        const { error } = await this.db
            .from(TABLE)
            .update({
                own_webhook_id: params.webhookId,
                own_webhook_key: params.webhookKey,
            })
            .eq('user_id', params.userId)
        assertNoError(error, 'save X sync webhook')
    }

    async saveConnection(params: {
        userId: string
        xUserId: string
        xUsername: string
        authMode: XSyncAuthMode
        refreshToken: string | null
        baselineIds: XSyncConnection['baselineIds']
        postsSinceId: string
    }): Promise<void> {
        const now = new Date().toISOString()
        const { error } = await this.db.from(TABLE).upsert(
            {
                user_id: params.userId,
                x_user_id: params.xUserId,
                x_username: params.xUsername,
                auth_mode: params.authMode,
                ...(await this.encryptRefreshToken(params.refreshToken)),
                baseline_ids: params.baselineIds,
                posts_since_id: params.postsSinceId,
                enabled: true,
                status: 'connected',
                like_subscription_id: null,
                connected_at: now,
                last_active_at: now,
                last_memex_active_at: now,
                paused_at: null,
                last_error_message: null,
                lease_expires_at: null,
            },
            { onConflict: 'user_id' },
        )
        assertNoError(error, 'save X sync connection')
    }

    async deleteConnection(userId: string): Promise<void> {
        const { error } = await this.db
            .from(TABLE)
            .delete()
            .eq('user_id', userId)
        assertNoError(error, 'delete X sync connection')
    }

    async claimDueConnections(batchSize: number): Promise<XSyncConnection[]> {
        const { data, error } = await this.db.rpc(
            'claim_due_x_sync_connections',
            { p_batch_size: batchSize },
        )
        assertNoError(error, 'claim due X sync connections')
        return Promise.all(
            ((data as ConnectionRow[] | null) ?? []).map((row) =>
                this.mapRow(row),
            ),
        )
    }

    async claimConnection(userId: string): Promise<XSyncConnection | null> {
        const { data, error } = await this.db.rpc('claim_x_sync_connection', {
            p_user_id: userId,
        })
        assertNoError(error, 'claim X sync connection')
        const row = (data as ConnectionRow[] | null)?.[0]
        return row ? this.mapRow(row) : null
    }

    async claimImports(batchSize: number): Promise<XSyncConnection[]> {
        const { data, error } = await this.db.rpc('claim_x_sync_imports', {
            p_batch_size: batchSize,
        })
        assertNoError(error, 'claim X sync imports')
        return Promise.all(
            ((data as ConnectionRow[] | null) ?? []).map((row) =>
                this.mapRow(row),
            ),
        )
    }

    async saveRefreshToken(params: {
        userId: string
        refreshToken: string
    }): Promise<void> {
        const { error } = await this.db
            .from(TABLE)
            .update(await this.encryptRefreshToken(params.refreshToken))
            .eq('user_id', params.userId)
        assertNoError(error, 'save X refresh token')
    }

    async completeSync(params: {
        userId: string
        postsSinceId?: string
        folderSyncedAt?: string
    }): Promise<void> {
        const { error } = await this.db
            .from(TABLE)
            .update({
                status: 'connected',
                last_success_at: new Date().toISOString(),
                last_error_message: null,
                lease_expires_at: null,
                ...(params.postsSinceId
                    ? { posts_since_id: params.postsSinceId }
                    : {}),
                ...(params.folderSyncedAt
                    ? { last_folder_sync_at: params.folderSyncedAt }
                    : {}),
            })
            .eq('user_id', params.userId)
        assertNoError(error, 'complete X sync')
    }

    async takeResyncRequest(userId: string): Promise<boolean> {
        const { data, error } = await this.db
            .from(TABLE)
            .update({ resync_requested: false })
            .eq('user_id', userId)
            .eq('resync_requested', true)
            .select('user_id')
        assertNoError(error, 'read X sync resync request')
        return ((data as unknown[] | null)?.length ?? 0) > 0
    }

    async failSync(params: {
        userId: string
        errorMessage: string
    }): Promise<void> {
        const { error } = await this.db
            .from(TABLE)
            .update({
                status: 'failed',
                last_error_message: params.errorMessage.slice(0, 500),
                lease_expires_at: null,
            })
            .eq('user_id', params.userId)
        assertNoError(error, 'record X sync failure')
    }

    async touchActivity(params: {
        userId: string
        memexUse: boolean
    }): Promise<void> {
        const { error } = await this.db.rpc('touch_x_sync_activity', {
            p_user_id: params.userId,
            p_memex_use: params.memexUse,
        })
        assertNoError(error, 'record X sync activity')
    }

    async setLikeSubscriptionId(params: {
        userId: string
        subscriptionId: string | null
    }): Promise<void> {
        const { error } = await this.db
            .from(TABLE)
            .update({ like_subscription_id: params.subscriptionId })
            .eq('user_id', params.userId)
        assertNoError(error, 'save X like subscription')
    }

    async listConnectionsToPause({
        limit,
        cutoff,
    }: {
        limit: number
        cutoff: string
    }): Promise<XSyncConnection[]> {
        const { data, error } = await this.db
            .from(TABLE)
            .select('*')
            .is('paused_at', null)
            .lt('last_memex_active_at', cutoff)
            .limit(limit)
        assertNoError(error, 'list inactive X sync connections')
        return Promise.all(
            ((data as ConnectionRow[] | null) ?? []).map((row) =>
                this.mapRow(row),
            ),
        )
    }

    async setPaused(params: {
        userId: string
        paused: boolean
    }): Promise<void> {
        const { error } = await this.db
            .from(TABLE)
            .update({
                paused_at: params.paused ? new Date().toISOString() : null,
            })
            .eq('user_id', params.userId)
        assertNoError(error, 'update X sync pause state')
    }

    async listPausedConnections({
        limit,
        shouldResume,
    }: {
        limit: number
        shouldResume: (
            activity: Pick<XSyncConnection, 'pausedAt' | 'lastMemexActiveAt'>,
        ) => boolean
    }): Promise<XSyncConnection[]> {
        const { data, error } = await this.db
            .from(TABLE)
            .select('*')
            .not('paused_at', 'is', null)
            .order('last_memex_active_at', { ascending: false })
            .limit(limit)
        assertNoError(error, 'list paused X sync connections')
        const rows = (data as ConnectionRow[] | null) ?? []
        return Promise.all(
            rows
                .filter((row) =>
                    shouldResume({
                        pausedAt: row.paused_at,
                        lastMemexActiveAt: row.last_memex_active_at,
                    }),
                )
                .map((row) => this.mapRow(row)),
        )
    }

    async saveImportState(params: {
        userId: string
        importState: XSyncImportState
        releaseLease?: boolean
    }): Promise<void> {
        const { error } = await this.db
            .from(TABLE)
            .update({
                import_state: params.importState,
                ...(params.releaseLease
                    ? { import_lease_expires_at: null }
                    : {}),
            })
            .eq('user_id', params.userId)
        assertNoError(error, 'save X import state')
    }

    async findTaggedExternalIds(params: {
        tagId: string
        since: string
        externalIds: string[]
    }): Promise<string[]> {
        if (params.externalIds.length === 0) {
            return []
        }

        const { data, error } = await this.db
            .from('user_content_entity_tags')
            .select(
                'user_content_entities!inner(content_entities!inner(external_id))',
            )
            .eq('tag_id', params.tagId)
            .gte('created_at', params.since)
            .in(
                'user_content_entities.content_entities.external_id',
                params.externalIds,
            )
        assertNoError(error, 'find tagged X items')
        const rows = (data ?? []) as {
            user_content_entities: {
                content_entities: { external_id: string | null }
            }
        }[]
        return rows.flatMap((row) => {
            const externalId =
                row.user_content_entities.content_entities.external_id
            return externalId ? [externalId] : []
        })
    }

    async tagLibraryPosts(params: {
        userId: string
        tagId: string
        postIds: string[]
    }): Promise<void> {
        if (params.postIds.length === 0) {
            return
        }

        const { data, error } = await this.db
            .from('user_content_entities')
            .select('id, content_entities!inner(external_id, type)')
            .eq('user_id', params.userId)
            .eq('content_entities.type', 'twitter')
            .in('content_entities.external_id', params.postIds)
        assertNoError(error, 'find library posts for X folder')
        const rows = (data ?? []) as { id: string }[]
        if (rows.length === 0) {
            return
        }

        const { error: tagError } = await this.db
            .from('user_content_entity_tags')
            .upsert(
                rows.map((row) => ({
                    user_library_id: row.id,
                    tag_id: params.tagId,
                })),
                {
                    onConflict: 'user_library_id,tag_id',
                    ignoreDuplicates: true,
                },
            )
        assertNoError(tagError, 'tag library posts for X folder')
    }
}
