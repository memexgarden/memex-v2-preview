import { Effect } from 'effect'
import { runBoundaryEffect } from '../../core/handlers/handler-effect'
import type {
    IndexContentPayload,
    IndexContentResult,
    IndexingHandler,
} from '../indexing/shared/types'
import {
    fetchIndexingRow,
    normalizeIndexContentPayload,
    resolveEffectiveUserId,
    shouldDebounceEmbeddings,
} from '../indexing/shared/target'
import { buildIndexContentResult } from '../indexing/shared/result'
import type { FunctionHandlerDeps } from '../../../functions/types'
import {
    areContentEmbeddingsDisabled,
    logContentEmbeddingsDisabledOnce,
} from '../indexing/shared/embeddings'

async function loadHandler(type: string): Promise<IndexingHandler | null> {
    switch (type) {
        case 'annotation':
            return (await import('../indexing/handlers/annotation.js'))
                .indexAnnotationContent
        case 'book':
            return (await import('../indexing/handlers/book.js'))
                .indexBookContent
        case 'audiobook':
            return (await import('../indexing/handlers/book.js'))
                .indexBookContent
        case 'web':
        case 'substack':
        case 'chatgpt':
        case 'claude':
            return (await import('../indexing/handlers/web.js')).indexWebContent
        case 'pdf':
            return (await import('../indexing/handlers/pdf.js')).indexPdfContent
        case 'youtube':
        case 'youtubeShorts':
            return (await import('../indexing/handlers/youtube.js'))
                .indexYoutubeContent
        case 'youtubeChannel':
            return (await import('../indexing/handlers/youtube-channel.js'))
                .indexYoutubeChannelContent
        case 'twitter':
            return (await import('../indexing/handlers/twitter.js'))
                .indexTwitterContent
        case 'twitterProfile':
            return (await import('../indexing/handlers/twitter-profile.js'))
                .indexTwitterProfileContent
        case 'linkedinProfile':
            return (await import('../indexing/handlers/linkedin-profile.js'))
                .indexLinkedInProfileContent
        case 'linkedinCompany':
            return (await import('../indexing/handlers/linkedin-company.js'))
                .indexLinkedInCompanyContent
        case 'facebook':
            return (await import('../indexing/handlers/facebook.js'))
                .indexFacebookContent
        case 'instagram':
            return (await import('../indexing/handlers/instagram.js'))
                .indexInstagramContent
        case 'instagramProfile':
            return (await import('../indexing/handlers/instagram.js'))
                .indexInstagramProfileContent
        case 'tiktok':
            return (await import('../indexing/handlers/tiktok.js'))
                .indexTiktokContent
        case 'rumble':
            return (await import('../indexing/handlers/rumble.js'))
                .indexRumbleContent
        case 'rumbleChannel':
            return (await import('../indexing/handlers/rumble.js'))
                .indexRumbleChannelContent
        case 'reddit':
            return (await import('../indexing/handlers/reddit.js'))
                .indexRedditContent
        case 'substackPublication':
            return (
                await import('../indexing/handlers/substack-publication.js')
            ).indexSubstackPublicationContent
        case 'subreddit':
            return (await import('../indexing/handlers/subreddit.js'))
                .indexSubredditContent
        case 'linkedin':
            return (await import('../indexing/handlers/linkedin.js'))
                .indexLinkedInContent
        case 'image':
            return (await import('../indexing/handlers/image.js'))
                .indexImageContent
        case 'transcribedMedia':
            return (await import('../indexing/handlers/transcribed-media.js'))
                .indexTranscribedMediaContent
        case 'chatThread':
            return (await import('../indexing/handlers/chat-thread.js'))
                .indexChatThreadContent
        case 'selector':
            return (await import('../indexing/handlers/selector.js'))
                .indexSelectorContent
        default:
            return null
    }
}

export type {
    IndexContentPayload,
    IndexContentResult,
} from '../indexing/shared/types'

