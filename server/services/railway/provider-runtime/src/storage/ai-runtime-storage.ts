import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import type {
    AiExecution,
    AiExecutionEvent,
    AiExecutionEventPayload,
    AiExecutionRequest,
    AiExecutionSessionBinding,
    AiExecutionStatus,
    AiExecutionResult,
    AiRuntimeCapabilitySnapshot,
    AiRuntimeConnection,
    AiRuntimeProvider,
} from '../types'
import type { AgentRunEvent } from '@app/common/features/agent-runs/types'
import type { OpenRouterBillingCredential } from '@app/common/features/ai-runtime/provider-runtime-service'
import type {
    AiExecutionConversationTurn,
    AiExecutionStateChanges,
    AiRuntimeJsonObject,
    AiRuntimeJsonValue,
} from '@app/common/features/ai-runtime'
import type {
    ChatMessageEntity,
    ChatMessageJsonValue,
} from '@app/common/features/page-interactions/types'
import { convertMarkdownToEditorContent } from '@app/common/features/ai-chat/utils/markdown-to-editor-content'
import { applyCitationRootFallbacks } from '@app/common/features/ai-chat/utils/citation-root-fallback'
import { filterAuthorizedChatRootIds } from '@app/common/features/ai-chat/utils/reference-authorization'
import { RuntimeEncryption } from '../security/encryption'
import {
    isCompatibleApiProvider,
    parseCompatibleApiKeyCredential,
} from '../auth/api-key-credential'
import { codexAccountSubject } from '../state/native-home-bundle'
import { toAgentRunEvent } from '../common-runtime-values'

type DatabaseRow = Record<string, unknown>
const HISTORY_PAGE_SIZE = 500
const CONNECTION_METADATA =
    'id, user_id, provider, auth_mode, display_name, provider_account_id, status, capabilities, created_at, updated_at, validated_at, last_error, runtime_metadata'

export interface AiRuntimeConnectionCredential {
    connection: AiRuntimeConnection
    credential: string
    credentialIv: string
    credentialVersion: number
    credentialWorkId?: string
    /** When a credential was last committed, from `runtime_metadata.credentialPersistedAt`. */
    credentialPersistedAt?: string
}

export interface SubscriptionRefreshClaim {
    claimed: boolean
    credentialVersion: number
    claimExpiresAt: string
}

export interface ConversationRestartTarget {
    currentSessionId?: string
    conversationRevision: number
    checkpoint?: {
        executionId: string
        nativeSessionId?: string
        stateBundleId?: string
        stateBundleChecksum?: string
        stateGeneration: number
        workspaceId: string
        runtimeVersion: string
        adapterVersion: string
        capabilities: AiRuntimeCapabilitySnapshot
    }
}

interface AiRuntimeEncryptedConnectionCredential {
    connection: AiRuntimeConnection
    encryptedCredential: { ciphertext: string; iv: string }
    credentialVersion: number
    credentialWorkId?: string
    credentialPersistedAt?: string
}

interface AiRuntimeTaskPreference {
    taskKind: AiExecutionRequest['taskKind']
    connectionId: string | null
    modelId: string | null
    betaEnabled: boolean
    updatedAt: string
}

export interface AiRuntimeTaskSelectionContext {
    connections: AiRuntimeConnection[]
    legacyConnections: Pick<AiRuntimeConnection, 'id' | 'provider'>[]
    preferences: AiRuntimeTaskPreference[]
}

function requiredData<T>(data: T | null, error: { message: string } | null): T {
    if (error) throw new Error(error.message)
    if (data == null) throw new Error('Database operation returned no data')
    return data
}

function timestamp(value: unknown): string {
    return typeof value === 'string' ? value : new Date().toISOString()
}

const CHAT_THREAD_TITLE_MAX_LENGTH = 72

// A new chat is titled after its first prompt, as the agent runtime did.
function getChatThreadTitleFromInput(
    input: AiExecution['request']['input'],
): string | undefined {
    if (input.type !== 'text') return undefined
    const prompt = input.text.replace(/\s+/g, ' ').trim()
    if (!prompt) return undefined
    return prompt.length > CHAT_THREAD_TITLE_MAX_LENGTH
        ? `${prompt.slice(0, CHAT_THREAD_TITLE_MAX_LENGTH)}...`
        : prompt
}

function createAgentRunEventMessage(
    event: AgentRunEvent,
    threadId: string,
): ChatMessageEntity {
    const text =
        typeof event.payload.text === 'string'
            ? event.payload.text
            : typeof event.payload.message === 'string'
              ? event.payload.message
              : ''
    const isError = event.eventType === 'error'
    const errorCode =
        isError && typeof event.payload.errorCode === 'string'
            ? event.payload.errorCode
            : undefined
    // A user-stopped run also ends with an error event, but it is not a
    // failure the conversation should show.
    const isConversationError = isError && errorCode !== 'cancelled'
    const isToolStart = event.eventType === 'tool_call_started'
    const isToolCompletion = event.eventType === 'tool_call_completed'

    return {
        id: `run:${event.agentRunId}:event:${event.eventIndex}`,
        role: isError ? 'assistant' : 'signal',
        type: isError
            ? 'text'
            : isToolStart
              ? 'tool-call'
              : isToolCompletion
                ? 'tool-result'
                : 'signal',
        createdAt: event.createdAt,
        threadId,
        resourceId: event.userId,
        content: {
            format: 2,
            parts: [
                { type: 'text', text },
                {
                    type: 'data-agent-event',
                    event: event as unknown as ChatMessageJsonValue,
                },
            ],
            metadata: {
                memex: {
                    agent_run_id: event.agentRunId,
                    agent_event_id: event.id,
                    agent_event_index: event.eventIndex,
                    event_type: event.eventType,
                    visibility: isConversationError
                        ? 'conversation'
                        : 'internal',
                    ...(isConversationError
                        ? {
                              error: text,
                              ...(errorCode ? { error_code: errorCode } : {}),
                          }
                        : {}),
                    ...(isToolStart || isToolCompletion
                        ? {
                              tool_name:
                                  typeof event.payload.toolName === 'string'
                                      ? event.payload.toolName
                                      : undefined,
                              tool_payload:
                                  event.payload as ChatMessageJsonValue,
                          }
                        : {
                              payload: event.payload as ChatMessageJsonValue,
                          }),
                },
            },
        },
    }
}

export class AiRuntimeStorage {
    constructor(
        private readonly db: SupabaseClient,
        private readonly encryption: RuntimeEncryption,
    ) {}

    async createConnection(params: {
        userId: string
        provider: AiRuntimeProvider
        authMode: 'subscription' | 'api_key'
        displayName: string
        providerAccountId?: string
        credential: string
        capabilities: AiRuntimeCapabilitySnapshot
    }): Promise<AiRuntimeConnection> {
        const encrypted = this.encryption.encryptText(params.credential)
        const apiKey =
            params.authMode === 'api_key' &&
            isCompatibleApiProvider(params.provider)
                ? parseCompatibleApiKeyCredential(
                      params.provider,
                      params.credential,
                  ).apiKey
                : params.credential
        const { data, error } = await this.db
            .from('ai_runtime_connections')
            .insert({
                user_id: params.userId,
                provider: params.provider,
                auth_mode: params.authMode,
                display_name: params.displayName,
                provider_account_id: params.providerAccountId,
                credential_ciphertext: encrypted.ciphertext,
                credential_iv: encrypted.iv,
                credential_hint:
                    params.authMode === 'api_key'
                        ? apiKey.slice(-4)
                        : 'subscription',
                status: 'connected',
                capabilities: params.capabilities,
                validated_at: new Date().toISOString(),
            })
            .select('*')
            .single()
        return this.mapConnection(requiredData(data, error))
    }

    async listConnections(userId: string): Promise<AiRuntimeConnection[]> {
        const { data, error } = await this.db
            .from('ai_runtime_connections')
            .select(CONNECTION_METADATA)
            .eq('user_id', userId)
            .neq('status', 'revoked')
            .order('updated_at', { ascending: false })
        return requiredData(data, error).map((row) => this.mapConnection(row))
    }

