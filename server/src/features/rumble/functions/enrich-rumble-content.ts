import type { EnrichContentOutput } from '@app/common/features/cloud-functions/services/types'
import type {
    AvatarMediaEntry,
    RumbleChannelContentEntity,
    RumbleContentEntity,
} from '@app/common/features/page-interactions/types'
import { getRumbleChannelExternalIdFromUrl } from '@app/common/utils/url-utils/rumble-url'
import type { FunctionHandlerDeps } from '../../../functions/types'
import { reportAsyncEnrichmentIssue } from '../../../utils/async-enrichment-error-reporting'
import {
    getRumbleChannelAvatarAssetPath,
    getRumbleVideoThumbnailAssetPath,
} from '../utils/image-assets'
import { toRumbleChannelEntity } from '../utils/to-rumble-channel-entity'

export interface EnrichRumbleContentInput {
    entity_id: string
    waitForEnrichment?: boolean
}

function getChannelAvatarUrl(
    channel: Partial<RumbleChannelContentEntity> | null | undefined,
): string | undefined {
    return channel?.media
        ?.find((entry): entry is AvatarMediaEntry => entry.type === 'avatar')
        ?.original_url?.trim()
}

/**
 * Stores a channel avatar in our image storage under the channel entity id.
 * Returns whether it uploaded one.
 */
async function storeRumbleChannelAvatar(params: {
    deps: FunctionHandlerDeps
    channelContentId: string
    avatarUrl: string | undefined
}): Promise<boolean> {
    const avatarUrl = params.avatarUrl?.trim()
    if (!avatarUrl) {
        return false
    }
    const assetPath = getRumbleChannelAvatarAssetPath(params.channelContentId)
    if (
        await params.deps.socialProfileAssetsWorkflow.hasStoredImageAssetPath({
            deps: params.deps,
            assetPath,
        })
    ) {
        return false
    }
    try {
        await params.deps.socialProfileAssetsWorkflow.uploadRemoteProfileImageAssetFromSources(
            {
                deps: params.deps,
                sourceUrls: [avatarUrl],
                assetPath,
            },
        )
        return true
    } catch (error) {
        reportAsyncEnrichmentIssue({
            backendSentry: params.deps.services.backendSentry,
            error,
            contentType: 'rumbleChannel',
            stage: 'download-rumble-channel-avatar',
            entityId: params.channelContentId,
            userId: params.deps.userId,
            extras: { originalUrl: avatarUrl, assetPath },
        })
        return false
    }
}

/**
 * Stores the video thumbnail as a global image asset keyed by the video's
 * entity id and records it in `thumbnail.asset_id`. Returns the media to
 * persist when it changed.
 */
async function storeRumbleVideoThumbnail(params: {
    deps: FunctionHandlerDeps
    entityId: string
    metadata: Partial<RumbleContentEntity>
}): Promise<RumbleContentEntity['media'] | undefined> {
    const media = Array.isArray(params.metadata.media)
        ? params.metadata.media
        : []
    const videoIndex = media.findIndex((entry) => entry.type === 'video')
    const video = videoIndex >= 0 ? media[videoIndex] : undefined
    const thumbnail = video?.type === 'video' ? video.thumbnail : undefined
    const thumbnailUrl = thumbnail?.original_url?.trim()
    if (!video || !thumbnail || !thumbnailUrl) {
        return undefined
    }

    const assetId = params.entityId
    const assetPath = getRumbleVideoThumbnailAssetPath(assetId)
    const nextMedia = media.map((entry, index) =>
        index === videoIndex
            ? { ...video, thumbnail: { ...thumbnail, asset_id: assetId } }
            : entry,
    )
    if (
        await params.deps.socialProfileAssetsWorkflow.hasStoredImageAssetPath({
            deps: params.deps,
            assetPath,
        })
    ) {
        return thumbnail.asset_id === assetId ? undefined : nextMedia
    }
    try {
        await params.deps.mediaEnrichmentWorkflow.uploadRemoteImageWithRailwayFallback(
            {
                deps: params.deps,
                sourceUrl: thumbnailUrl,
                storagePath: `images/${assetPath}`,
                contentType: 'rumble',
                entityId: params.entityId,
                userId: params.deps.userId ?? undefined,
                optimizeStage: 'optimize-rumble-thumbnail',
                fetchFailureMessage: 'Rumble thumbnail fetch failed',
            },
        )
        return nextMedia
    } catch (error) {
        reportAsyncEnrichmentIssue({
            backendSentry: params.deps.services.backendSentry,
            error,
            contentType: 'rumble',
            stage: 'download-rumble-thumbnail',
            entityId: params.entityId,
            userId: params.deps.userId,
            extras: { originalUrl: thumbnailUrl, assetPath },
        })
        return undefined
    }
}