export function indexContentEffect(
    payload: IndexContentPayload,
    deps: FunctionHandlerDeps,
): Effect.Effect<IndexContentResult, unknown> {
    return Effect.gen(function* () {
        const normalizedRequest = normalizeIndexContentPayload(payload)
        const entityId = normalizedRequest.entityId
        if (!entityId) {
            return {
                success: true,
                message: 'No-op: invalid or skipped payload',
            }
        }

        const fetchedRow = yield* Effect.tryPromise({
            try: () => fetchIndexingRow(deps, entityId),
            catch: (error) => error,
        })
        if (!fetchedRow) {
            return { success: true, message: 'Content not found' }
        }
        let row = fetchedRow

        const effectiveType = normalizedRequest.type || row.type
        const handler = yield* Effect.tryPromise({
            try: () => loadHandler(effectiveType),
            catch: (error) => error,
        })
        if (!handler) {
            return { success: true, message: `Unknown type: ${effectiveType}` }
        }

        // Extractors and the summary fallback read the stored page HTML, legacy
        // full text and media transcripts; they are loaded once per entity.
        const hydratedMetadata = yield* Effect.tryPromise({
            try: () =>
                deps.storage.contentBodies.hydrateBodies(
                    (row.metadata ?? {}) as Record<string, unknown>,
                    { html: true, transcripts: true },
                ),
            catch: (error) => error,
        })
        row = {
            ...row,
            metadata: hydratedMetadata,
        }

        const effectiveUserId = yield* Effect.tryPromise({
            try: () =>
                resolveEffectiveUserId({
                    deps,
                    row,
                    payloadUserId: normalizedRequest.payloadUserId,
                }),
            catch: (error) => error,
        })
        const processingUserId =
            row.user_id == null
                ? effectiveUserId
                : (normalizedRequest.payloadUserId ??
                  deps.userId ??
                  effectiveUserId)

        const supportsEmbeddings = yield* deps.services.openRouter
            .supportsEmbeddingsEffect
            ? deps.services.openRouter.supportsEmbeddingsEffect()
            : Effect.tryPromise({
                  try: () => deps.services.openRouter.supportsEmbeddings(),
                  catch: (error) => error,
              })
        const skipEmbedding =
            supportsEmbeddings &&
            (yield* Effect.tryPromise({
                try: () =>
                    shouldDebounceEmbeddings({
                        deps,
                        entityId: row.id,
                        force: normalizedRequest.force,
                    }),
                catch: (error) => error,
            }))
        const contentEmbeddingsDisabled = areContentEmbeddingsDisabled()
        if (contentEmbeddingsDisabled) {
            logContentEmbeddingsDisabledOnce({
                context: 'index-content',
                logger: deps.services.logger,
            })
        }
        const skipEmbeddingsRequested =
            normalizedRequest.skipEmbeddingsRequested ||
            contentEmbeddingsDisabled

        const defaultSummary = yield* Effect.tryPromise({
            try: () =>
                deps.contentSummaryWorkflow.enrichDefaultContentSummary({
                    row,
                    userId: processingUserId,
                    processingRequestId: normalizedRequest.processingRequestId,
                }),
            catch: (error) => error,
        })
        if (defaultSummary) {
            row = {
                ...row,
                metadata: {
                    ...((row.metadata ?? {}) as Record<string, unknown>),
                    summary: defaultSummary,
                },
            }
        }

        const contentRow: Record<string, unknown> = {
            id: row.id,
            type: row.type,
            ...((row.metadata ?? {}) as Record<string, unknown>),
        }

        const handlerResult = yield* Effect.tryPromise({
            try: () =>
                handler({
                    deps,
                    row,
                    contentRow,
                    effectiveType,
                    effectiveUserId,
                    processingUserId,
                    force: normalizedRequest.force,
                    processingRequestId: normalizedRequest.processingRequestId,
                    preserveStaleSelectorRowsRequested:
                        normalizedRequest.preserveStaleSelectorRowsRequested,
                    skipEmbedding,
                    skipEmbeddingsRequested,
                    supportsEmbeddings,
                }),
            catch: (error) => error,
        })

        return buildIndexContentResult({
            ftsUpdated: handlerResult.ftsUpdated,
            embeddingUpdated: handlerResult.embeddingUpdated,
            skipEmbeddingsRequested,
            skipEmbedding,
            message: handlerResult.message,
            embeddingIssue: handlerResult.embeddingIssue,
        })
    })
}

export function indexContent(
    payload: IndexContentPayload,
    deps: FunctionHandlerDeps,
): Promise<IndexContentResult> {
    return runBoundaryEffect(indexContentEffect(payload, deps))
}