    async getTaskSelectionContext(params: {
        userId: string
        taskKind: AiExecutionRequest['taskKind']
    }): Promise<AiRuntimeTaskSelectionContext> {
        // Legacy model choices can reference revoked accounts. Their provider
        // metadata is needed for normalization, but their credentials are not.
        const { data, error } = await this.db
            .from('user_profiles')
            .select(
                `connections:ai_runtime_connections!ai_runtime_connections_user_id_fkey(${CONNECTION_METADATA}), legacyConnections:ai_runtime_connections!ai_runtime_connections_user_id_fkey(id, provider), preferences:ai_runtime_task_preferences!ai_runtime_task_preferences_user_id_fkey(*)`,
            )
            .eq('id', params.userId)
            .neq('connections.status', 'revoked')
            .order('updated_at', {
                referencedTable: 'connections',
                ascending: false,
            })
            .in(
                'preferences.task_kind',
                params.taskKind === 'chat'
                    ? ['chat']
                    : [params.taskKind, 'chat'],
            )
            .single()
        const row = requiredData(data, error)
        return {
            connections: row.connections.map((connection: DatabaseRow) =>
                this.mapConnection(connection),
            ),
            legacyConnections: row.legacyConnections.map(
                (connection: DatabaseRow) => ({
                    id: String(connection.id),
                    provider: connection.provider as AiRuntimeProvider,
                }),
            ),
            preferences: row.preferences.map((preference: DatabaseRow) =>
                this.mapTaskPreference(preference),
            ),
        }
    }

    decryptConnectionCredential(
        stored: AiRuntimeEncryptedConnectionCredential,
    ): AiRuntimeConnectionCredential {
        if (
            stored.connection.provider === 'openrouter' &&
            stored.connection.status !== 'connected'
        ) {
            throw new Error('Reconnect the OpenRouter key in account settings')
        }
        return {
            connection: stored.connection,
            credential: this.encryption.decryptText(stored.encryptedCredential),
            credentialIv: stored.encryptedCredential.iv,
            credentialVersion: stored.credentialVersion,
            credentialWorkId: stored.credentialWorkId,
            credentialPersistedAt: stored.credentialPersistedAt,
        }
    }

    async getConnection(
        userId: string,
        connectionId: string,
    ): Promise<AiRuntimeConnection> {
        const { data, error } = await this.db
            .from('ai_runtime_connections')
            .select(CONNECTION_METADATA)
            .eq('id', connectionId)
            .eq('user_id', userId)
            .single()
        return this.mapConnection(requiredData(data, error))
    }

    /** Check only the connections that have work on this runtime replica. */
    async getAuthorizedConnectionOwners(
        connectionIds: string[],
    ): Promise<Map<string, string>> {
        const owners = new Map<string, string>()
        const signal = AbortSignal.timeout(3_000)
        // Bound each PostgREST URL even at maximum execution capacity.
        for (let i = 0; i < connectionIds.length; i += 100) {
            const { data, error } = await this.db
                .from('ai_runtime_connections')
                .select('id,user_id')
                .in('id', connectionIds.slice(i, i + 100))
                .eq('status', 'connected')
                .abortSignal(signal)
            for (const row of requiredData(data, error)) {
                owners.set(row.id, row.user_id)
            }
        }
        return owners
    }

    async listConnectedConnections(
        afterId: string | undefined,
        limit: number,
    ): Promise<AiRuntimeConnection[]> {
        const page = this.db
            .from('ai_runtime_connections')
            .select('*')
            .eq('status', 'connected')
            .order('id', { ascending: true })
            .limit(limit)
        const { data, error } = await (afterId ? page.gt('id', afterId) : page)
        return requiredData(data, error).map((row) => this.mapConnection(row))
    }

    /** Preserve other connection metadata and replace the catalog only if its last discovery attempt matches. */
    async replaceConnectionModelCatalog(params: {
        userId: string
        connectionId: string
        catalog: AiRuntimeJsonObject
        expectedLastAttemptAt?: AiRuntimeJsonValue
    }): Promise<boolean> {
        for (let attempt = 0; attempt < 3; attempt += 1) {
            const { data, error } = await this.db
                .from('ai_runtime_connections')
                .select('runtime_metadata, updated_at, status')
                .eq('id', params.connectionId)
                .eq('user_id', params.userId)
                .single()
            const row = requiredData(data, error)
            const metadata = (row.runtime_metadata ?? {}) as AiRuntimeJsonObject
            const existing = metadata.modelCatalog
            const lastAttemptAt =
                existing &&
                typeof existing === 'object' &&
                !Array.isArray(existing)
                    ? existing.lastAttemptAt
                    : undefined
            if (
                row.status !== 'connected' ||
                lastAttemptAt !== params.expectedLastAttemptAt
            )
                return false
            const updated = await this.db
                .from('ai_runtime_connections')
                .update({
                    runtime_metadata: {
                        ...metadata,
                        modelCatalog: params.catalog,
                    },
                })
                .eq('id', params.connectionId)
                .eq('user_id', params.userId)
                .eq('status', 'connected')
                .eq('updated_at', row.updated_at)
                .select('id')
                .maybeSingle()
            if (updated.error) throw new Error(updated.error.message)
            if (updated.data) return true
        }
        throw new Error(
            'Model catalog update conflicted with another connection update',
        )
    }

    async getConnectionCredential(
        userId: string,
        connectionId: string,
    ): Promise<AiRuntimeConnectionCredential> {
        const { data, error } = await this.db
            .from('ai_runtime_connections')
            .select('*')
            .eq('id', connectionId)
            .eq('user_id', userId)
            .neq('status', 'revoked')
            .single()
        return this.decryptConnectionCredential(
            this.mapEncryptedConnectionCredential(requiredData(data, error)),
        )
    }

    async saveSubscriptionCredential(params: {
        userId: string
        connectionId: string
        leaseToken: string
        credential: string
    }): Promise<void> {
        const encrypted = this.encryption.encryptText(params.credential)
        const { error } = await this.db.rpc(
            'save_ai_runtime_connection_credential',
            {
                p_user_id: params.userId,
                p_connection_id: params.connectionId,
                p_lease_token: params.leaseToken,
                p_ciphertext: encrypted.ciphertext,
                p_iv: encrypted.iv,
            },
        )
        if (error) throw new Error(error.message)
    }

    async updateSubscriptionAuthWork(params: {
        userId: string
        connectionId: string
        leaseToken: string
        action: 'commit' | 'invalidate' | 'validate'
        workId?: string
        expectedVersion?: number
        credential?: string
    }): Promise<number> {
        const encrypted =
            params.credential === undefined
                ? undefined
                : this.encryption.encryptText(params.credential)
        const { data, error } = await this.db
            .rpc('update_ai_runtime_subscription_auth', {
                p_user_id: params.userId,
                p_connection_id: params.connectionId,
                p_lease_token: params.leaseToken,
                p_action: params.action,
                p_work_id: params.workId,
                p_expected_version: params.expectedVersion,
                p_ciphertext: encrypted?.ciphertext,
                p_iv: encrypted?.iv,
            })
            .abortSignal(AbortSignal.timeout(10_000))
        return Number(requiredData(data, error))
    }

    async claimSubscriptionRefresh(params: {
        userId: string
        connectionId: string
        claimToken: string
        leaseSeconds?: number
    }): Promise<SubscriptionRefreshClaim> {
        const { data, error } = await this.db
            .rpc('claim_ai_runtime_subscription_refresh', {
                p_user_id: params.userId,
                p_connection_id: params.connectionId,
                p_claim_token: params.claimToken,
                p_lease_seconds: params.leaseSeconds ?? 60,
            })
            .abortSignal(AbortSignal.timeout(10_000))
        const rows = requiredData(data, error)
        const row = Array.isArray(rows) ? rows[0] : rows
        if (!row || typeof row !== 'object') {
            throw new Error('Subscription refresh claim returned no row')
        }
        const record = row as DatabaseRow
        return {
            claimed: record.claimed === true,
            credentialVersion: Number(record.credential_version ?? 0),
            claimExpiresAt: timestamp(record.claim_expires_at),
        }
    }