/**
 * Saves the video's author as a shared `rumbleChannel` entity and links it
 * back through `channel_content_id`. An existing channel entity is reused
 * without fetching the channel page again.
 */
async function ensureRumbleChannelSaved(params: {
    deps: FunctionHandlerDeps
    authorUrl: string
}): Promise<{ channelContentId?: string; avatarUrl?: string }> {
    const externalId = getRumbleChannelExternalIdFromUrl(params.authorUrl)
    if (!externalId) {
        return {}
    }

    const existingChannel =
        await params.deps.storage.pageInteractions.getContentEntityByExternalId(
            externalId,
            params.deps.userId ?? '',
        )
    if (existingChannel?.type === 'rumbleChannel') {
        return {
            channelContentId: existingChannel.id,
            avatarUrl: getChannelAvatarUrl(existingChannel),
        }
    }

    const channel = toRumbleChannelEntity(
        await params.deps.services.rumble.fetchChannel(params.authorUrl),
    )
    const saveResult =
        await params.deps.pageInteractionsRuntimeWorkflow.saveContentEntity(
            {
                data: channel,
                skipUserLibrary: true,
                skipBilling: true,
            },
            params.deps,
        )
    return {
        channelContentId: (saveResult.entity as { id?: string }).id,
        avatarUrl: getChannelAvatarUrl(channel),
    }
}

export async function enrichRumbleContent(
    payload: EnrichRumbleContentInput,
    deps: FunctionHandlerDeps,
): Promise<EnrichContentOutput> {
    const row = await deps.storage.contentEnrichment.getContentEntity(
        payload.entity_id,
    )
    if (!row || row.type !== 'rumble') {
        return {
            success: true,
            updated: false,
            message: 'No-op: Rumble video not found',
        }
    }

    const metadata = (row.metadata ?? {}) as Partial<RumbleContentEntity>
    const storedThumbnailMedia = await storeRumbleVideoThumbnail({
        deps,
        entityId: row.id,
        metadata,
    })
    let patch: Partial<RumbleContentEntity> = storedThumbnailMedia
        ? { media: storedThumbnailMedia }
        : {}
    let message: string | undefined

    const authorUrl = metadata.author_url?.trim()
    if (metadata.channel_content_id) {
        await storeRumbleChannelAvatar({
            deps,
            channelContentId: metadata.channel_content_id,
            avatarUrl: metadata.channel_avatar_url,
        })
    } else if (authorUrl) {
        try {
            const { channelContentId, avatarUrl } =
                await ensureRumbleChannelSaved({
                    deps,
                    authorUrl,
                })
            if (channelContentId) {
                patch = {
                    ...patch,
                    channel_content_id: channelContentId,
                    ...(avatarUrl ? { channel_avatar_url: avatarUrl } : {}),
                }
                await storeRumbleChannelAvatar({
                    deps,
                    channelContentId,
                    avatarUrl,
                })
            }
        } catch (error) {
            reportAsyncEnrichmentIssue({
                backendSentry: deps.services.backendSentry,
                error,
                contentType: 'rumble',
                stage: 'save-rumble-channel',
                entityId: row.id,
                userId: deps.userId,
                extras: { authorUrl },
            })
            message = 'Rumble channel could not be saved'
        }
    }

    if (Object.keys(patch).length === 0) {
        return {
            success: true,
            updated: false,
            ...(message ? { message } : {}),
        }
    }
    await deps.storage.pageInteractions.patchContentEntityMetadata({
        contentEntityId: row.id,
        patch,
    })
    return {
        success: true,
        updated: true,
        ...(message ? { message } : {}),
        ...(payload.waitForEnrichment
            ? {
                  entity: {
                      ...metadata,
                      ...patch,
                      id: row.id,
                      type: 'rumble',
                  } as RumbleContentEntity,
              }
            : {}),
    }
}

/** Stores the avatar of a Rumble channel saved on its own. */
export async function enrichRumbleChannelContent(
    payload: EnrichRumbleContentInput,
    deps: FunctionHandlerDeps,
): Promise<EnrichContentOutput> {
    const row = await deps.storage.contentEnrichment.getContentEntity(
        payload.entity_id,
    )
    if (!row || row.type !== 'rumbleChannel') {
        return {
            success: true,
            updated: false,
            message: 'No-op: Rumble channel not found',
        }
    }
    const updated = await storeRumbleChannelAvatar({
        deps,
        channelContentId: row.id,
        avatarUrl: getChannelAvatarUrl(
            row.metadata as Partial<RumbleChannelContentEntity> | null,
        ),
    })
    return { success: true, updated }
}
