import { LogicWithRPC } from '@/features/web-extension-rpc/stateful-logic/logic'
import type {
    BackgroundModuleDeps,
    BackgroundModuleRemoteInterface,
} from '@/background-worker/common'
import type {
    AgentChatBackgroundEvent,
    AgentChatBackgroundRemoteInterface,
} from './types'
import type { AgentChatPreferencesStorage } from '../storage/agent-chat-preferences-storage'
import { ThreadPersistencePlugin } from './thread-persistence-plugin'
import type {
    AIChatThreadSaveInput,
    ProviderOwnedChatSourcePreparationInput,
    ProviderOwnedChatSourcePreparationOutput,
} from '@app/common/features/ai-chat/types'
import type {
    ChatThreadHistoryItem,
    ChatThreadQueryOptions,
} from '@app/common/features/ai-chat/storage/types'
import type { SaveContentOutput } from '@app/common/features/page-interactions/cloud-functions/types'
import type {
    ChatThreadEntity,
    ContentEntity,
} from '@app/common/features/page-interactions/types'
import { getContentIdForUrl } from '@app/common/features/page-interactions/utils'
import { getChatMessageText } from '@app/common/features/ai-chat/utils/chat-thread-messages'
import { extractStoredReferenceIds } from '@app/common/features/ai-chat/utils/reference-tokens'
import { getSelectedUnsavedReferences } from './unsaved-references'
import {
    hasSocialPostVideoAwaitingTranscript,
    isSocialPostContentType,
    needsRequiredMediaEnrichment,
} from '@app/common/features/page-interactions/utils/required-media-ready'
import { generateUUID } from '@app/common/utils/generate-uuid'

type AgentChatBackgroundDeps = BackgroundModuleDeps & {
    preferencesStorage: AgentChatPreferencesStorage
}

export class AgentChatBackground extends LogicWithRPC<
    AgentChatBackgroundDeps,
    Record<string, never>,
    AgentChatBackgroundEvent,
    AgentChatBackgroundRemoteInterface &
        BackgroundModuleRemoteInterface<AgentChatBackgroundEvent>,
    { threadPersistence: ThreadPersistencePlugin }
