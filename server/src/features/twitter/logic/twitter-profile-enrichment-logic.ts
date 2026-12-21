import type {
    TwitterProfileContentEntity,
    AvatarMediaEntry,
    BannerMediaEntry,
    TwitterProfileMediaEntry,
} from '@app/common/features/page-interactions/types'
import type { EnrichContentOutput } from '@app/common/features/cloud-functions/services/types'
import { Logic } from '@app/common/features/core/logic/logic'
import type { BackendLogicProps } from '../../../functions/types'
import type { ContentEntityPersistence } from '../../page-interactions/types'
import type { EnrichContentResult } from '../../../functions/utils/deferred-enrichment'
import {
    getTwitterProfileAvatarAssetPath,
    getTwitterProfileBannerAssetPath,
} from '../utils/image-assets'
import type { TwitterContentEnrichmentCollaborators } from '../content-enrichment'
import type { TwitterWorkflow } from '../types'

type TwitterProfileEnrichmentLogicProps = BackendLogicProps<
    'twitter',
    'openRouter' | 'backendSentry' | 'logger'
> &
    Pick<
        TwitterContentEnrichmentCollaborators,
        'reportAsyncEnrichmentIssue' | 'createDeferredEnrichContentResult'
    > &
    Pick<TwitterWorkflow, 'uploadTwitterProfileImageAsset'> & {
        pageInteractions: Pick<
            ContentEntityPersistence,
            'patchContentEntityMetadata'
        >
        analyzeRemoteImageForIndexing(
            sourceUrl: string,
        ): Promise<string | undefined>
        hasStoredImageAssetPath(params: { assetPath: string }): Promise<boolean>
        buildUnavatarUrl(handle: string): string
        uploadRemoteAvatar(params: {
            sourceUrls: Array<string | undefined>
            assetPath: string
        }): Promise<unknown>
    }

export type EnrichTwitterProfileContentInput = {
    entity_id?: string
    waitForEnrichment?: boolean
}

function toTwitterProfileMetadata(
    metadata: unknown,
): Partial<TwitterProfileContentEntity> {
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
        return {}
    }

    return metadata as Partial<TwitterProfileContentEntity>
}

function buildTwitterProfileOutput(params: {
    rowId: string
    metadata: Partial<TwitterProfileContentEntity>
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
                      type: 'twitterProfile',
                  } as TwitterProfileContentEntity,
              }
            : {}),
    }
}

export class TwitterProfileEnrichmentLogic extends Logic<
    TwitterProfileEnrichmentLogicProps,
    Record<string, never>
