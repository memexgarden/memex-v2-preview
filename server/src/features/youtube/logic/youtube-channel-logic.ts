import type {
    AvatarMediaEntry,
    BannerMediaEntry,
    YoutubeChannelContentEntity,
    YoutubeChannelImage,
} from '@app/common/features/page-interactions/types'
import type { EnrichContentOutput } from '@app/common/features/cloud-functions/services/types'
import { generateUUID } from '@app/common/utils/generate-uuid'
import { Logic } from '@app/common/features/core/logic/logic'
import type { FunctionHandlerDeps } from '../../../functions/types'

export type EnrichYoutubeChannelContentInput = {
    entity_id?: string
    waitForEnrichment?: boolean
}

type YoutubeChannelAppDeps = Pick<FunctionHandlerDeps, 'services' | 'storage'>

type YoutubeChannelLogicDeps = YoutubeChannelAppDeps & {
    hasStoredImageAssetPath: (params: {
        deps: YoutubeChannelAppDeps
        assetPath: string
    }) => Promise<boolean>
    uploadRemoteProfileImageAssetFromSources: (params: {
        deps: YoutubeChannelAppDeps
        sourceUrls: Array<string | undefined>
        assetPath: string
    }) => Promise<unknown>
}

type YoutubeChannelMediaEntry = AvatarMediaEntry | BannerMediaEntry

function mergeYoutubeChannelMetadata(params: {
    base: Partial<YoutubeChannelContentEntity>
    overlay: Partial<YoutubeChannelContentEntity>
}): Partial<YoutubeChannelContentEntity> {
    return {
        ...params.base,
        ...params.overlay,
        title: trimToUndefined(params.overlay.title) ?? params.base.title,
        description:
            typeof params.overlay.description === 'string'
                ? params.overlay.description
                : params.base.description,
        channel_handle:
            trimToUndefined(params.overlay.channel_handle) ??
            params.base.channel_handle,
        country:
            trimToUndefined(params.overlay.country)?.toLowerCase() ??
            params.base.country,
        avatar:
            Array.isArray(params.overlay.avatar) &&
            params.overlay.avatar.length > 0
                ? params.overlay.avatar
                : params.base.avatar,
        banner:
            Array.isArray(params.overlay.banner) &&
            params.overlay.banner.length > 0
                ? params.overlay.banner
                : params.base.banner,
    }
}

function toYoutubeChannelMetadata(
    metadata: unknown,
): Partial<YoutubeChannelContentEntity> {
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
        return {}
    }

    return metadata as Partial<YoutubeChannelContentEntity>
}

function trimToUndefined(value: unknown): string | undefined {
    if (typeof value !== 'string') {
        return undefined
    }
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : undefined
}

function pickLargestImage(
    images: YoutubeChannelImage[] | undefined,
): YoutubeChannelImage | undefined {
    if (!Array.isArray(images) || images.length === 0) {
        return undefined
    }

    return [...images].sort((left, right) => {
        const widthDiff = (right.width ?? 0) - (left.width ?? 0)
        if (widthDiff !== 0) {
            return widthDiff
        }

        return (right.height ?? 0) - (left.height ?? 0)
    })[0]
}

function needsYoutubeChannelInfo(
    metadata: Partial<YoutubeChannelContentEntity>,
) {
    return (
        !trimToUndefined(metadata.title) ||
        typeof metadata.description !== 'string' ||
        !Array.isArray(metadata.avatar) ||
        metadata.avatar.length === 0 ||
        !Array.isArray(metadata.banner) ||
        metadata.banner.length === 0
    )
}

function getYoutubeChannelAvatarAssetPath(contentEntityId: string): string {
    return `avatars/youtube-channel/${contentEntityId}`
}

function getYoutubeChannelBannerAssetPath(contentEntityId: string): string {
    return `banners/youtube-channel/${contentEntityId}`
}

function buildYoutubeChannelMedia(params: {
    contentEntityId: string
    metadata: Partial<YoutubeChannelContentEntity>
}): YoutubeChannelMediaEntry[] {
    const avatar = pickLargestImage(params.metadata.avatar)
    const banner = pickLargestImage(params.metadata.banner)
    const nextMedia: YoutubeChannelMediaEntry[] = []

    if (avatar?.url?.trim()) {
        nextMedia.push({
            type: 'avatar',
            asset_id: params.contentEntityId,
            original_url: avatar.url.trim(),
        })
    }
    if (banner?.url?.trim()) {
        nextMedia.push({
            type: 'banner',
            asset_id: params.contentEntityId,
            original_url: banner.url.trim(),
        })
    }

    return nextMedia
}

function buildYoutubeChannelOutput(params: {
    rowId: string
    metadata: Partial<YoutubeChannelContentEntity>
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
                      type: 'youtubeChannel',
                  } as YoutubeChannelContentEntity,
              }
            : {}),
    }
}

async function persistYoutubeChannelMedia(params: {
    deps: YoutubeChannelLogicDeps
    contentEntityId: string
    media: YoutubeChannelMediaEntry[]
}): Promise<boolean> {
    let uploaded = false

    await Promise.all(
        params.media.map(async (entry) => {
            const assetPath =
                entry.type === 'avatar'
                    ? getYoutubeChannelAvatarAssetPath(params.contentEntityId)
                    : getYoutubeChannelBannerAssetPath(params.contentEntityId)
            const alreadyUploaded = await params.deps.hasStoredImageAssetPath({
                deps: params.deps,
                assetPath,
            })

            if (alreadyUploaded || !trimToUndefined(entry.original_url)) {
                return
            }

            await params.deps.uploadRemoteProfileImageAssetFromSources({
                deps: params.deps,
                sourceUrls: [entry.original_url],
                assetPath,
            })
            uploaded = true
        }),
    )

    return uploaded
}

