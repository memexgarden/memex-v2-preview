import {
    isUuidString,
    type AnnotationEntity,
    type SaveContentInputInternal,
    type SaveContentOutput,
    type SavedContentEntity,
} from '../utils/save-content-entity-shared'
import type {
    markContentProcessingPipelineCompleted,
    markContentProcessingStageCompleted,
    waitForContentProcessingStage,
} from '../../content-processing/logic/processing-requests'

import { dedupeFetchedEntities } from '../utils/dedupe-fetched-entities'
import { extractAnnotationRelationshipIdsFromContent } from '../utils/extract-annotation-relationship-ids-from-content'
import type { invokeEnrichContentFunction } from '../utils/invoke-enrich-content-function'
import { normalizeAnnotationReferenceIds } from '../utils/normalize-annotation-reference-ids'
import { normalizeAnnotationTagIds } from '../utils/normalize-annotation-tag-ids'
import { getContentEntityById } from '../utils/get-content-entity-by-id'
import type {
    FunctionHandlerDeps,
    PageInteractionsRuntimeWorkflow,
} from '../../../functions/types'
import { getContentEntityCreatedAt } from '@app/common/features/page-interactions/utils/content-entity-created-at'

type WithoutDeps<Operation extends (input: never) => unknown> = (
    input: Omit<Parameters<Operation>[0], 'deps'>,
) => ReturnType<Operation>

export type AnnotationSaveOperations = {
    resolveReferences: PageInteractionsRuntimeWorkflow['resolveUnsavedReferencesForSave']
    completeStage: WithoutDeps<typeof markContentProcessingStageCompleted>
    completePipeline: WithoutDeps<typeof markContentProcessingPipelineCompleted>
    waitForStage: WithoutDeps<typeof waitForContentProcessingStage>
    invokeEnrichment: WithoutDeps<typeof invokeEnrichContentFunction>
    scheduleEnrichment: WithoutDeps<
        PageInteractionsRuntimeWorkflow['scheduleEnrichContentInvocation']
    >
}

export class AnnotationSaveLogic {
    constructor(
        private readonly deps: {
            storage: Pick<FunctionHandlerDeps['storage'], 'pageInteractions'>
        },
    ) {}

    async saveAnnotationContentEntity(params: {
        payload: SaveContentInputInternal
        userId: string | null
        processingRequestId?: string
        saveContentEntity: Parameters<
            AnnotationSaveOperations['resolveReferences']
        >[0]['saveContentEntity']
        operations: AnnotationSaveOperations
    }): Promise<SaveContentOutput> {
        const { userId, processingRequestId, saveContentEntity, operations } =
            params
        let { payload } = params
        if (!userId) {
            throw new Error('Authentication required')
        }

        const resolvedReferences = await operations.resolveReferences({
            payload,
            userId,
            saveContentEntity: saveContentEntity,
        })
        payload = resolvedReferences.payload

        const annotation = payload.data as Partial<AnnotationEntity>
        if (!isUuidString(annotation.id)) {
            throw new Error('Content entity ID must be a valid UUID')
        }

        const normalizedReferenceContentIds = normalizeAnnotationReferenceIds([
            ...extractAnnotationRelationshipIdsFromContent(annotation.content),
            ...(payload.relatedContentIds ?? []),
        ])

        const annotationId = annotation.id
        const existingAnnotation = await getContentEntityById({
            deps: this.deps,
            userId,
            contentEntityId: annotationId,
        })
        const isUpdate = existingAnnotation?.type === 'annotation'

        await this.deps.storage.pageInteractions.saveAnnotationWithRelationships(
            {
                userId,
                annotationId,
                annotationMetadata: {
                    content: annotation.content,
                    text: annotation.text,
                    ...(typeof annotation.private === 'boolean'
                        ? { private: annotation.private }
                        : {}),
                },
                newSelectors: [],
                sourceContentExternalId: payload.sourceContentExternalId,
                relatedContentIds: normalizeAnnotationReferenceIds(
                    normalizedReferenceContentIds,
                ),
                tag_ids: normalizeAnnotationTagIds(annotation.tag_ids),
                isUpdate,
                createdAt: getContentEntityCreatedAt(annotation),
            },
        )

        const [savedAnnotation] =
            await this.deps.storage.pageInteractions.getContentEntitiesByIds(
                [annotationId],
                { user_id: userId },
            )
        if (!savedAnnotation || savedAnnotation.type !== 'annotation') {
            throw new Error(
                `Failed to reload saved annotation for content id ${annotationId}`,
            )
        }

        const contentEntityId = annotationId
        const responseEntity = {
            ...savedAnnotation,
            id: contentEntityId,
            contentEntityId,
            isNew: !isUpdate,
            isUpdate,
        } as SavedContentEntity

        await operations.completeStage({
            requestId: processingRequestId,
            stage: 'fetch',
            contentEntityId,
            contentType: 'annotation',
            resultPatch: {
                entity: {
                    contentEntityId,
                    type: 'annotation',
                },
            },
        })

        if (payload.waitForEnrichment || payload.waitForIndexing) {
            const enrichResult = await operations.invokeEnrichment({
                contentEntityId,
                contentType: 'annotation',
                reason: isUpdate ? 'update' : 'insert',
                waitForEnrichment: true,
                waitForIndexing: payload.waitForIndexing,
                processingRequestId,
            })
            if (payload.waitForIndexing) {
                await operations.waitForStage({
                    requestId: processingRequestId,
                    stage: 'indexing',
                })
            }

            if (enrichResult?.entity) {
                const enrichedEntity = {
                    ...responseEntity,
                    ...enrichResult.entity,
                    id: contentEntityId,
                    contentEntityId,
                    isNew: !isUpdate,
                    isUpdate,
                } as SavedContentEntity
                return {
                    entity: enrichedEntity,
                    entities: dedupeFetchedEntities([
                        enrichedEntity,
                        ...resolvedReferences.savedReferenceEntities,
                    ]) ?? [enrichedEntity],
                    isNew: !isUpdate,
                }
            }

            throw new Error(
                `Failed to resolve required enrichment for annotation ${contentEntityId}`,
            )
        } else if (!payload.skipEnrichmentScheduling) {
            operations.scheduleEnrichment({
                contentEntityId,
                contentType: 'annotation',
                reason: isUpdate ? 'update' : 'insert',
                processingRequestId,
            })
        } else {
            // The caller indexes this note outside this request.
            await operations.completePipeline({
                requestId: processingRequestId,
                contentEntityId,
                contentType: 'annotation',
                resultPatch: {
                    reason: 'annotation-save-completed',
                },
            })
        }

        return {
            entity: responseEntity,
            entities: dedupeFetchedEntities([
                responseEntity,
                ...resolvedReferences.savedReferenceEntities,
            ]) ?? [responseEntity],
            isNew: !isUpdate,
        }
    }
}
