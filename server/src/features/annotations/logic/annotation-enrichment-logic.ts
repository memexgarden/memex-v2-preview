import type { EnrichContentOutput } from '@app/common/features/cloud-functions/services/types'
import type {
    AnnotationEntity,
    ContentEntity,
    VideoScreenshotSelectorEntity,
} from '@app/common/features/page-interactions/types'
import type { BackendStorageModules } from '../../../storage/types'

function buildOutput(params: {
    rowId: string
    metadata: Partial<AnnotationEntity>
    updated: boolean
    message?: string
    includeEntity?: boolean
}): EnrichContentOutput {
    return {
        success: true,
        updated: params.updated,
        message: params.message,
        ...(params.includeEntity
            ? {
                  entity: {
                      ...params.metadata,
                      id: params.rowId,
                      type: 'annotation',
                  } as AnnotationEntity,
              }
            : {}),
    }
}

function isYoutubeScreenshotSelector(
    entity: ContentEntity | null,
): entity is VideoScreenshotSelectorEntity {
    return (
        entity?.type === 'selector' &&
        'selector_type' in entity &&
        entity.selector_type === 'video_screenshot'
    )
}

export class AnnotationEnrichmentLogic {
    constructor(
        private readonly deps: {
            storage: Pick<
                BackendStorageModules,
                'annotations' | 'pageInteractions'
            >
            analyzeImage: (params: {
                path: string
            }) => Promise<string | undefined>
        },
    ) {}

    async enrich(params: {
        entityId: string
        userId: string
        waitForEnrichment?: boolean
    }): Promise<EnrichContentOutput> {
        const annotationLibraryId =
            (await this.deps.storage.pageInteractions.findLibraryEntryId(
                params.entityId,
                params.userId,
            )) ?? params.entityId
        const annotation =
            await this.deps.storage.pageInteractions.getContentEntityByUserLibraryId(
                annotationLibraryId,
                params.userId,
            )

        if (!annotation || annotation.type !== 'annotation') {
            return {
                success: true,
                updated: false,
                message: 'No-op: annotation not found',
            }
        }

        const screenshotSelectors =
            await this.loadReferencedYoutubeScreenshotSelectors({
                annotationContentId: annotation.id,
                userId: params.userId,
            })

        let updated = false

        for (const selector of screenshotSelectors) {
            const existingText = selector.text?.trim()
            if (existingText) {
                continue
            }

            const imageId = selector.image_id?.trim()
            if (!imageId) {
                continue
            }

            try {
                const analysisText = await this.deps.analyzeImage({
                    path: `${params.userId}/${imageId}`,
                })

                if (!analysisText) {
                    continue
                }

                await this.deps.storage.pageInteractions.patchContentEntityMetadata(
                    {
                        contentEntityId: selector.id,
                        patch: { text: analysisText },
                    },
                )
                updated = true
            } catch (error) {
                console.warn(
                    '[enrichAnnotationContent] Failed to analyze YouTube screenshot selector',
                    {
                        annotationId: annotation.id,
                        selectorId: selector.id,
                        imageId,
                        error:
                            error instanceof Error
                                ? error.message
                                : String(error),
                    },
                )
            }
        }

        return buildOutput({
            rowId: annotation.id,
            metadata: annotation,
            updated,
            ...(params.waitForEnrichment ? { includeEntity: true } : {}),
        })
    }

    private async loadReferencedYoutubeScreenshotSelectors(params: {
        annotationContentId: string
        userId: string
    }): Promise<VideoScreenshotSelectorEntity[]> {
        const selectorContentIds =
            await this.deps.storage.annotations.listReferencedContentIds(
                params.annotationContentId,
            )

        if (selectorContentIds.length === 0) {
            return []
        }

        const selectors = await Promise.all(
            selectorContentIds.map(async (selectorContentId) => {
                const [entity] =
                    await this.deps.storage.pageInteractions.getContentEntitiesByIds(
                        [selectorContentId],
                        {
                            user_id: params.userId,
                        },
                    )
                return entity ?? null
            }),
        )

        return selectors.filter(isYoutubeScreenshotSelector)
    }
}