> {
    constructor(deps: TwitterProfileEnrichmentLogicProps) {
        super({ deps, initialState: {} })
    }

    async enrich(
        payload: EnrichTwitterProfileContentInput,
        userId: string | null,
    ): Promise<EnrichContentResult> {
        const entityId = payload.entity_id?.trim()
        if (!entityId) {
            return {
                success: true,
                updated: false,
                message: 'No-op: missing entity_id',
            }
        }

        const row =
            await this.deps.storage.twitter.getTwitterProfileContentEntity(
                entityId,
            )

        if (!row || row.type !== 'twitterProfile') {
            return {
                success: true,
                updated: false,
                message: 'No-op: Twitter profile entity not found',
            }
        }

        const metadata = toTwitterProfileMetadata(row.metadata)
        const authorHandle = metadata.author_handle?.trim()
        const profileMedia = (
            Array.isArray(metadata.media) ? metadata.media : []
        ).filter(
            (entry): entry is AvatarMediaEntry | BannerMediaEntry =>
                entry.type === 'avatar' || entry.type === 'banner',
        )

        if (!authorHandle || profileMedia.length === 0) {
            return {
                success: true,
                updated: false,
                message: 'No-op: twitter profile already enriched',
            }
        }

        const analysis = await this.analyzeTwitterProfileMedia({
            userId,
            media: profileMedia,
            authorHandle,
            entityId: row.id,
        })

        const awaitedMetadata: Partial<TwitterProfileContentEntity> = {
            ...metadata,
            media: analysis.media,
        }
        const requiredOutput = buildTwitterProfileOutput({
            rowId: row.id,
            metadata: awaitedMetadata,
            updated: analysis.updated,
            message: analysis.updated
                ? undefined
                : 'No-op: twitter profile already enriched',
            includeEntity: payload.waitForEnrichment,
        })

        const requiredPromise = (async (): Promise<EnrichContentOutput> => {
            if (analysis.updated) {
                await this.deps.pageInteractions.patchContentEntityMetadata({
                    contentEntityId: row.id,
                    patch: {
                        media: analysis.media,
                    },
                })
            }

            return requiredOutput
        })()

        const backgroundPromise = (async (): Promise<EnrichContentOutput> => {
            const uploaded = await this.persistTwitterProfileMedia({
                media: analysis.media,
                authorHandle,
                entityId: row.id,
            })
            await requiredPromise

            return buildTwitterProfileOutput({
                rowId: row.id,
                metadata: awaitedMetadata,
                updated: analysis.updated || uploaded,
                message:
                    analysis.updated || uploaded
                        ? undefined
                        : 'No-op: twitter profile already enriched',
            })
        })()

        if (!payload.waitForEnrichment) {
            return backgroundPromise
        }

        return this.deps.createDeferredEnrichContentResult({
            requiredResult: requiredPromise,
            backgroundResult: backgroundPromise,
        })
    }

    private async analyzeTwitterProfileMedia(params: {
        userId: string | null
        media: TwitterProfileMediaEntry[]
        authorHandle: string
        entityId: string
    }): Promise<{
        media: TwitterProfileMediaEntry[]
        updated: boolean
    }> {
        if (!this.deps.services.openRouter) {
            return {
                media: params.media,
                updated: false,
            }
        }

        let updated = false

        const media = await Promise.all(
            params.media.map(async (entry) => {
                if (
                    entry.description?.trim().length ||
                    !entry.original_url?.trim()
                ) {
                    return entry
                }

                try {
                    const description =
                        await this.deps.analyzeRemoteImageForIndexing(
                            entry.original_url,
                        )

                    if (!description) {
                        return entry
                    }

                    updated = true
                    return {
                        ...entry,
                        description,
                    }
                } catch (error) {
                    this.deps.services.logger.error(
                        'Failed to analyze Twitter profile image',
                        {
                            imageType: entry.type,
                            authorHandle: params.authorHandle,
                            error,
                        },
                    )
                    this.deps.reportAsyncEnrichmentIssue({
                        backendSentry: this.deps.services.backendSentry,
                        error,
                        contentType: 'twitterProfile',
                        stage: 'analyze-image',
                        entityId: params.entityId,
                        userId: params.userId,
                        extras: {
                            authorHandle: params.authorHandle,
                            mediaType: entry.type,
                        },
                    })
                    return entry
                }
            }),
        )

        return { media, updated }
    }

    private async persistTwitterProfileMedia(params: {
        media: TwitterProfileMediaEntry[]
        authorHandle: string
        entityId: string
    }): Promise<boolean> {
        let uploaded = false

        await Promise.all(
            params.media.map(async (media) => {
                const assetPath =
                    media.type === 'avatar'
                        ? getTwitterProfileAvatarAssetPath(params.entityId)
                        : getTwitterProfileBannerAssetPath(params.entityId)

                const assetExists = await this.deps.hasStoredImageAssetPath({
                    assetPath,
                })
                if (assetExists) {
                    return
                }
                if (media.type === 'banner' && !media.original_url?.trim()) {
                    return
                }

                try {
                    if (media.type === 'avatar') {
                        await this.deps.uploadRemoteAvatar({
                            sourceUrls: [
                                media.original_url,
                                this.deps.buildUnavatarUrl(params.authorHandle),
                            ],
                            assetPath,
                        })
                    } else {
                        await this.deps.uploadTwitterProfileImageAsset({
                            media,
                            assetPath,
                        })
                    }
                    uploaded = true
                } catch (uploadError) {
                    this.deps.services.logger.error(
                        'Failed to upload Twitter profile image',
                        {
                            imageType: media.type,
                            authorHandle: params.authorHandle,
                            error: uploadError,
                        },
                    )
                }
            }),
        )

        return uploaded
    }
}