    async releaseSubscriptionRefresh(params: {
        userId: string
        connectionId: string
        claimToken: string
    }): Promise<void> {
        const { error } = await this.db
            .rpc('release_ai_runtime_subscription_refresh', {
                p_user_id: params.userId,
                p_connection_id: params.connectionId,
                p_claim_token: params.claimToken,
            })
            .abortSignal(AbortSignal.timeout(10_000))
        if (error) throw new Error(error.message)
    }

    async connectCodexSubscription(params: {
        userId: string
        displayName: string
        credential: string
        capabilities: AiRuntimeCapabilitySnapshot
    }): Promise<AiRuntimeConnection> {
        const subject = codexAccountSubject(params.credential)
        const existing = (await this.listConnections(params.userId)).filter(
            (connection) =>
                connection.provider === 'codex' &&
                connection.authMode === 'subscription',
        )
        const matching: AiRuntimeConnection[] = []
        for (const connection of existing) {
            const stored = await this.getConnectionCredential(
                params.userId,
                connection.id,
            )
            if (
                subject &&
                (connection.account.providerAccountId === subject ||
                    codexAccountSubject(stored.credential) === subject)
            ) {
                matching.push(connection)
            }
        }
        if (matching.length === 0) {
            return this.createConnection({
                ...params,
                provider: 'codex',
                authMode: 'subscription',
                providerAccountId: subject,
            })
        }
        const connectionId = (
            matching.find(
                (connection) =>
                    connection.status === 'reauthentication_required',
            ) ?? matching[0]
        ).id
        const leaseToken = randomUUID()
        await this.saveSubscriptionCredential({
            userId: params.userId,
            connectionId,
            leaseToken,
            credential: params.credential,
        })
        return this.getConnection(params.userId, connectionId)
    }

    async requireSubscriptionReauthentication(params: {
        userId: string
        connectionId: string
        leaseToken: string
    }): Promise<void> {
        const { error } = await this.db.rpc(
            'require_ai_runtime_connection_reauthentication',
            {
                p_user_id: params.userId,
                p_connection_id: params.connectionId,
                p_lease_token: params.leaseToken,
            },
        )
        if (error) throw new Error(error.message)
    }

    async revokeConnection(
        userId: string,
        connectionId: string,
    ): Promise<void> {
        const { error } = await this.db
            .from('ai_runtime_connections')
            // Keep the reference for existing sessions and execution history.
            .update({
                status: 'revoked',
                credential_ciphertext: '',
                credential_iv: '',
                credential_hint: null,
            })
            .eq('id', connectionId)
            .eq('user_id', userId)
        if (error) throw new Error(error.message)
    }

    async saveOpenRouterCredential(params: {
        userId: string
        billing: OpenRouterBillingCredential
        credential: string
        capabilities: AiRuntimeCapabilitySnapshot
    }): Promise<AiRuntimeConnection> {
        const encrypted = this.encryption.encryptText(params.credential)
        const { data, error } = await this.db
            .rpc('save_openrouter_credential', {
                p_user_id: params.userId,
                p_billing_ciphertext: params.billing.ciphertext,
                p_billing_iv: params.billing.iv,
                p_key_hint: params.billing.keyHint,
                p_runtime_ciphertext: encrypted.ciphertext,
                p_runtime_iv: encrypted.iv,
                p_runtime_hint: params.credential.slice(-4),
                p_capabilities: params.capabilities,
            })
            .single<DatabaseRow>()
        return this.mapConnection(requiredData(data, error))
    }

    async setConnectionValidation(params: {
        userId: string
        connectionId: string
        credentialIv: string
        valid: boolean
        error?: string
    }): Promise<AiRuntimeConnection> {
        const now = new Date().toISOString()
        const { data, error } = await this.db
            .from('ai_runtime_connections')
            .update({
                status: params.valid ? 'connected' : 'invalid',
                validated_at: params.valid ? now : undefined,
                last_error: params.error
                    ? { message: params.error, occurredAt: now }
                    : null,
            })
            .eq('id', params.connectionId)
            .eq('user_id', params.userId)
            .eq('credential_iv', params.credentialIv)
            .neq('status', 'revoked')
            .select('*')
            .single()
        return this.mapConnection(requiredData(data, error))
    }

    async createSession(params: {
        userId: string
        connection: AiRuntimeConnection
        request: AiExecutionRequest
    }): Promise<AiExecutionSessionBinding> {
        const { data, error } = await this.db
            .from('ai_runtime_sessions')
            .insert({
                user_id: params.userId,
                connection_id: params.connection.id,
                memex_thread_id:
                    typeof params.request.metadata?.memexThreadId === 'string'
                        ? params.request.metadata.memexThreadId
                        : null,
                task_kind: params.request.taskKind,
                status: 'ready',
                state_mode: params.connection.capabilities.sessionStateMode,
                state_generation: 0,
                runtime_version: params.connection.capabilities.runtimeVersion,
                adapter_version: params.connection.capabilities.adapterVersion,
                capability_snapshot: params.connection.capabilities,
            })
            .select('*')
            .single()
        return this.mapSession(requiredData(data, error), params.connection)
    }

    async resolveConversationRestart(params: {
        userId: string
        connectionId: string
        threadId: string
        messageId: string
        expectedRevision?: number
    }): Promise<ConversationRestartTarget> {
        const { data, error } = await this.db.rpc(
            'resolve_ai_runtime_conversation_restart',
            {
                p_user_id: params.userId,
                p_connection_id: params.connectionId,
                p_memex_thread_id: params.threadId,
                p_restart_message_id: params.messageId,
                p_expected_revision: params.expectedRevision,
            },
        )
        const record = getRecord(requiredData(data, error))
        const checkpoint = getRecord(record.checkpoint)
        return {
            currentSessionId:
                typeof record.currentSessionId === 'string'
                    ? record.currentSessionId
                    : undefined,
            conversationRevision: Number(record.conversationRevision),
            ...(record.checkpoint
                ? {
                      checkpoint: {
                          executionId: String(checkpoint.executionId),
                          nativeSessionId:
                              typeof checkpoint.nativeSessionId === 'string'
                                  ? checkpoint.nativeSessionId
                                  : undefined,
                          stateBundleId:
                              typeof checkpoint.stateBundleId === 'string'
                                  ? checkpoint.stateBundleId
                                  : undefined,
                          stateBundleChecksum:
                              typeof checkpoint.stateBundleChecksum === 'string'
                                  ? checkpoint.stateBundleChecksum
                                  : undefined,
                          stateGeneration: Number(checkpoint.stateGeneration),
                          workspaceId: String(checkpoint.workspaceId),
                          runtimeVersion: String(checkpoint.runtimeVersion),
                          adapterVersion: String(checkpoint.adapterVersion),
                          capabilities:
                              checkpoint.capabilities as AiRuntimeCapabilitySnapshot,
                      },
                  }
                : {}),
        }
    }

    async restartConversation(params: {
        userId: string
        connection: AiRuntimeConnection
        request: AiExecutionRequest
        currentSessionId?: string
    }): Promise<{
        session: AiExecutionSessionBinding
        execution: AiExecution
        created: boolean
    }> {
        const { data, error } = await this.db.rpc(
            'restart_ai_runtime_conversation',
            {
                p_user_id: params.userId,
                p_connection_id: params.connection.id,
                p_request: params.request as never,
                p_expected_session_id: params.currentSessionId,
            },
        )
        const record = getRecord(requiredData(data, error))
        return {
            session: this.mapSession(
                getRecord(record.session),
                params.connection,
            ),
            execution: this.mapExecution(
                getRecord(record.execution),
                params.connection.capabilities,
            ),
            created: record.created === true,
        }
    }

