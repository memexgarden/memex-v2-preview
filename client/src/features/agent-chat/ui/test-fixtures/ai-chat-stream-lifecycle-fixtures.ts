import { createClient } from '@supabase/supabase-js'
import type {
    AiExecution,
    AiExecutionEvent,
    AiExecutionEventPayload,
    AiExecutionStartRequest,
    AiRuntimeConnection,
    AiRuntimeModel,
} from '@app/common/features/ai-runtime'
import {
    AIChatStorage,
    type AIChatRelationshipRow,
} from '@app/common/features/ai-chat/storage'
import {
    createChatThreadAgentState,
    type AIChatThreadSaveInput,
} from '@app/common/features/ai-chat/types'
import { CHAT_THREAD_MESSAGE_SCHEMA_VERSION } from '@app/common/features/ai-chat/utils/chat-thread-messages'
import {
    LANDING_DEMO_ACCOUNT_EMAIL,
    LOCAL_LANDING_DEMO_OWNER_USER_ID,
} from '@app/common/features/demo-mode/types'
import type {
    ChatThreadEntity,
    ContentEntity,
} from '@app/common/features/page-interactions/types'
import {
    SETTINGS_CONFIG,
    type UserDoc,
    type UserSettings,
} from '@app/common/features/users/types'
import type {
    CommonDatabase,
    CommonDatabaseClient,
} from '@app/common/storage/database-client-types'
import { TestCloudFunctionsService } from '@/features/cloud-functions/services/test'
import { ThreadPersistencePlugin } from '../../background/thread-persistence-plugin'
import {
    STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID,
    steveJobsDConferenceLocalhostAssistantContent,
    steveJobsDConferenceLocalhostUserMessage,
    steveJobsDConferenceLocalhostYoutubeEntity,
} from './steve-jobs-d-conference-localhost-copy'

export type Deferred<T> = ReturnType<typeof Promise.withResolvers<T>>

export interface CallQueue<T> {
    readonly items: T[]
    push: (item: T) => void
    next: () => Promise<T>
}

export function createCallQueue<T>(): CallQueue<T> {
    const items: T[] = []
    let cursor = 0
    let waiter: ((item: T) => void) | undefined
    return {
        items,
        push(item) {
            items.push(item)
            if (!waiter) return
            const wake = waiter
            waiter = undefined
            cursor += 1
            wake(item)
        },
        next() {
            if (cursor < items.length) {
                const existing = items[cursor]
                cursor += 1
                return Promise.resolve(existing)
            }
            const { promise, resolve } = Promise.withResolvers<T>()
            waiter = resolve
            return promise
        },
    }
}

export function createWebExtensionRpcStream<T>(
    iterator: AsyncIterator<T>,
): AsyncIterable<T> {
    return {
        [Symbol.asyncIterator]: () => ({
            next: () => iterator.next(),
            return: (value?: unknown) =>
                iterator.return
                    ? iterator.return(value)
                    : Promise.resolve({
                          value: undefined,
                          done: true as const,
                      }),
        }),
    }
}

// Real captured provider IDs and commentary from
// server/services/railway/provider-runtime/src/execution/__fixtures__/citation-repair-capture.json
// and codex-commentary-web-search-capture.json.
export const PROVIDER_CONNECTION_ID = '6355afcd-9a8f-4c6b-b346-57ce4c2a7f36'
export const CAPTURED_SESSION_BINDING_ID =
    '5572ff5e-bc60-4be0-bc86-ffd1e3feebb2'
export const CAPTURED_EXECUTION_IDS = [
    '3bc0bac7-ff27-421b-8e87-7e9e81bcaa25',
    '01a257e6-740d-7ef3-8e6e-7551897a053a',
] as const
export const CAPTURED_MESSAGE_ID_A =
    'msg_044b962895c0fa29016b188ceca53487d28fdb77e3943a7210'
export const CAPTURED_MESSAGE_ID_B =
    'msg_044b962895c0fa29016b188cf1851487d2aa18c1df5c18197a'
export const CAPTURED_REASONING_TEXT =
    'I’ll check which RFC currently defines HTTP 202 Accepted.'
export const PROVIDER_MODEL_ID = 'gpt-6.1-terra'
export const STEVE_JOBS_PARTIAL_BULLET =
    steveJobsDConferenceLocalhostAssistantContent.split('\n')[0] ?? ''
export const STEVE_JOBS_SECOND_BULLET =
    steveJobsDConferenceLocalhostAssistantContent.split('\n')[1] ?? ''