> {
    constructor(deps: AgentChatBackgroundDeps) {
        super({
            deps,
            initialState: {},
            plugins: {
                threadPersistence: () =>
                    new ThreadPersistencePlugin({
                        storage: deps.storage.aiChat,
                        getCurrentUserId: async () => {
                            const user =
                                await deps.services.auth.getCurrentUser()
                            if (!user) {
                                throw new Error('User is not authenticated')
                            }
                            return user.uid
                        },
                        cloudFunctions: deps.services.cloudFunctions,
                        errorHandling: deps.services.errorHandling,
                    }),
            },
        })
    }

    remoteInterface = {
        saveThread: this.saveThread.bind(this),
        getThreadEntity: this.getThreadEntity.bind(this),
        getThreadReferences: this.getThreadReferences.bind(this),
        getThread: this.getThread.bind(this),
        getThreads: this.getThreads,
        deleteThread: this.deleteThread.bind(this),
        isDebugAskAIEnabled: this.isDebugAskAIEnabled.bind(this),
        prepareProviderRuntimeReferences:
            this.prepareProviderRuntimeReferences.bind(this),
        events: this.events,
    }

    private async requireCurrentUserId(): Promise<string> {
        const user = await this.deps.services.auth.getCurrentUser()
        if (!user) {
            throw new Error('User is not authenticated')
        }
        return user.uid
    }

    async getThreadEntity(threadId: string) {
        const userId = await this.requireCurrentUserId()
        return this.deps.storage.aiChat.getThreadEntity(userId, threadId)
    }

    async getThreadReferences(threadId: string) {
        try {
            const userId = await this.requireCurrentUserId()
            return await this.deps.storage.aiChat.getThreadReferences(
                userId,
                threadId,
            )
        } catch {
            return null
        }
    }

    async getThread(threadId: string) {
        const userId = await this.requireCurrentUserId()
        const entities = await this.deps.storage.aiChat.getThread(
            userId,
            threadId,
        )
        if (!entities) return entities

        const thread = entities.find(
            (entity): entity is ChatThreadEntity =>
                entity.type === 'chatThread',
        )
        if (!thread) return entities

        const loadedEntityIds = new Set(entities.map((entity) => entity.id))
        const citationIds = [
            ...new Set(
                thread.messages
                    .filter((message) => message.role === 'assistant')
                    .flatMap((message) =>
                        extractStoredReferenceIds(getChatMessageText(message)),
                    ),
            ),
        ].filter((id) => !loadedEntityIds.has(id))
        if (citationIds.length === 0) return entities

        const citations =
            await this.deps.storage.aiChat.getContentEntitiesByAnyIds(
                userId,
                citationIds,
            )
        return [
            ...entities,
            ...citations.filter((entity) => !loadedEntityIds.has(entity.id)),
        ]
    }

    async isDebugAskAIEnabled(): Promise<boolean> {
        const value = await this.deps.preferencesStorage.readDebugAskAIFlag()
        return value === true || value === 'true'
    }

    async prepareProviderRuntimeReferences(
        input: ProviderOwnedChatSourcePreparationInput,
    ): Promise<ProviderOwnedChatSourcePreparationOutput> {
        const userId = await this.requireCurrentUserId()
        const startedAt = performance.now()
        const hydratedReferenceIdMap: Record<string, string> = {}
        const contentProcessingRequestIds = new Set<string>()
        const rootContentEntityIds = new Set(
            input.selectedContentIds.map((id) => id.trim()).filter(Boolean),
        )
        const resolvedSourcesByExternalId = new Map<string, ContentEntity>()
        const selectorContentEntityIds = new Set<string>()
        let hasEmittedTranscribingPostVideo = false
        const emitTranscribingPostVideo = () => {
            if (hasEmittedTranscribingPostVideo) {
                return
            }
            hasEmittedTranscribingPostVideo = true
            this.events.emitDetached({
                type: 'referencePreparationTranscribingPostVideo',
                preparationId: input.preparationId,
            })
        }

        await Promise.all(
            [...new Set(input.sourceUrls ?? [])].map(async (url) => {
                const externalId = getContentIdForUrl(url)
                let entity =
                    await this.deps.storage.pageInteractions.findContentInUserLibraryByExternalId(
                        externalId,
                        { user_id: userId, includeFullText: false },
                    )
                if (!entity) {
                    const result =
                        (await this.deps.services.cloudFunctions.callFunction(
                            'save-content-entity',
                            {
                                data: { url, external_id: externalId },
                                waitForFetch: true,
                                waitForRequiredMediaEnrichment: true,
                                waitForIndexing: false,
                            },
                        )) as SaveContentOutput
                    entity = result.entity ?? result.entities?.[0]
                    if (result.jobId?.trim()) {
                        contentProcessingRequestIds.add(result.jobId.trim())
                    }
                }
                if (!entity) {
                    throw new Error(
                        `Failed to prepare referenced URL ${url} before starting the provider`,
                    )
                }
                resolvedSourcesByExternalId.set(externalId, entity)
                rootContentEntityIds.add(entity.id)
            }),
        )

        for (const reference of getSelectedUnsavedReferences({
            references: input.unsavedReferences,
            selectedClientReferenceIds: input.selectedUnsavedReferenceIds,
        })) {
            if (!reference.entity) continue
            const entity = JSON.parse(
                JSON.stringify(reference.entity),
            ) as typeof reference.entity & Record<string, unknown>
            const targetId = entity.target_id
            if (
                typeof targetId === 'string' &&
                hydratedReferenceIdMap[targetId]
            ) {
                entity.target_id = hydratedReferenceIdMap[targetId]
            }
            let resolvedSource =
                entity.type !== 'selector' &&
                typeof entity.external_id === 'string'
                    ? resolvedSourcesByExternalId.get(entity.external_id)
                    : undefined
            if (
                !resolvedSource &&
                entity.type === 'twitter' &&
                typeof entity.external_id === 'string'
            ) {
                resolvedSource =
                    await this.deps.storage.pageInteractions.findContentInUserLibraryByExternalId(
                        entity.external_id,
                        { user_id: userId, includeFullText: false },
                    )
            }
            // Social post saves return after fetch so the sidebar can show
            // the video transcription step while waiting on the save's job.
            const isSocialPostSave =
                !resolvedSource && isSocialPostContentType(entity.type)
            const result: SaveContentOutput = resolvedSource
                ? {
                      entity: resolvedSource,
                      entities: [resolvedSource],
                      isNew: false,
                  }
                : ((await this.deps.services.cloudFunctions.callFunction(
                      'save-content-entity',
                      {
                          data: entity,
                          ...(reference.pdfSource
                              ? { pdfSource: reference.pdfSource }
                              : {}),
                          ...(reference.pdfSourceStorage
                              ? { pdfSourceStorage: reference.pdfSourceStorage }
                              : {}),
                          waitForFetch: true,
                          ...(isSocialPostSave
                              ? {}
                              : { waitForRequiredMediaEnrichment: true }),
                          waitForIndexing: false,
                      },
                  )) as SaveContentOutput)
            const savedEntity = result.entity ?? result.entities?.[0]
            if (!savedEntity) {
                throw new Error(
                    `Failed to save referenced ${reference.entity.type} before starting the provider`,
                )
            }
            const saveJobId = result.jobId?.trim()
            if (
                isSocialPostSave &&
                saveJobId &&
                needsRequiredMediaEnrichment(savedEntity, {
                    allowUnavailableTranscripts: false,
                })
            ) {
                if (hasSocialPostVideoAwaitingTranscript(savedEntity)) {
                    emitTranscribingPostVideo()
                }
                await this.waitForContentProcessingEnrichment(saveJobId)
            } else if (
                resolvedSource &&
                hasSocialPostVideoAwaitingTranscript(resolvedSource)
            ) {
                emitTranscribingPostVideo()
            }
            if (result.jobId?.trim()) {
                contentProcessingRequestIds.add(result.jobId.trim())
            }
            const rootId =
                reference.entity.type === 'selector' &&
                typeof targetId === 'string' &&
                hydratedReferenceIdMap[targetId]
                    ? hydratedReferenceIdMap[targetId]
                    : savedEntity.id
            if (reference.entity.type === 'selector') {
                selectorContentEntityIds.add(savedEntity.id)
            }
            hydratedReferenceIdMap[reference.clientReferenceId] = rootId
            if (typeof reference.entity.id === 'string') {
                hydratedReferenceIdMap[reference.entity.id] = rootId
            }
            rootContentEntityIds.add(rootId)
        }

        const contentEntityIds = [...rootContentEntityIds]
        const context = contentEntityIds.length
            ? await this.deps.services.cloudFunctions.callFunction(
                  'get-agent-reference-context',
                  { contentIds: contentEntityIds },
              )
            : { sources: [], annotations: [], contentEntities: [] }
        this.deps.services.logger.warn(
            '[AskAI] reference_preparation_latency',
            {
                elapsedMs: Math.round(performance.now() - startedAt),
                sourceCount: contentEntityIds.length,
                newProcessingRequestCount: contentProcessingRequestIds.size,
            },
        )
        return {
            contentEntityIds,
            contentEntities: context.contentEntities,
            contentProcessingRequestIds: [...contentProcessingRequestIds],
            hydratedReferenceIdMap,
            selectorContentEntityIds: [...selectorContentEntityIds],
            sources: context.sources,
            annotations: context.annotations,
        }
    }

    private waitForContentProcessingEnrichment(jobId: string): Promise<void> {
        const realtime = this.deps.services.contentProcessingRealtime
        const subscriptionId = generateUUID()

        return new Promise<void>((resolve, reject) => {
            let isSettled = false
            const settle = (error?: Error) => {
                if (isSettled) {
                    return
                }
                isSettled = true
                realtime.unsubscribe(subscriptionId)
                if (error) {
                    reject(error)
                } else {
                    resolve()
                }
            }
            // Reads the stored status so updates sent before the channel
            // was ready are not missed.
            const checkStatus = async () => {
                const status =
                    await this.deps.storage.pageInteractions.getContentProcessingWaitStatus(
                        { requestId: jobId },
                    )
                if (!status) {
                    throw new Error(
                        `Content processing request ${jobId} was not found`,
                    )
                }
                if (
                    status.enrichment_status === 'completed' ||
                    status.enrichment_status === 'skipped'
                ) {
                    settle()
                    return
                }
                if (
                    status.enrichment_status === 'failed' ||
                    status.overall_status === 'failed'
                ) {
                    settle(
                        new Error(
                            status.last_error_message ||
                                'Content processing enrichment stage failed',
                        ),
                    )
                }
            }
            const refreshStatus = () => {
                checkStatus().catch((error: unknown) =>
                    settle(
                        error instanceof Error
                            ? error
                            : new Error(String(error)),
                    ),
                )
            }

            realtime.subscribe({
                subscriptionId,
                jobId,
                onReady: refreshStatus,
                onChange: refreshStatus,
                // The realtime service resubscribes after errors and calls
                // onReady again, which re-reads the stored status.
                onError: ({ error }) => {
                    this.deps.services.logger.warn(
                        '[AskAI] content_processing_realtime_error',
                        { jobId, error },
                    )
                },
            })
        })
    }

    getThreads(
        query: string,
        options: ChatThreadQueryOptions | null = {},
    ): Promise<ChatThreadHistoryItem[]> {
        // RPC turns omitted args into null, bypassing the default.
        return this.withRpcReadSignal((signal) =>
            this.readThreads(query.trim(), options ?? {}, signal),
        )
    }

    private async readThreads(
        trimmed: string,
        options: ChatThreadQueryOptions,
        signal: AbortSignal,
    ): Promise<ChatThreadHistoryItem[]> {
        signal.throwIfAborted()
        const { aiChat } = this.deps.storage
        const { viewIds, referenceContentEntityId } = options
        // Views may hold keyword rules, which only search-content resolves.
        if (!trimmed && !viewIds?.length) {
            return aiChat.getThreads('', options, { signal })
        }

        try {
            const userId = await this.requireCurrentUserId()
            signal.throwIfAborted()

            let contentEntityIds: string[] | undefined
            if (referenceContentEntityId) {
                contentEntityIds = await aiChat.getReferencingThreadIds(
                    userId,
                    referenceContentEntityId,
                    { signal },
                )
                signal.throwIfAborted()
                if (contentEntityIds.length === 0) return []
            }

            const response =
                await this.deps.services.cloudFunctions.callFunction(
                    'search-content',
                    {
                        query: trimmed || undefined,
                        parseQueryOperators: false,
                        searchMode: 'lexical',
                        contentTypes: ['chatThread'],
                        ...(contentEntityIds ? { contentEntityIds } : {}),
                        ...(viewIds?.length ? { viewIds } : {}),
                        sortBy: 'date-desc',
                        limit: 1000,
                        raw: true,
                        includeNotes: false,
                        includeChunkContext: false,
                    },
                )
            signal.throwIfAborted()

            if (
                'error' in response &&
                typeof response.error === 'string' &&
                response.error
            ) {
                throw new Error(response.error)
            }

            const threads = aiChat.mapSearchResultsToThreadHistory(
                Array.isArray(response.results) ? response.results : [],
            )
            return await aiChat.addFirstReferenceTitles(threads, { signal })
        } catch (error) {
            signal.throwIfAborted()
            this.deps.services.errorHandling.captureError(error, {
                context: 'AgentChatBackground.getThreads',
                errorClass: 'red',
            })
            throw error
        }
    }

    async saveThread(
        thread: Omit<AIChatThreadSaveInput, 'created_at' | 'updated_at'>,
        isUpdate: boolean,
    ): Promise<{ id: string }> {
        return this.plugins.threadPersistence.saveThread(thread, isUpdate)
    }

    deleteThread(threadId: string): Promise<void> {
        return this.plugins.threadPersistence.deleteThread(threadId)
    }
}
