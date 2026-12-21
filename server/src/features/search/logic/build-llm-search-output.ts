import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type {
    ReferencesByResultId,
    SearchContentLlmReadyNote,
    SearchContentLlmReadyOutput,
    SearchContentLlmReadyReference,
    SearchContentLlmReadyResult,
    SearchContentMeta,
} from '@app/common/features/cloud-functions/services/types'
import type { TranscriptSegment } from '@app/common/features/youtube/types'
import type { FunctionHandlerDeps } from '../../../functions/types'
import {
    materializeCanonicalChunks,
    type CanonicalChunkSpec,
} from '../indexing/shared/canonical-chunks'
import {
    buildAnnotationYaml,
    buildTranscriptChunks,
    formatLlmReadyContent,
    formatLlmReadyEntity,
    getAttachedAnnotationEntities,
    getEntityRecord,
    getNonReplyReferenceIds,
    resolveCreatedAt,
    resolveEntityUrl,
    type MaybeContentEntity,
} from './format-llm-search-output'

async function loadCanonicalChunks(params: {
    deps: FunctionHandlerDeps
    userId: string
    entity: MaybeContentEntity
}): Promise<CanonicalChunkSpec[]> {
    return materializeCanonicalChunks({
        deps: params.deps,
        userId: params.userId,
        parentContentEntityId: params.entity.id,
        parentLibraryId: params.entity.id,
        parentContentType: params.entity.type,
        externalId: params.entity.external_id ?? null,
        row: getEntityRecord(params.entity),
    })
}

async function fetchYoutubeTranscriptChunks(params: {
    deps: FunctionHandlerDeps
    entity: MaybeContentEntity
}): Promise<TranscriptSegment[] | undefined> {
    if (params.entity.type !== 'youtube') {
        return undefined
    }

    const videoId =
        typeof params.entity.external_id === 'string'
            ? params.entity.external_id.trim()
            : ''
    if (!videoId) {
        return undefined
    }

    return params.deps.services.youtubeTranscripts
        ?.fetchTranscript(videoId, 'en')
        .catch(() => undefined)
}

async function buildLlmReadyReferences(params: {
    deps: FunctionHandlerDeps
    userId: string
    ownerId: string
    referencesByResultId: ReferencesByResultId
    entityById: Map<string, ContentEntity>
    remainingAnnotationDepth: number
}): Promise<Record<string, SearchContentLlmReadyReference> | undefined> {
    const referenceIds = getNonReplyReferenceIds(
        params.referencesByResultId[params.ownerId]?.contentEntityIds,
    )
    const references: Record<string, SearchContentLlmReadyReference> = {}

    for (const referenceId of referenceIds) {
        const entity = params.entityById.get(referenceId) as
            | MaybeContentEntity
            | undefined

        if (!entity) {
            continue
        }

        const builtReference = await buildLlmReadyEntity({
            deps: params.deps,
            userId: params.userId,
            entity,
            referencesByResultId: params.referencesByResultId,
            entityById: params.entityById,
            includeUserNotes: false,
            remainingAnnotationDepth:
                entity.type === 'annotation'
                    ? params.remainingAnnotationDepth - 1
                    : params.remainingAnnotationDepth,
        })
        const url = resolveEntityUrl({
            entity,
            entityById: params.entityById,
            referencesByResultId: params.referencesByResultId,
            runtimeConfig: params.deps.services.runtimeConfig,
        })

        if (!builtReference || !url) {
            continue
        }

        references[url] = builtReference
    }

    return Object.keys(references).length > 0 ? references : undefined
}

async function buildLlmReadyEntity(params: {
    deps: FunctionHandlerDeps
    userId: string
    entity: MaybeContentEntity
    referencesByResultId: ReferencesByResultId
    entityById: Map<string, ContentEntity>
    includeUserNotes?: boolean
    remainingAnnotationDepth?: number
}): Promise<
    SearchContentLlmReadyResult | SearchContentLlmReadyReference | null