    async getExecutionIfExists(
        userId: string,
        executionId: string,
        capabilities: AiRuntimeCapabilitySnapshot,
    ): Promise<AiExecution | undefined> {
        const { data, error } = await this.db
            .from('ai_runtime_executions')
            .select('*')
            .eq('id', executionId)
            .eq('user_id', userId)
            .maybeSingle()
        if (error) throw new Error(error.message)
        return data ? this.mapExecution(data, capabilities) : undefined
    }

    async resolveSession(params: {
        userId: string
        connection: AiRuntimeConnection
        request: AiExecutionRequest
    }): Promise<AiExecutionSessionBinding> {
        if (params.request.metadata?.restartProviderSession === true) {
            if (params.request.sessionBindingId) {
                throw new Error(
                    'Provider session restart cannot target an explicit session binding',
                )
            }
            const memexThreadId =
                typeof params.request.metadata.memexThreadId === 'string'
                    ? params.request.metadata.memexThreadId
                    : undefined
            if (!memexThreadId) {
                throw new Error(
                    'Provider session restart requires a Memex thread ID',
                )
            }
            const restartFromExecutionId =
                typeof params.request.metadata.restartFromExecutionId ===
                'string'
                    ? params.request.metadata.restartFromExecutionId
                    : undefined
            return this.restartThreadSession(
                params,
                memexThreadId,
                restartFromExecutionId,
            )
        }

        if (params.request.sessionBindingId) {
            const session = await this.getSession(
                params.userId,
                params.request.sessionBindingId,
                params.connection.capabilities,
            )
            if (session.connectionId !== params.connection.id) {
                throw new Error('Session is pinned to a different connection')
            }
            return session
        }

        const memexThreadId =
            typeof params.request.metadata?.memexThreadId === 'string'
                ? params.request.metadata.memexThreadId
                : undefined
        if (memexThreadId) {
            const { data, error } = await this.db
                .from('ai_runtime_sessions')
                .select('*')
                .eq('user_id', params.userId)
                .eq('memex_thread_id', memexThreadId)
                .maybeSingle()
            if (error) throw new Error(error.message)
            if (data) {
                // The chat moved to another provider: its session starts
                // anew there and gets the earlier turns as text.
                if (String(data.connection_id) !== params.connection.id) {
                    return this.restartThreadSession(params, memexThreadId)
                }
                return this.mapSession(data, params.connection)
            }
        }
        return this.createSession(params)
    }

    private async restartThreadSession(
        params: {
            userId: string
            connection: AiRuntimeConnection
            request: AiExecutionRequest
        },
        memexThreadId: string,
        restartFromExecutionId?: string,
    ): Promise<AiExecutionSessionBinding> {
        const { data, error } = await this.db.rpc(
            'restart_ai_runtime_session',
            {
                p_user_id: params.userId,
                p_connection_id: params.connection.id,
                p_memex_thread_id: memexThreadId,
                p_task_kind: params.request.taskKind,
                p_state_mode: params.connection.capabilities.sessionStateMode,
                p_runtime_version:
                    params.connection.capabilities.runtimeVersion,
                p_adapter_version:
                    params.connection.capabilities.adapterVersion,
                p_capability_snapshot: params.connection.capabilities,
                p_restart_from_execution_id: restartFromExecutionId ?? null,
            },
        )
        const sessionId = String(requiredData(data, error))
        return this.getSession(
            params.userId,
            sessionId,
            params.connection.capabilities,
        )
    }

    async getThreadSessionConnectionId(
        userId: string,
        memexThreadId: string,
    ): Promise<string | undefined> {
        const { data, error } = await this.db
            .from('ai_runtime_sessions')
            .select('connection_id')
            .eq('user_id', userId)
            .eq('memex_thread_id', memexThreadId)
            .maybeSingle()
        if (error) throw new Error(error.message)
        return data ? String(data.connection_id) : undefined
    }

    /**
     * The chat's saved user and assistant turns as text, oldest first, up to
     * but not including `beforeMessageId` when given.
     */
    async listConversationTurns(params: {
        userId: string
        memexThreadId: string
        beforeMessageId?: string
    }): Promise<AiExecutionConversationTurn[]> {
        const turns: AiExecutionConversationTurn[] = []
        let offset = 0
        while (true) {
            const { data, error } = await this.db
                .from('chat_thread_messages')
                .select('id, role, content, visibility')
                .eq('thread_id', params.memexThreadId)
                .eq('user_id', params.userId)
                .in('role', ['user', 'assistant'])
                .eq('is_draft', false)
                .order('created_at', { ascending: true })
                .order('sequence', { ascending: true })
                .range(offset, offset + HISTORY_PAGE_SIZE - 1)
            const rows = requiredData(data, error)
            for (const row of rows) {
                if (
                    params.beforeMessageId &&
                    row.id === params.beforeMessageId
                ) {
                    return turns
                }
                if ((row.visibility ?? 'conversation') !== 'conversation')
                    continue
                const text = getConversationTurnText(row.content)
                if (text)
                    turns.push({ role: row.role as 'user' | 'assistant', text })
            }
            if (rows.length === 0) break
            offset += rows.length
        }
        if (params.beforeMessageId) {
            throw new Error(
                'Conversation restart target is not a saved message',
            )
        }
        return turns
    }

    async getSession(
        userId: string,
        sessionId: string,
        capabilities: AiRuntimeCapabilitySnapshot,
    ): Promise<AiExecutionSessionBinding> {
        const { data, error } = await this.db
            .from('ai_runtime_sessions')
            .select('*')
            .eq('id', sessionId)
            .eq('user_id', userId)
            .single()
        return this.mapSession(requiredData(data, error), {
            capabilities,
        } as AiRuntimeConnection)
    }

    async getRecentConnectionCheckpoints(params: {
        userId: string
        connectionId: string
        updatedAfter: string
        limit?: number
    }): Promise<
        Array<{
            sessionId: string
            checkpoint: {
                objectPath: string
                generation: number
                checksum?: string
            }
        }>
    > {
        const { data, error } = await this.db
            .from('ai_runtime_sessions')
            .select(
                'id, state_bundle_path, state_bundle_checksum, state_generation',
            )
            .eq('user_id', params.userId)
            .eq('connection_id', params.connectionId)
            .eq('status', 'ready')
            .not('state_bundle_path', 'is', null)
            .gt('updated_at', params.updatedAfter)
            .order('updated_at', { ascending: false })
            .limit(params.limit ?? 5)
        return requiredData(data, error).flatMap((row) => {
            if (!row.state_bundle_path) return []
            return [
                {
                    sessionId: row.id,
                    checkpoint: {
                        objectPath: row.state_bundle_path,
                        generation: row.state_generation,
                        ...(row.state_bundle_checksum
                            ? { checksum: row.state_bundle_checksum }
                            : {}),
                    },
                },
            ]
        })
    }

    async createExecution(params: {
        request: AiExecutionRequest
        connection: AiRuntimeConnection
        session: AiExecutionSessionBinding
    }): Promise<AiExecution> {
        const now = new Date().toISOString()
        const { data, error } = await this.db
            .from('ai_runtime_executions')
            .insert({
                id: params.request.executionId,
                user_id: params.request.userId,
                connection_id: params.connection.id,
                session_id: params.session.id,
                task_kind: params.request.taskKind,
                status: 'queued',
                expected_state_generation:
                    params.request.expectedStateGeneration ??
                    params.session.stateGeneration,
                // Audit/input snapshot only. Durable thread source context must
                // come from content relationships, never this request payload.
                input: params.request,
                policy_snapshot: {
                    toolPolicy: params.request.toolPolicy,
                    mcpPolicy: params.request.mcpPolicy,
                },
                runtime_version: params.connection.capabilities.runtimeVersion,
                adapter_version: params.connection.capabilities.adapterVersion,
            })
            .select('*')
            .single()
        const execution = this.mapExecution(
            requiredData(data, error),
            params.connection.capabilities,
        )
        return { ...execution, createdAt: execution.createdAt || now }
    }

