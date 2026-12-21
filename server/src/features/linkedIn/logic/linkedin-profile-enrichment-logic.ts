import { Logic } from '@app/common/features/core/logic/logic'
import type {
    AvatarMediaEntry,
    BannerMediaEntry,
    LinkedInCompanyContentEntity,
    LinkedInProfileContentEntity,
} from '@app/common/features/page-interactions/types'
import type { EnrichContentOutput } from '@app/common/features/cloud-functions/services/types'
import type { FunctionHandlerDeps } from '../../../functions/types'
import { reportAsyncEnrichmentIssue } from '../../../utils/async-enrichment-error-reporting'
import {
    getLinkedInCompanyBannerAssetPath,
    getLinkedInCompanyLogoAssetPath,
    getLinkedInProfileAvatarAssetPath,
    getLinkedInProfileBannerAssetPath,
} from '../utils/image-assets'

type LinkedInProfileMediaEntry = AvatarMediaEntry | BannerMediaEntry
type LinkedInProfileLikeType = 'linkedinProfile' | 'linkedinCompany'

function getLinkedInProfileImageAssetPath(params: {
    contentType: LinkedInProfileLikeType
    entityId: string
    mediaType: LinkedInProfileMediaEntry['type']
}): string {
    if (params.contentType === 'linkedinCompany') {
        return params.mediaType === 'avatar'
            ? getLinkedInCompanyLogoAssetPath(params.entityId)
            : getLinkedInCompanyBannerAssetPath(params.entityId)
    }
    return params.mediaType === 'avatar'
        ? getLinkedInProfileAvatarAssetPath(params.entityId)
        : getLinkedInProfileBannerAssetPath(params.entityId)
}

export type EnrichLinkedInProfileContentInput = {
    entity_id?: string
    waitForEnrichment?: boolean
}

function toLinkedInProfileMetadata(
    metadata: unknown,
): Partial<LinkedInProfileContentEntity> {
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
        return {}
    }

    return metadata as Partial<LinkedInProfileContentEntity>
}

function buildLinkedInProfileOutput(params: {
    rowId: string
    contentType: LinkedInProfileLikeType
    metadata: Partial<LinkedInProfileContentEntity>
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
                      type: params.contentType,
                  } as
                      | LinkedInProfileContentEntity
                      | LinkedInCompanyContentEntity,
              }
            : {}),
    }
}

function stripStoredAssetFields(
    entry: LinkedInProfileMediaEntry,
): LinkedInProfileMediaEntry {
    const { asset_id: _assetId, storage_path: _storagePath, ...rest } = entry
    return rest
}

type LinkedInProfileEnrichmentLogicDeps = {
    storage: Pick<FunctionHandlerDeps['storage'], 'linkedIn'>
    services: Pick<FunctionHandlerDeps['services'], 'backendSentry'>
    hasStoredImageAssetPath: (assetPath: string) => Promise<boolean>
    uploadRemoteProfileImageAssetFromSources: (params: {
        sourceUrls: string[]
        assetPath: string
    }) => Promise<unknown>
}

export class LinkedInProfileEnrichmentLogic extends Logic<
    LinkedInProfileEnrichmentLogicDeps,
    Record<string, never>
> {
    constructor(deps: LinkedInProfileEnrichmentLogicDeps) {
        super({ deps, initialState: {} })
    }

    private async enrichLinkedInProfileMedia(params: {
        userId: string | null
        contentType: LinkedInProfileLikeType
        entityId: string
        media: LinkedInProfileMediaEntry[]
    }): Promise<{ media: LinkedInProfileMediaEntry[]; updated: boolean }> {
        let updated = false

        const media = await Promise.all(
            params.media.map(async (entry) => {
                const nextEntry = stripStoredAssetFields(entry)
                if (!entry.original_url?.trim()) {
                    return nextEntry
                }

                const assetPath = getLinkedInProfileImageAssetPath({
                    contentType: params.contentType,
                    entityId: params.entityId,
                    mediaType: entry.type,
                })

                if (await this.deps.hasStoredImageAssetPath(assetPath)) {
                    return nextEntry
                }

                try {
                    await this.deps.uploadRemoteProfileImageAssetFromSources({
                        sourceUrls: [entry.original_url],
                        assetPath,
                    })
                    updated = true
                    return nextEntry
                } catch (error) {
                    reportAsyncEnrichmentIssue({
                        backendSentry: this.deps.services.backendSentry,
                        error,
                        contentType: params.contentType,
                        stage: 'download-linkedin-profile-image',
                        entityId: params.entityId,
                        userId: params.userId,
                        extras: {
                            mediaType: entry.type,
                            originalUrl: entry.original_url,
                            assetPath,
                        },
                    })
                    return nextEntry
                }
            }),
        )

        return { media, updated }
    }

    /**
     * Stores the avatar and banner of a LinkedIn profile, or the logo and banner
     * of a LinkedIn company, in our image storage under the entity id.
     */
    async enrichLinkedInProfileContent(
        payload: EnrichLinkedInProfileContentInput,
        userId: string | null,
    ): Promise<EnrichContentOutput> {
        const entityId = payload.entity_id?.trim()
        if (!entityId) {
            return {
                success: true,
                updated: false,
                message: 'No-op: missing entity_id',
            }
        }

        const row = await this.deps.storage.linkedIn.getContentEntity(entityId)

        if (
            !row ||
            (row.type !== 'linkedinProfile' && row.type !== 'linkedinCompany')
        ) {
            return {
                success: true,
                updated: false,
                message: 'No-op: LinkedIn profile entity not found',
            }
        }
        const contentType: LinkedInProfileLikeType = row.type

        const metadata = toLinkedInProfileMetadata(row.metadata)
        const profileMedia = (
            Array.isArray(metadata.media) ? metadata.media : []
        ).filter(
            (entry): entry is LinkedInProfileMediaEntry =>
                entry.type === 'avatar' || entry.type === 'banner',
        )

        if (profileMedia.length === 0) {
            return buildLinkedInProfileOutput({
                rowId: row.id,
                contentType,
                metadata,
                updated: false,
                message: 'No-op: linkedin profile has no media to enrich',
                includeEntity: payload.waitForEnrichment,
            })
        }

        const enriched = await this.enrichLinkedInProfileMedia({
            userId,
            contentType,
            entityId: row.id,
            media: profileMedia,
        })

        const nextMetadata: Partial<LinkedInProfileContentEntity> = {
            ...metadata,
            media: enriched.media,
        }

        return buildLinkedInProfileOutput({
            rowId: row.id,
            contentType,
            metadata: nextMetadata,
            updated: enriched.updated,
            message: enriched.updated
                ? undefined
                : 'No-op: linkedin profile media already enriched',
            includeEntity: payload.waitForEnrichment,
        })
    }
}
