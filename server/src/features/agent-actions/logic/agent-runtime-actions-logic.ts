import { AIChatStorage } from '@app/common/features/ai-chat/storage'
import type {
    ChatThreadEntity,
    ContentEntity,
} from '@app/common/features/page-interactions/types'
import type { FunctionHandlerDeps } from '../../../functions/types'
import { hydrateContentEntityBodies } from '../../../utils/hydrate-content-entity-bodies'

export interface AgentThreadListOptions {
    query?: string
    referenceContentEntityId?: string
    viewIds?: string[]
    limit?: number
    offset?: number
}

export class AgentRuntimeActionsLogic {
    private readonly aiChatStorage: AIChatStorage

    constructor(private readonly deps: FunctionHandlerDeps) {
        this.aiChatStorage = new AIChatStorage({ storage: deps.db })
    }

    private get userId(): string {
        if (!this.deps.userId) {
            throw new Error('User is not authenticated')
        }
        return this.deps.userId
    }

    async listThreads(
        options: AgentThreadListOptions = {},
    ): Promise<ChatThreadEntity[]> {
        const offset = Math.max(0, options.offset ?? 0)
        const limit = Math.max(0, options.limit ?? 100)
        const trimmedQuery = options.query?.trim() ?? ''

        // A saved view may hold a keyword rule, which only the search function
        // can resolve, so a list filtered by a view goes through it too.
        if (!trimmedQuery && !options.viewIds?.length) {
            const threads = await this.aiChatStorage.getThreads('', {
                referenceContentEntityId: options.referenceContentEntityId,
                viewIds: options.viewIds,
            })
            return threads.slice(offset, offset + limit)
        }

        let referencingThreadIds: string[] | undefined
        if (options.referenceContentEntityId) {
            referencingThreadIds =
                await this.aiChatStorage.getReferencingThreadIds(
                    this.userId,
                    options.referenceContentEntityId,
                )
            if (referencingThreadIds.length === 0) {
                return []
            }
        }

        if (!this.deps.invokeRegisteredFunction) {
            throw new Error('Action execution is unavailable in this runtime')
        }

        const rawResult = (await this.deps.invokeRegisteredFunction(
            'search-content',
            {
                query: trimmedQuery || undefined,
                parseQueryOperators: false,
                searchMode: 'lexical',
                contentTypes: ['chatThread'],
                ...(referencingThreadIds
                    ? { contentEntityIds: referencingThreadIds }
                    : {}),
                ...(options.viewIds?.length
                    ? { viewIds: options.viewIds }
                    : {}),
                sortBy: 'date-desc',
                limit: 1000,
                raw: true,
                includeNotes: false,
                includeChunkContext: false,
            },
        )) as { results?: unknown[]; error?: string } | null

        if (rawResult?.error) {
            throw new Error(rawResult.error)
        }

        const threads = this.aiChatStorage.mapSearchResultsToThreadHistory(
            Array.isArray(rawResult?.results) ? rawResult.results : [],
        )
        return threads.slice(offset, offset + limit)
    }

    getThread(threadId: string): Promise<ChatThreadEntity | null> {
        return this.aiChatStorage.getThreadEntityForUser(this.userId, threadId)
    }

    async listThreadReferences(threadId: string): Promise<ContentEntity[]> {
        // References carry their transcripts and the page text derived from
        // the stored HTML.
        return hydrateContentEntityBodies({
            contentBodies: this.deps.storage.contentBodies,
            entities: await this.aiChatStorage.getThreadReferencesForUser({
                userId: this.userId,
                threadId,
            }),
            bodies: { html: true, transcripts: true },
        })
    }

    async deleteThread(threadId: string): Promise<{ deleted: boolean }> {
        const userId = this.userId
        const thread = await this.aiChatStorage.getThreadEntityForUser(
            userId,
            threadId,
        )
        if (!thread) {
            return { deleted: false }
        }

        const summarySelectorIds =
            await this.aiChatStorage.getThreadSummarySelectorIds({
                userId,
                threadId: thread.id,
            })
        const contentIdsToDelete = [
            ...new Set([thread.id, ...summarySelectorIds]),
        ]

        await this.aiChatStorage.deleteUserLibraryLinksForContentIds({
            userId,
            contentIds: contentIdsToDelete,
        })
        await this.aiChatStorage.deleteRelationshipsBySourceIds(
            contentIdsToDelete,
        )
        await this.aiChatStorage.deleteRelationshipsByTargetIds(
            contentIdsToDelete,
        )

        if (summarySelectorIds.length > 0) {
            await this.aiChatStorage.deleteSummarySelectors({
                userId,
                selectorIds: summarySelectorIds,
            })
        }

        await this.aiChatStorage.deleteThreadEntity({
            userId,
            threadId: thread.id,
        })

        try {
            await Promise.all(
                contentIdsToDelete.map((contentId) =>
                    this.deps.searchWorkflow.deleteSearchContentPoints({
                        deps: this.deps,
                        contentId,
                    }),
                ),
            )
        } catch (error) {
            this.deps.services.backendSentry.captureException(error, {
                context: 'agent-runtime-actions:delete-thread:qdrant-sync',
                extras: {
                    userId,
                    threadId: thread.id,
                    contentCount: contentIdsToDelete.length,
                },
            })
            throw error
        }

        return { deleted: true }
    }
}