    async getExecution(
        userId: string,
        executionId: string,
        options: { includeLastEventSequence?: boolean } = {},
    ): Promise<AiExecution> {
        const { data, error } = await this.db
            .from('ai_runtime_executions')
            .select('*, ai_runtime_connections(capabilities)')
            .eq('id', executionId)
            .eq('user_id', userId)
            .single()
        const row = requiredData(data, error)
        const connection = row.ai_runtime_connections as DatabaseRow | undefined
        const execution = this.mapExecution(
            row,
            (connection?.capabilities ?? {}) as AiRuntimeCapabilitySnapshot,
        )
        if (options.includeLastEventSequence === false) return execution
        const { data: latestEvent, error: latestEventError } = await this.db
            .from('ai_runtime_events')
            .select('sequence')
            .eq('execution_id', executionId)
            .eq('user_id', userId)
            .order('sequence', { ascending: false })
            .limit(1)
            .maybeSingle()
        if (latestEventError) throw new Error(latestEventError.message)
        return {
            ...execution,
            lastEventSequence: Number(latestEvent?.sequence ?? 0),
        }
    }

    async updateExecution(params: {
        userId: string
        executionId: string
        status: AiExecutionStatus
        expectedStatuses?: AiExecutionStatus[]
        error?: AiExecution['error']
        result?: AiExecution['result']
    }): Promise<void> {
        const terminal = [
            'completed',
            'failed',
            'cancelled',
            'interrupted',
            'outcome_unknown',
        ].includes(params.status)
        const update = this.db
            .from('ai_runtime_executions')
            .update({
                status: params.status,
                error: params.error,
                result: params.result,
                started_at:
                    params.status === 'running'
                        ? new Date().toISOString()
                        : undefined,
                completed_at: terminal ? new Date().toISOString() : undefined,
            })
            .eq('id', params.executionId)
            .eq('user_id', params.userId)
            .neq('status', 'interrupted')
        if (params.expectedStatuses) {
            const { data, error } = await update
                .in('status', params.expectedStatuses)
                .select('id')
                .maybeSingle()
            if (error) throw new Error(error.message)
            if (!data) throw new Error('Execution status changed')
            return
        }
        const { error } = await update
        if (error) throw new Error(error.message)
    }

    async startExecutionAttempt(params: {
        userId: string
        connectionId: string
        sessionId: string
        executionId: string
        expectedGeneration: number
        leaseToken: string
    }): Promise<AiRuntimeEncryptedConnectionCredential> {
        const { data, error } = await this.db
            .rpc('start_ai_runtime_execution_attempt', {
                p_user_id: params.userId,
                p_connection_id: params.connectionId,
                p_session_id: params.sessionId,
                p_execution_id: params.executionId,
                p_expected_generation: params.expectedGeneration,
                p_lease_token: params.leaseToken,
            })
            .single<DatabaseRow>()
        return this.mapEncryptedConnectionCredential(requiredData(data, error))
    }

    async commitCheckpoint(params: {
        sessionId: string
        executionId: string
        expectedGeneration: number
        leaseToken: string
        nativeSessionId?: string
        stateBundlePath?: string
        stateBundleChecksum?: string
        lastSequence: number
    }): Promise<void> {
        const { error } = await this.db.rpc(
            'commit_ai_runtime_session_checkpoint',
            {
                p_session_id: params.sessionId,
                p_execution_id: params.executionId,
                p_expected_generation: params.expectedGeneration,
                p_lease_token: params.leaseToken,
                p_provider_session_id: params.nativeSessionId,
                p_state_bundle_path: params.stateBundlePath,
                p_state_bundle_checksum: params.stateBundleChecksum,
                p_last_committed_sequence: params.lastSequence,
                p_status: 'ready',
            },
        )
        if (error) throw new Error(error.message)
    }

    async releaseSessionLease(params: {
        sessionId: string
        executionId: string
        leaseToken: string
    }): Promise<void> {
        const { error } = await this.db
            .from('ai_runtime_sessions')
            .update({
                lease_token: null,
                lease_execution_id: null,
                lease_expires_at: null,
                status: 'ready',
            })
            .eq('id', params.sessionId)
            .eq('lease_execution_id', params.executionId)
            .eq('lease_token', params.leaseToken)
        if (error) throw new Error(error.message)
    }

    async getTaskPreference(params: {
        userId: string
        taskKind: AiExecutionRequest['taskKind']
    }): Promise<AiRuntimeTaskPreference | null> {
        const { data, error } = await this.db
            .from('ai_runtime_task_preferences')
            .select('*')
            .eq('user_id', params.userId)
            .eq('task_kind', params.taskKind)
            .maybeSingle()
        if (error) throw new Error(error.message)
        if (!data) return null
        return this.mapTaskPreference(data)
    }

    private mapTaskPreference(data: DatabaseRow): AiRuntimeTaskPreference {
        return {
            taskKind: data.task_kind as AiExecutionRequest['taskKind'],
            connectionId:
                typeof data.connection_id === 'string'
                    ? data.connection_id
                    : null,
            modelId:
                typeof data.model_id === 'string' && data.model_id.trim()
                    ? data.model_id
                    : null,
            betaEnabled: data.beta_enabled === true,
            updatedAt: timestamp(data.updated_at),
        }
    }

    async putTaskPreference(params: {
        userId: string
        taskKind: AiExecutionRequest['taskKind']
        connectionId: string | null
        modelId?: string | null
        betaEnabled: boolean
    }): Promise<{
        taskKind: AiExecutionRequest['taskKind']
        connectionId: string | null
        modelId: string | null
        betaEnabled: boolean
        updatedAt: string
    }> {
        if (params.connectionId) {
            await this.getConnection(params.userId, params.connectionId)
        }
        const existingPreference =
            params.modelId === undefined
                ? await this.getTaskPreference({
                      userId: params.userId,
                      taskKind: params.taskKind,
                  })
                : null
        const { data, error } = await this.db
            .from('ai_runtime_task_preferences')
            .upsert(
                {
                    user_id: params.userId,
                    task_kind: params.taskKind,
                    connection_id: params.connectionId,
                    model_id:
                        params.modelId !== undefined
                            ? params.modelId
                            : (existingPreference?.modelId ?? null),
                    beta_enabled: params.betaEnabled,
                },
                { onConflict: 'user_id,task_kind' },
            )
            .select('*')
            .single()
        const row = requiredData(data, error)
        return {
            taskKind: row.task_kind as AiExecutionRequest['taskKind'],
            connectionId:
                typeof row.connection_id === 'string'
                    ? row.connection_id
                    : null,
            modelId:
                typeof row.model_id === 'string' && row.model_id.trim()
                    ? row.model_id
                    : null,
            betaEnabled: row.beta_enabled === true,
            updatedAt: timestamp(row.updated_at),
        }
    }

    async deleteTaskPreference(params: {
        userId: string
        taskKind: AiExecutionRequest['taskKind']
    }): Promise<void> {
        const { error } = await this.db
            .from('ai_runtime_task_preferences')
            .delete()
            .eq('user_id', params.userId)
            .eq('task_kind', params.taskKind)
        if (error) throw new Error(error.message)
    }

    async listEvents(
        userId: string,
        executionId: string,
        after: number,
    ): Promise<AiExecutionEvent[]> {
        const events: AiExecutionEvent[] = []
        let cursor = after
        while (true) {
            const { data, error } = await this.db
                .from('ai_runtime_events')
                .select('*')
                .eq('execution_id', executionId)
                .eq('user_id', userId)
                .gt('sequence', cursor)
                .order('sequence')
                .limit(HISTORY_PAGE_SIZE)
            const rows = requiredData(data, error)
            for (const row of rows) {
                const event = this.mapEvent(row)
                events.push(event)
                cursor = event.sequence
            }
            if (rows.length === 0) return events
        }
    }