const LOCAL_TEST_API_URL = 'http://127.0.0.1:54321'
let persistenceClientSeq = 0

export const DEMO_USER: UserDoc = {
    id: LOCAL_LANDING_DEMO_OWNER_USER_ID,
    created_at: 0,
    updated_at: 0,
    email: LANDING_DEMO_ACCOUNT_EMAIL,
    name: 'Memex Landing Demo',
    picture: null,
    featurebaseJwtToken: '',
}

const PROVIDER_CAPABILITIES: AiRuntimeConnection['capabilities'] = {
    version: 1,
    provider: 'codex',
    runtimeVersion: '0.159.0',
    adapterVersion: '1.0.0',
    capturedAt: '2026-12-09T00:04:10.000Z',
    supportedAuthModes: ['subscription'],
    sessionStateMode: 'provider_hosted',
    supportsSessionResume: true,
    supportsSteering: true,
    cancellationMode: 'immediate',
    approvalMode: 'native_resume',
    supportsMcp: true,
    supportsRemoteMcp: true,
    supportsLocalMcp: false,
    supportsNativeWeb: true,
    supportsShell: false,
    supportsFilesystem: false,
    supportsStructuredOutput: true,
}

export const PROVIDER_CONNECTION: AiRuntimeConnection = {
    id: PROVIDER_CONNECTION_ID,
    userId: LOCAL_LANDING_DEMO_OWNER_USER_ID,
    provider: 'codex',
    authMode: 'subscription',
    status: 'connected',
    account: {
        email: LANDING_DEMO_ACCOUNT_EMAIL,
        displayName: 'Memex Landing Demo',
    },
    capabilities: PROVIDER_CAPABILITIES,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
}

export const PROVIDER_MODEL: AiRuntimeModel = {
    id: PROVIDER_MODEL_ID,
    name: PROVIDER_MODEL_ID,
    provider: 'codex',
    isDefault: true,
    supportsThinking: true,
}

export function buildProviderRuntimeSettings(
    defaultSettings: UserSettings,
): UserSettings {
    return {
        ...defaultSettings,
        aiChat: {
            ...SETTINGS_CONFIG.aiChat,
            ...defaultSettings.aiChat,
            config: {
                ...SETTINGS_CONFIG.aiChat.config,
                ...defaultSettings.aiChat.config,
                selectedModelSource: {
                    type: 'provider_runtime',
                    connectionId: PROVIDER_CONNECTION_ID,
                },
                aiProviderConnections: [
                    {
                        id: PROVIDER_CONNECTION_ID,
                        provider: 'codex',
                        authMode: 'subscription',
                        status: 'connected',
                    },
                ],
                providerRuntime: {
                    connectionId: PROVIDER_CONNECTION_ID,
                    connections: {
                        [PROVIDER_CONNECTION_ID]: {
                            provider: 'codex',
                            selectedModelId: PROVIDER_MODEL_ID,
                            availableModels: [PROVIDER_MODEL],
                            modelsUpdatedAt:
                                steveJobsDConferenceLocalhostYoutubeEntity.updated_at,
                        },
                    },
                },
            },
        },
    }
}

export function buildExecution(
    request: AiExecutionStartRequest,
    actualExecutionId: string,
): AiExecution {
    const now = '2026-01-01T00:00:00.000Z'
    return {
        id: actualExecutionId,
        userId: request.userId,
        connectionId: request.connectionId ?? PROVIDER_CONNECTION_ID,
        provider: 'codex',
        taskKind: request.taskKind,
        status: 'running',
        request: {
            ...request,
            connectionId: request.connectionId ?? PROVIDER_CONNECTION_ID,
        },
        capabilities: PROVIDER_CAPABILITIES,
        lastEventSequence: 0,
        createdAt: now,
        startedAt: now,
        updatedAt: now,
    }
}

export function makeExecutionEvent(
    executionId: string,
    sequence: number,
    payload:
        | Extract<AiExecutionEventPayload, { type: 'reasoning_delta' }>
        | Extract<AiExecutionEventPayload, { type: 'message_delta' }>
        | Extract<AiExecutionEventPayload, { type: 'message_completed' }>
        | Extract<AiExecutionEventPayload, { type: 'error' }>,
): AiExecutionEvent {
    return {
        ...payload,
        version: 1,
        id: `${executionId}:event:${sequence}`,
        executionId,
        sequence,
        occurredAt: '2026-01-01T00:00:01.000Z',
        provider: 'codex',
    }
}

