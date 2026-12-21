import { ChatThreadIndexingQueueLogic } from '~/features/search/logic/chat-thread-indexing-queue-logic'
import { ContentIndexingStartupResumeLogic } from '~/features/search/logic/content-indexing-startup-resume-logic'
import { syncAndEmbedContentEntity } from '~/features/search/logic/content-entity-embedding-logic'
import {
    indexContent,
    resumeContentIndexing,
} from '~/features/search/logic/index-content'
import type { FunctionHandlerDeps } from './types'

export function createChatThreadIndexingQueueLogic(deps: FunctionHandlerDeps) {
    return new ChatThreadIndexingQueueLogic({
        storage: { chatThreadIndexing: deps.storage.chatThreadIndexing },
        services: { backendSentry: deps.services.backendSentry },
        indexThread: (threadId) =>
            indexContent({ content_entity_id: threadId }, deps),
    })
}

export function createContentIndexingStartupResumeLogic(
    deps: FunctionHandlerDeps,
) {
    return new ContentIndexingStartupResumeLogic({
        storage: { search: deps.storage.search },
        services: {
            backendSentry: deps.services.backendSentry,
            logger: deps.services.logger,
            contentEmbeddingConcurrency:
                deps.services.contentEmbeddingConcurrency,
        },
        resumeRequest: (requestId) =>
            resumeContentIndexing({
                deps,
                processingRequestId: requestId,
                ignoreStaleness: true,
                rerunIncomplete: true,
            }),
        embedPendingEntity: ({ entityId, userId }) =>
            syncAndEmbedContentEntity({
                deps,
                entityId,
                billingUserId: userId,
                embedPendingChunks: true,
                errorLabel: 'Startup resume content embedding error:',
            }),
    })
}