    async hasTerminalEventThrough(params: {
        userId: string
        executionId: string
        sequence: number
    }): Promise<boolean> {
        const { data, error } = await this.db
            .from('ai_runtime_events')
            .select('sequence')
            .eq('execution_id', params.executionId)
            .eq('user_id', params.userId)
            .lte('sequence', params.sequence)
            .in('event_type', ['completed', 'error'])
            .limit(1)
        return requiredData(data, error).length > 0
    }

    async appendEvent(params: {
        execution: AiExecution
        payload: AiExecutionEventPayload
        providerEventId?: string
    }): Promise<AiExecutionEvent> {
        const { type, ...payload } = params.payload
        const { data, error } = await this.db.rpc('append_ai_runtime_event', {
            p_execution_id: params.execution.id,
            p_user_id: params.execution.userId,
            p_provider: params.execution.provider,
            p_event_type: type,
            p_payload: payload,
            p_provider_event_id: params.providerEventId,
            p_schema_version: 1,
        })
        return this.mapEvent(requiredData(data, error))
    }

    async createApproval(params: {
        execution: AiExecution
        sessionGeneration: number
        approval: Extract<
            AiExecutionEventPayload,
            { type: 'approval_requested' }
        >['approval']
    }): Promise<void> {
        const nativeRequestId = params.approval.metadata?.nativeRequestId
        const { error } = await this.db.from('ai_runtime_approvals').upsert(
            {
                id: params.approval.id,
                execution_id: params.execution.id,
                user_id: params.execution.userId,
                tool_call_id: params.approval.toolCallId ?? params.approval.id,
                provider_correlation_id:
                    typeof nativeRequestId === 'string'
                        ? nativeRequestId
                        : undefined,
                session_generation: params.sessionGeneration,
                policy_snapshot: params.execution.request.toolPolicy,
                request: params.approval,
                status: 'pending',
                expires_at: params.approval.expiresAt,
            },
            { onConflict: 'id' },
        )
        if (error) throw new Error(error.message)
    }

    async decideApproval(params: {
        executionId: string
        userId: string
        decision: import('../types').AiExecutionApprovalDecision
    }): Promise<void> {
        const { error } = await this.db
            .from('ai_runtime_approvals')
            .update({
                status:
                    params.decision.decision === 'approved'
                        ? 'approved'
                        : 'rejected',
                decision: params.decision,
                decided_at: params.decision.decidedAt,
            })
            .eq('id', params.decision.approvalId)
            .eq('execution_id', params.executionId)
            .eq('user_id', params.userId)
        if (error) throw new Error(error.message)
    }

    async createArtifact(params: {
        execution: AiExecution
        artifact: Extract<
            AiExecutionEventPayload,
            { type: 'artifact_created' }
        >['artifact']
    }): Promise<void> {
        const { error } = await this.db.from('ai_runtime_artifacts').upsert({
            id: params.artifact.id,
            execution_id: params.execution.id,
            user_id: params.execution.userId,
            title: params.artifact.title,
            artifact_type: params.artifact.type,
            payload: params.artifact,
            storage_path: params.artifact.storageObjectId,
        })
        if (error) throw new Error(error.message)
    }

    async issueMcpToken(params: {
        execution: AiExecution
        scopes: string[]
        ttlMs?: number
    }): Promise<string> {
        const token = `memex_run_${randomBytes(32).toString('base64url')}`
        const tokenHash = createHash('sha256').update(token).digest('base64url')
        const { error } = await this.db.from('ai_runtime_mcp_tokens').insert({
            token_hash: tokenHash,
            execution_id: params.execution.id,
            user_id: params.execution.userId,
            scopes: params.scopes,
            expires_at: new Date(
                Date.now() + (params.ttlMs ?? 60 * 60_000),
            ).toISOString(),
        })
        if (error) throw new Error(error.message)
        return token
    }

    async revokeMcpTokens(executionId: string): Promise<void> {
        const { error } = await this.db
            .from('ai_runtime_mcp_tokens')
            .update({ revoked_at: new Date().toISOString() })
            .eq('execution_id', executionId)
            .is('revoked_at', null)
        if (error) throw new Error(error.message)
    }

    async persistChatExecution(params: {
        execution: AiExecution
        session: AiExecutionSessionBinding
        assistantText: string
        /** Reasoning the provider exposed while answering, stored with the answer. */
        reasoningText?: string
        result?: AiExecutionResult
        committedStateGeneration: number
        nativeSessionId?: string
        persistencePhase: 'initial' | 'final'
        sourceEffects?: AiExecutionStateChanges
    }): Promise<void> {
        const threadId = params.session.memexThreadId
        const persistenceOwner =
            params.execution.request.metadata?.persistenceOwner
        if (
            (params.execution.taskKind !== 'chat' &&
                params.execution.taskKind !== 'voice_rewrite') ||
            !threadId ||
            persistenceOwner === 'agent_runner'
        ) {
            return
        }
        const { data: currentSession, error: sessionError } = await this.db
            .from('ai_runtime_sessions')
            .select('id')
            .eq('id', params.session.id)
            .eq('user_id', params.execution.userId)
            .eq('memex_thread_id', threadId)
            .neq('status', 'closed')
            .maybeSingle()
        if (sessionError) throw new Error(sessionError.message)
        if (!currentSession) return

        // Answers must be restorable while reference indexing is still pending.
        if (params.persistencePhase === 'final') {
            if (
                !(await this.persistChatExecutionMessages({
                    ...params,
                    threadId,
                }))
            ) {
                return
            }
        }

        if (params.persistencePhase === 'final') {
            await this.finalizeProviderChatRelationships({
                userId: params.execution.userId,
                threadId,
                candidateRootIds: [
                    ...(params.sourceEffects?.contentEntityIds ?? []),
                    ...params.execution.request.sourcePackets.flatMap(
                        (source) => {
                            const rootId = source.metadata?.rootContentEntityId
                            return typeof rootId === 'string' ? [rootId] : []
                        },
                    ),
                    ...(params.result?.citations ?? []).flatMap((citation) => {
                        const rootId = citation.metadata?.rootContentEntityId
                        return typeof rootId === 'string' ? [rootId] : []
                    }),
                ],
            })
        }
        const { data: existing, error: readError } = await this.db
            .from('content_entities')
            .select('metadata, created_at')
            .eq('id', threadId)
            .eq('user_id', params.execution.userId)
            .eq('type', 'chatThread')
            .maybeSingle()
        if (readError) throw new Error(readError.message)
        if (params.persistencePhase === 'final' && !existing) {
            throw new Error(
                'Provider chat thread is not owned by the execution user',
            )
        }
        const metadata = getRecord(existing?.metadata)
        const agentState = getRecord(metadata.agent_state)
        const revision = Number(agentState.revision ?? 0)
        const createdAt = timestamp(existing?.created_at)
        const nextMetadata = {
            ...metadata,
            title:
                typeof metadata.title === 'string'
                    ? metadata.title
                    : typeof params.execution.request.metadata?.title ===
                        'string'
                      ? params.execution.request.metadata.title
                      : (getChatThreadTitleFromInput(
                            params.execution.request.input,
                        ) ?? 'AI chat'),
            agent_state: {
                ...agentState,
                provider_runtime: {
                    provider: params.execution.provider,
                    connection_id: params.execution.connectionId,
                    session_binding_id: params.session.id,
                    native_session_id: params.nativeSessionId,
                    state_generation: params.committedStateGeneration,
                    conversation_revision:
                        params.session.conversationRevision ?? 0,
                    runtime_version: params.session.runtimeVersion,
                    adapter_version: params.session.adapterVersion,
                },
            },
        }
        const idempotencyKey = `provider-runtime:${params.execution.id}:${params.persistencePhase}`
        const { data: statePersisted, error: stateError } = await this.db.rpc(
            'persist_ai_runtime_chat_state',
            {
                p_session_id: params.session.id,
                p_execution_id: params.execution.id,
                p_thread_id: threadId,
                p_metadata: nextMetadata,
                p_expected_revision: revision,
                p_created_at: createdAt,
                p_idempotency_key: idempotencyKey,
                p_user_id: params.execution.userId,
                p_execution_state: null,
                p_delete_execution: false,
            },
        )
        if (stateError) throw new Error(stateError.message)
        if (!statePersisted) return

        if (params.persistencePhase === 'initial') {
            await this.persistChatExecutionMessages({ ...params, threadId })
        }
    }