export function buildPersistedSteveJobsThread(): ChatThreadEntity {
    return {
        id: STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID,
        type: 'chatThread',
        user_id: LOCAL_LANDING_DEMO_OWNER_USER_ID,
        title: steveJobsDConferenceLocalhostYoutubeEntity.title,
        message_schema_version: CHAT_THREAD_MESSAGE_SCHEMA_VERSION,
        messages: [
            {
                id: `${STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID}:user:1`,
                role: 'user',
                type: 'text',
                createdAt: '2026-01-01T00:00:00.000Z',
                content: {
                    format: 2,
                    parts: [
                        { type: 'text', text: 'summarize the first 3min:' },
                    ],
                    metadata: {
                        memex: {
                            legacy_message_id: 1,
                            editor_content:
                                steveJobsDConferenceLocalhostUserMessage.content,
                            reference_content_entity_ids: [
                                steveJobsDConferenceLocalhostYoutubeEntity.id,
                            ],
                        },
                    },
                },
            },
            {
                id: `${STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID}:assistant:2`,
                role: 'assistant',
                type: 'text',
                createdAt: '2026-01-01T00:00:05.000Z',
                content: {
                    format: 2,
                    parts: [
                        {
                            type: 'text',
                            text: steveJobsDConferenceLocalhostAssistantContent,
                        },
                    ],
                    metadata: { memex: { legacy_message_id: 2 } },
                },
            },
        ],
        agent_state: {
            ...createChatThreadAgentState(1),
            provider_runtime: {
                provider: 'codex',
                connection_id: PROVIDER_CONNECTION_ID,
                session_binding_id: CAPTURED_SESSION_BINDING_ID,
                state_generation: 1,
                conversation_revision: 1,
                runtime_version: '0.159.0',
                adapter_version: '1.0.0',
            },
        },
        created_at: 1776704595881,
        updated_at: 1776704595881,
    }
}

class RecordingAIChatStorage extends AIChatStorage {
    readonly operations: string[] = []
    readonly relationships: AIChatRelationshipRow[] = []
    readonly persistStateEntered = Promise.withResolvers<void>()
    readonly persistStateGate = Promise.withResolvers<void>()

    override async resolveContentEntityId(id: string): Promise<string | null> {
        return id
    }
    override async getContentEntitiesByAnyIds(): Promise<ContentEntity[]> {
        return [steveJobsDConferenceLocalhostYoutubeEntity]
    }
    override async persistThreadState(): Promise<void> {
        this.persistStateEntered.resolve()
        await this.persistStateGate.promise
        this.operations.push('persistThreadState')
    }
    override async persistThreadMessages(): Promise<void> {
        this.operations.push('persistThreadMessages')
    }
    override async clearThreadRelationships(): Promise<void> {
        this.operations.push('clearThreadRelationships')
    }
    override async upsertSummarySelector(): Promise<void> {
        this.operations.push('upsertSummarySelector')
    }
    override async upsertUserContentEntityLink(): Promise<void> {
        this.operations.push('upsertUserContentEntityLink')
    }
    override async upsertRelationships(
        rows: AIChatRelationshipRow[],
    ): Promise<void> {
        this.relationships.push(...rows)
        this.operations.push('upsertRelationships')
    }
}

export function createRecordingThreadPersistence() {
    const db: CommonDatabaseClient = createClient<CommonDatabase>(
        LOCAL_TEST_API_URL,
        'local-anon-key',
        {
            auth: {
                persistSession: false,
                autoRefreshToken: false,
                detectSessionInUrl: false,
                storageKey: `chat-persistence-${++persistenceClientSeq}`,
            },
            global: {
                fetch: () =>
                    Promise.reject(new Error('Unexpected network request')),
            },
        },
    )
    const storage = new RecordingAIChatStorage({
        storage: db,
    })
    const plugin = new ThreadPersistencePlugin({
        storage,
        getCurrentUserId: async () => LOCAL_LANDING_DEMO_OWNER_USER_ID,
        cloudFunctions: new TestCloudFunctionsService(),
        errorHandling: { captureError: () => {} },
    })
    const threadToSave: Omit<
        AIChatThreadSaveInput,
        'created_at' | 'updated_at'
    > = {
        ...buildPersistedSteveJobsThread(),
        referenceContentIds: [steveJobsDConferenceLocalhostYoutubeEntity.id],
    }
    return {
        plugin,
        threadToSave,
        persistStateEntered: storage.persistStateEntered,
        persistStateGate: storage.persistStateGate,
        operations: storage.operations,
        relationships: storage.relationships,
    }
}