> {
    const url = resolveEntityUrl({
        entity: params.entity,
        entityById: params.entityById,
        referencesByResultId: params.referencesByResultId,
        runtimeConfig: params.deps.services.runtimeConfig,
    })
    if (!url) {
        return null
    }

    const result = formatLlmReadyEntity({
        entity: params.entity,
        url,
        entityById: params.entityById,
        referencesByResultId: params.referencesByResultId,
    })

    if (params.entity.type !== 'annotation') {
        const chunks = await loadCanonicalChunks({
            deps: params.deps,
            userId: params.userId,
            entity: params.entity,
        })
        const transcriptChunks = buildTranscriptChunks({
            entity: params.entity,
            chunks,
        })
        const fetchedTranscript = transcriptChunks
            ? undefined
            : await fetchYoutubeTranscriptChunks({
                  deps: params.deps,
                  entity: params.entity,
              })
        Object.assign(
            result,
            formatLlmReadyContent({
                entity: params.entity,
                chunks,
                transcriptChunks,
                fetchedTranscript,
            }),
        )
    }

    const remainingAnnotationDepth = params.remainingAnnotationDepth ?? 1
    if (params.entity.type === 'annotation' && remainingAnnotationDepth > 0) {
        const references = await buildLlmReadyReferences({
            deps: params.deps,
            userId: params.userId,
            ownerId: params.entity.id,
            referencesByResultId: params.referencesByResultId,
            entityById: params.entityById,
            remainingAnnotationDepth,
        })

        if (references) {
            result.references = references
        }
    }

    if (
        params.entity.type !== 'annotation' &&
        params.includeUserNotes !== false
    ) {
        for (const id of getNonReplyReferenceIds(
            params.referencesByResultId[params.entity.id]?.contentEntityIds,
        )) {
            const post = params.entityById.get(id)
            if (post?.type !== 'twitter' && post?.type !== 'linkedin') continue
            const postUrl = resolveEntityUrl({
                entity: post as MaybeContentEntity,
                entityById: params.entityById,
                referencesByResultId: params.referencesByResultId,
                runtimeConfig: params.deps.services.runtimeConfig,
            })
            if (!postUrl) continue
            result.references ??= {}
            result.references[postUrl] = {
                contentEntityId: post.id,
                type: post.type,
                url: postUrl,
                createdAt: resolveCreatedAt(post.created_at),
                text: post.text ?? '',
            }
        }
    }

    if (params.includeUserNotes !== false) {
        const notes = getAttachedAnnotationEntities({
            ownerId: params.entity.id,
            referencesByResultId: params.referencesByResultId,
            entityById: params.entityById,
        })
        if (notes.length > 0) {
            const userNotes: SearchContentLlmReadyNote[] = []

            for (const annotation of notes) {
                const references = await buildLlmReadyReferences({
                    deps: params.deps,
                    userId: params.userId,
                    ownerId: annotation.id,
                    referencesByResultId: params.referencesByResultId,
                    entityById: params.entityById,
                    remainingAnnotationDepth: 1,
                })

                userNotes.push({
                    type: 'annotation',
                    url,
                    createdAt: resolveCreatedAt(annotation.created_at),
                    text: buildAnnotationYaml({
                        annotation,
                        resolvedReferenceIds: getNonReplyReferenceIds(
                            params.referencesByResultId[annotation.id]
                                ?.contentEntityIds,
                        ),
                        entityById: params.entityById,
                        referencesByResultId: params.referencesByResultId,
                    }),
                    ...(references ? { references } : {}),
                })
            }

            result.user_notes = userNotes
        }
    }

    return result
}

export async function buildLlmReadySearchOutput(params: {
    deps: FunctionHandlerDeps
    userId: string
    results: ContentEntity[]
    referencesByResultId: ReferencesByResultId
    entityById: Map<string, ContentEntity>
    meta: SearchContentMeta
}): Promise<SearchContentLlmReadyOutput> {
    const resultsByUrl = new Map<string, SearchContentLlmReadyResult>()
    const matchingAnnotationsByUrl = new Map<
        string,
        Map<string, SearchContentLlmReadyResult>
    >()

    for (const entity of params.results) {
        const llmReadyEntity = await buildLlmReadyEntity({
            deps: params.deps,
            userId: params.userId,
            entity: entity as MaybeContentEntity,
            referencesByResultId: params.referencesByResultId,
            entityById: params.entityById,
        })

        const url = resolveEntityUrl({
            entity: entity as MaybeContentEntity,
            entityById: params.entityById,
            referencesByResultId: params.referencesByResultId,
            runtimeConfig: params.deps.services.runtimeConfig,
        })
        if (!llmReadyEntity || !url) {
            continue
        }

        if (entity.type === 'annotation' && llmReadyEntity.text) {
            let annotations = matchingAnnotationsByUrl.get(url)
            if (!annotations) {
                annotations = new Map()
                matchingAnnotationsByUrl.set(url, annotations)
            }
            if (!annotations.has(entity.id)) {
                annotations.set(entity.id, llmReadyEntity)
            }
        }

        const existing = resultsByUrl.get(url)
        const isInlineResult =
            entity.type === 'annotation' || entity.type === 'chatThread'
        const existingIsInline =
            existing?.type === 'annotation' || existing?.type === 'chatThread'

        if (!existing || (!isInlineResult && existingIsInline)) {
            resultsByUrl.set(url, llmReadyEntity)
        }
    }

    for (const [url, annotations] of matchingAnnotationsByUrl) {
        const source = resultsByUrl.get(url)
        if (
            !source ||
            source.type === 'annotation' ||
            source.type === 'chatThread'
        ) {
            continue
        }

        const attachedAnnotationIds = new Set(
            getAttachedAnnotationEntities({
                ownerId: source.contentEntityId,
                referencesByResultId: params.referencesByResultId,
                entityById: params.entityById,
            }).map((annotation) => annotation.id),
        )
        for (const [id, annotation] of annotations) {
            if (attachedAnnotationIds.has(id)) {
                continue
            }

            const userNotes = (source.user_notes ??= [])
            userNotes.push({
                type: 'annotation',
                url: annotation.url,
                createdAt: annotation.createdAt,
                ...(annotation.title ? { title: annotation.title } : {}),
                text: annotation.text,
                ...(annotation.media ? { media: annotation.media } : {}),
                ...(annotation.references
                    ? { references: annotation.references }
                    : {}),
            })
        }
    }

    return {
        results: [...resultsByUrl.values()],
        meta: params.meta,
    }
}