    private async persistChatExecutionMessages(params: {
        execution: AiExecution
        session: AiExecutionSessionBinding
        threadId: string
        assistantText: string
        reasoningText?: string
        result?: AiExecutionResult
    }): Promise<boolean> {
        const { threadId } = params
        const inputText =
            params.execution.request.input.type === 'text'
                ? params.execution.request.input.text
                : JSON.stringify(params.execution.request.input.value)
        const storedExecutionEvents = await this.listEvents(
            params.execution.userId,
            params.execution.id,
            0,
        )
        const lastStoredEvent = storedExecutionEvents.at(-1)
        const hasStoredCompletion = storedExecutionEvents.some(
            (event) => event.type === 'completed',
        )
        const terminalEvents: AiExecutionEvent[] =
            params.result && !hasStoredCompletion
                ? [
                      {
                          version: 1,
                          id: `provider-completed:${params.execution.id}`,
                          executionId: params.execution.id,
                          sequence: (lastStoredEvent?.sequence ?? 0) + 1,
                          occurredAt: new Date().toISOString(),
                          provider: params.execution.provider,
                          type: 'completed',
                          result: params.result,
                      },
                  ]
                : []
        const eventMessages = [...storedExecutionEvents, ...terminalEvents]
            .map((event) => toAgentRunEvent(params.execution, event))
            .filter((event): event is AgentRunEvent => event != null)
            .map((event) => createAgentRunEventMessage(event, threadId))
        const initialReferenceIds = [
            ...new Set(
                params.execution.request.sourcePackets
                    .map((source) => source.metadata?.rootContentEntityId)
                    .filter((id): id is string => Boolean(id)),
            ),
        ]
        const citedReferenceIds = [
            ...new Set(
                (params.result?.citations ?? []).flatMap((citation) => {
                    const rootId = citation.metadata?.rootContentEntityId
                    return typeof rootId === 'string' ? [rootId] : []
                }),
            ),
        ]
        const citationRootByContentId = new Map<string, string>()
        for (const citation of params.result?.citations ?? []) {
            const citationId = citation.metadata?.contentEntityId
            const rootId = citation.metadata?.rootContentEntityId
            if (typeof citationId === 'string' && typeof rootId === 'string') {
                citationRootByContentId.set(citationId, rootId)
            }
        }
        const assistantEditorContent = params.assistantText.trim()
            ? (JSON.parse(
                  JSON.stringify({
                      type: 'doc',
                      content: convertMarkdownToEditorContent(
                          params.assistantText,
                          { referenceNodeFormat: 'storage' },
                      ).map((node) =>
                          applyCitationRootFallbacks(
                              node,
                              citationRootByContentId,
                          ),
                      ),
                  }),
              ) as ChatMessageJsonValue)
            : undefined
        const message = (
            role: 'user' | 'assistant',
            text: string,
            createdAtOffset: number,
            referenceContentEntityIds: string[],
            editorContent?: ChatMessageJsonValue,
            reasoningText?: string,
        ) => ({
            id: `${params.execution.id}:${role}`,
            role,
            type: 'text',
            createdAt: new Date(
                Date.parse(params.execution.createdAt) + createdAtOffset,
            ).toISOString(),
            threadId,
            resourceId: params.execution.userId,
            content: {
                format: 2,
                parts: [
                    ...(reasoningText?.trim()
                        ? [{ type: 'reasoning', text: reasoningText }]
                        : []),
                    { type: 'text', text },
                ],
                metadata: {
                    memex: {
                        llm_message: { role, content: text },
                        agent_run_id: params.execution.id,
                        visibility: 'conversation',
                        reference_content_entity_ids: referenceContentEntityIds,
                        ...(editorContent
                            ? { editor_content: editorContent }
                            : {}),
                    },
                },
            },
        })
        const { data: messagesPersisted, error: messagesError } =
            await this.db.rpc('persist_ai_runtime_chat_messages', {
                p_session_id: params.session.id,
                p_execution_id: params.execution.id,
                p_thread_id: threadId,
                p_messages: [
                    message('user', inputText, 0, initialReferenceIds),
                    ...eventMessages,
                    ...(params.assistantText.trim()
                        ? [
                              message(
                                  'assistant',
                                  params.assistantText,
                                  1,
                                  citedReferenceIds,
                                  assistantEditorContent,
                                  params.reasoningText,
                              ),
                          ]
                        : []),
                ],
                p_user_id: params.execution.userId,
            })
        if (messagesError) throw new Error(messagesError.message)
        return messagesPersisted === true
    }

    private async finalizeProviderChatRelationships(params: {
        userId: string
        threadId: string
        candidateRootIds: string[]
    }): Promise<void> {
        const { data: thread, error: threadError } = await this.db
            .from('content_entities')
            .select('id')
            .eq('id', params.threadId)
            .eq('user_id', params.userId)
            .eq('type', 'chatThread')
            .maybeSingle()
        if (threadError) throw new Error(threadError.message)
        if (!thread) {
            throw new Error(
                'Provider chat thread is not owned by the execution user',
            )
        }
        const rootIds = await this.getAuthorizedProviderChatRootIds(params)
        // Page history uses these links and must not wait for search indexing.
        if (rootIds.length > 0) {
            const { error } = await this.db
                .from('content_entities_relationships')
                .upsert(
                    rootIds.map((rootId) => ({
                        source_id: params.threadId,
                        target_id: rootId,
                        relationship_type: 'reference' as const,
                    })),
                    { onConflict: 'source_id,target_id,relationship_type' },
                )
            if (error) throw new Error(error.message)
        }
        // A passage the user asked about stays the chat's reference: link the
        // user's own selectors among the run's content.
        const selectorIds = await this.getOwnedProviderChatSelectorIds({
            userId: params.userId,
            candidateIds: params.candidateRootIds,
        })
        if (selectorIds.length > 0) {
            const { error } = await this.db
                .from('content_entities_relationships')
                .upsert(
                    selectorIds.map((selectorId) => ({
                        source_id: params.threadId,
                        target_id: selectorId,
                        relationship_type: 'selector' as const,
                    })),
                    { onConflict: 'source_id,target_id,relationship_type' },
                )
            if (error) throw new Error(error.message)
        }
    }

    private async getOwnedProviderChatSelectorIds(params: {
        userId: string
        candidateIds: string[]
    }): Promise<string[]> {
        const candidateIds = [
            ...new Set(params.candidateIds.map((id) => id.trim())),
        ].filter(Boolean)
        if (candidateIds.length === 0) return []
        const [selectorsResult, ownedResult] = await Promise.all([
            this.db
                .from('content_entities')
                .select('id')
                .eq('type', 'selector')
                .in('id', candidateIds),
            this.db
                .from('user_content_entities')
                .select('content_id')
                .eq('user_id', params.userId)
                .in('content_id', candidateIds),
        ])
        if (selectorsResult.error)
            throw new Error(selectorsResult.error.message)
        if (ownedResult.error) throw new Error(ownedResult.error.message)
        const ownedIds = new Set(
            (ownedResult.data ?? []).map((row) => row.content_id),
        )
        return (selectorsResult.data ?? []).flatMap((row) =>
            ownedIds.has(row.id) ? [row.id] : [],
        )
    }