async function fetchYoutubeChannelMetadata(params: {
    deps: YoutubeChannelLogicDeps
    channelId: string | null
    metadata: Partial<YoutubeChannelContentEntity>
}): Promise<Partial<YoutubeChannelContentEntity>> {
    const channelId = params.channelId?.trim()
    if (!channelId || !needsYoutubeChannelInfo(params.metadata)) {
        return params.metadata
    }

    const channelInfo =
        await params.deps.services.youtubeChannels.fetchChannelInfo(channelId)
    return mergeYoutubeChannelMetadata({
        base: params.metadata,
        overlay: {
            title: channelInfo.title?.trim() || channelId,
            description: channelInfo.description?.trim() || '',
            channel_handle: channelInfo.channelHandle?.trim(),
            country: channelInfo.country?.trim().toLowerCase(),
            avatar: channelInfo.avatar,
            banner: channelInfo.banner,
        },
    })
}

export class YoutubeChannelLogic extends Logic<
    YoutubeChannelLogicDeps,
    Record<string, never>
> {
    constructor(deps: YoutubeChannelLogicDeps) {
        super({ deps, initialState: {} })
    }

    async getChannelData(
        channelId: string,
    ): Promise<YoutubeChannelContentEntity> {
        const channelInfo =
            await this.deps.services.youtubeChannels.fetchChannelInfo(channelId)
        const normalizedChannelId = channelInfo.id.trim() || channelId.trim()
        const now = Date.now()

        return {
            id: generateUUID(),
            type: 'youtubeChannel',
            external_id: normalizedChannelId,
            title: channelInfo.title?.trim() || normalizedChannelId,
            description: channelInfo.description?.trim() || '',
            channel_handle: channelInfo.channelHandle?.trim(),
            country: channelInfo.country?.trim().toLowerCase(),
            avatar: channelInfo.avatar,
            banner: channelInfo.banner,
            url: `https://www.youtube.com/channel/${normalizedChannelId}`,
            created_at: now,
            updated_at: now,
        }
    }

    async enrich(
        payload: EnrichYoutubeChannelContentInput,
    ): Promise<EnrichContentOutput> {
        const deps = this.deps
        const entityId = payload.entity_id?.trim()
        if (!entityId) {
            return {
                success: true,
                updated: false,
                message: 'No-op: missing entity_id',
            }
        }

        const row = await deps.storage.youtube.getContentEntity(entityId)

        if (!row || row.type !== 'youtubeChannel') {
            return {
                success: true,
                updated: false,
                message: 'No-op: YouTube channel entity not found',
            }
        }

        const metadata = await fetchYoutubeChannelMetadata({
            deps,
            channelId: row.external_id,
            metadata: toYoutubeChannelMetadata(row.metadata),
        })
        const nextMedia = buildYoutubeChannelMedia({
            contentEntityId: row.id,
            metadata,
        })
        const currentStoredMetadata = toYoutubeChannelMetadata(row.metadata)
        const mediaChanged =
            JSON.stringify(currentStoredMetadata.media ?? []) !==
            JSON.stringify(nextMedia)
        const metadataChanged =
            JSON.stringify({
                title: currentStoredMetadata.title,
                description: currentStoredMetadata.description,
                channel_handle: currentStoredMetadata.channel_handle,
                avatar: currentStoredMetadata.avatar,
                banner: currentStoredMetadata.banner,
            }) !==
            JSON.stringify({
                title: metadata.title,
                description: metadata.description,
                channel_handle: metadata.channel_handle,
                avatar: metadata.avatar,
                banner: metadata.banner,
            })
        const nextAvatarPath = nextMedia.some(
            (entry) => entry.type === 'avatar',
        )
            ? getYoutubeChannelAvatarAssetPath(row.id)
            : undefined
        const avatarPathChanged =
            nextAvatarPath != null &&
            currentStoredMetadata.avatar_path !== nextAvatarPath

        if (nextMedia.length === 0) {
            return buildYoutubeChannelOutput({
                rowId: row.id,
                metadata,
                updated: false,
                message: 'No-op: youtube channel already enriched',
                includeEntity: payload.waitForEnrichment,
            })
        }

        if (metadataChanged || mediaChanged || avatarPathChanged) {
            await deps.storage.pageInteractions.patchContentEntityMetadata({
                contentEntityId: row.id,
                patch: {
                    ...(metadataChanged
                        ? {
                              title: metadata.title,
                              description: metadata.description,
                              channel_handle: metadata.channel_handle,
                              avatar: metadata.avatar,
                              banner: metadata.banner,
                          }
                        : {}),
                    ...(mediaChanged ? { media: nextMedia } : {}),
                    ...(avatarPathChanged
                        ? { avatar_path: nextAvatarPath }
                        : {}),
                },
            })
        }

        const uploaded = await persistYoutubeChannelMedia({
            deps,
            contentEntityId: row.id,
            media: nextMedia,
        })

        return buildYoutubeChannelOutput({
            rowId: row.id,
            metadata: {
                ...metadata,
                media: nextMedia,
                ...(nextAvatarPath ? { avatar_path: nextAvatarPath } : {}),
            },
            updated:
                metadataChanged ||
                mediaChanged ||
                avatarPathChanged ||
                uploaded,
            message:
                metadataChanged || mediaChanged || avatarPathChanged || uploaded
                    ? undefined
                    : 'No-op: youtube channel already enriched',
            includeEntity: payload.waitForEnrichment,
        })
    }
}