    private async getAuthorizedProviderChatRootIds(params: {
        userId: string
        threadId: string
        candidateRootIds: string[]
    }): Promise<string[]> {
        const candidateRootIds = [
            ...new Set(
                params.candidateRootIds
                    .map((id) => id.trim())
                    .filter((id) => id && id !== params.threadId),
            ),
        ]
        if (candidateRootIds.length === 0) return []
        const [existingResult, ownedResult, sharesResult] = await Promise.all([
            this.db
                .from('content_entities')
                .select('id, user_id, type')
                .in('id', candidateRootIds),
            this.db
                .from('user_content_entities')
                .select('content_id')
                .eq('user_id', params.userId)
                .in('content_id', candidateRootIds),
            this.db
                .from('shared_resources')
                .select('id, resource_id, owner_user_id, access_mode')
                .eq('resource_type', 'library_entry')
                .in('resource_id', candidateRootIds),
        ])
        if (existingResult.error) throw new Error(existingResult.error.message)
        if (ownedResult.error) throw new Error(ownedResult.error.message)
        if (sharesResult.error) throw new Error(sharesResult.error.message)
        const shares = sharesResult.data ?? []
        const shareIds = shares.map((share) => share.id)
        const grantsResult = shareIds.length
            ? await this.db
                  .from('shared_resource_grants')
                  .select('shared_resource_id')
                  .eq('grantee_user_id', params.userId)
                  .is('revoked_at', null)
                  .in('shared_resource_id', shareIds)
            : { data: [], error: null }
        if (grantsResult.error) throw new Error(grantsResult.error.message)
        const eligibleRootRows = (existingResult.data ?? []).filter(
            (row) => row.type !== 'selector' && row.type !== 'annotation',
        )
        return filterAuthorizedChatRootIds({
            userId: params.userId,
            threadId: params.threadId,
            candidateRootIds,
            existingRootIds: eligibleRootRows.map((row) => row.id),
            ownedRootIds: [
                ...eligibleRootRows.flatMap((row) =>
                    row.user_id === params.userId ? [row.id] : [],
                ),
                ...(ownedResult.data ?? []).map((row) => row.content_id),
            ],
            sharedResources: shares.flatMap((share) =>
                share.resource_id
                    ? [
                          {
                              id: share.id,
                              resourceId: share.resource_id,
                              ownerUserId: share.owner_user_id,
                              accessMode: share.access_mode,
                          },
                      ]
                    : [],
            ),
            activeGrantedSharedResourceIds: (grantsResult.data ?? []).map(
                (grant) => grant.shared_resource_id,
            ),
        })
    }

    private mapEncryptedConnectionCredential(
        row: DatabaseRow,
    ): AiRuntimeEncryptedConnectionCredential {
        const metadata = row.runtime_metadata as AiRuntimeJsonObject | null
        const work = metadata?.subscriptionAuthWork
        return {
            connection: this.mapConnection(row),
            encryptedCredential: {
                ciphertext: String(row.credential_ciphertext),
                iv: String(row.credential_iv),
            },
            credentialVersion: Number(metadata?.credentialVersion ?? 0),
            credentialWorkId:
                work && typeof work === 'object' && !Array.isArray(work)
                    ? typeof work.id === 'string'
                        ? work.id
                        : undefined
                    : undefined,
            credentialPersistedAt:
                typeof metadata?.credentialPersistedAt === 'string'
                    ? metadata.credentialPersistedAt
                    : undefined,
        }
    }

    private mapConnection(row: DatabaseRow): AiRuntimeConnection {
        const capabilities = row.capabilities as AiRuntimeCapabilitySnapshot
        const runtimeMetadata =
            row.runtime_metadata as AiRuntimeJsonObject | null
        return {
            id: String(row.id),
            userId: String(row.user_id),
            provider: row.provider as AiRuntimeProvider,
            authMode: row.auth_mode as AiRuntimeConnection['authMode'],
            status: row.status as AiRuntimeConnection['status'],
            account: {
                providerAccountId:
                    typeof row.provider_account_id === 'string'
                        ? row.provider_account_id
                        : undefined,
                displayName:
                    typeof row.display_name === 'string'
                        ? row.display_name
                        : undefined,
            },
            credential: {
                id: String(row.id),
                encryptedSecretId: String(row.id),
                version: 1,
            },
            capabilities,
            createdAt: timestamp(row.created_at),
            updatedAt: timestamp(row.updated_at),
            validatedAt:
                typeof row.validated_at === 'string'
                    ? row.validated_at
                    : undefined,
            error:
                typeof row.last_error === 'object' && row.last_error
                    ? JSON.stringify(row.last_error)
                    : undefined,
            // Never expose credential leases or auth work stored alongside the public catalog.
            metadata: runtimeMetadata?.modelCatalog
                ? { modelCatalog: runtimeMetadata.modelCatalog }
                : undefined,
        }
    }

    private mapSession(
        row: DatabaseRow,
        connection: AiRuntimeConnection,
    ): AiExecutionSessionBinding {
        return {
            id: String(row.id),
            userId: String(row.user_id),
            connectionId: String(row.connection_id),
            memexThreadId:
                typeof row.memex_thread_id === 'string'
                    ? row.memex_thread_id
                    : undefined,
            taskKey: String(row.task_kind),
            provider: connection.provider ?? connection.capabilities.provider,
            providerAccountId: connection.account?.providerAccountId,
            nativeSessionId:
                typeof row.provider_session_id === 'string'
                    ? row.provider_session_id
                    : undefined,
            stateMode: row.state_mode as AiExecutionSessionBinding['stateMode'],
            stateGeneration: Number(row.state_generation ?? 0),
            workspaceId:
                typeof row.workspace_id === 'string'
                    ? row.workspace_id
                    : undefined,
            conversationRevision: Number(row.conversation_revision ?? 0),
            stateBundleId:
                typeof row.state_bundle_path === 'string'
                    ? row.state_bundle_path
                    : undefined,
            stateBundleChecksum:
                typeof row.state_bundle_checksum === 'string'
                    ? row.state_bundle_checksum
                    : undefined,
            runtimeVersion: String(row.runtime_version),
            adapterVersion: String(row.adapter_version),
            capabilities:
                (row.capability_snapshot as AiRuntimeCapabilitySnapshot) ??
                connection.capabilities,
            createdAt: timestamp(row.created_at),
            updatedAt: timestamp(row.updated_at),
        }
    }

    private mapExecution(
        row: DatabaseRow,
        capabilities: AiRuntimeCapabilitySnapshot,
    ): AiExecution {
        const request = row.input as AiExecutionRequest
        return {
            id: String(row.id),
            userId: String(row.user_id),
            connectionId: String(row.connection_id),
            sessionBindingId:
                typeof row.session_id === 'string' ? row.session_id : undefined,
            provider: capabilities.provider,
            taskKind: row.task_kind as AiExecution['taskKind'],
            status: row.status as AiExecutionStatus,
            request,
            capabilities,
            lastEventSequence: 0,
            result: row.result as AiExecution['result'],
            error: row.error as AiExecution['error'],
            createdAt: timestamp(row.created_at),
            startedAt:
                typeof row.started_at === 'string' ? row.started_at : undefined,
            finishedAt:
                typeof row.completed_at === 'string'
                    ? row.completed_at
                    : undefined,
            updatedAt: timestamp(row.updated_at),
        }
    }

    private mapEvent(row: DatabaseRow): AiExecutionEvent {
        return {
            version: 1,
            id: String(row.id ?? randomUUID()),
            executionId: String(row.execution_id),
            sequence: Number(row.sequence),
            occurredAt: timestamp(row.created_at),
            provider: row.provider as AiExecutionEvent['provider'],
            type: String(row.event_type),
            ...(row.payload as object),
        } as AiExecutionEvent
    }
}

function getConversationTurnText(content: unknown): string {
    const record = getRecord(content)
    const llmContent = getRecord(
        getRecord(getRecord(record.metadata).memex).llm_message,
    ).content
    if (typeof llmContent === 'string' && llmContent.trim()) {
        return llmContent.trim()
    }
    const parts = Array.isArray(record.parts) ? record.parts : []
    return parts
        .map((part) => getRecord(part))
        .filter((part) => part.type === 'text' && typeof part.text === 'string')
        .map((part) => String(part.text))
        .join('\n')
        .trim()
}

function getRecord(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {}
}
