import {
    type ContentTypeRenderParams,
    type ContentTypeRenderSpec,
} from './render-spec'
import type {
    AvatarMediaEntry,
    VideoMediaEntry,
} from '@app/common/features/page-interactions/types'
import type {
    RumbleChannelContentEntity,
    RumbleContentEntity,
} from '@app/common/features/page-interactions/types'
import { getVideoMediaDurationSeconds } from './video-duration'
import { formatDateTime } from '../result-cards/utils/format-search-result-date'
import { getGlobalImageAssetPath, getPublicAssetUrl } from '@/utils/image-url'
import { ProfileCardContent } from './profile-card'
import { applyAdaptiveTextBodyShrink } from './render-spec'
import { SocialAuthorHeader } from './social-author-header'
import { VideoTextContent } from './video-text'
import { VideoThumbnailPreview } from './video-thumbnail-preview'
import {
    describeProfileTextBodyForView,
    describeVideoTextBodyForView,
} from './list-text-body-layouts'

const getRumbleChannelAvatarUrl = (
    channelContentId: string | undefined,
    runtimeConfig: ContentTypeRenderParams['runtimeConfig'],
): string | undefined =>
    channelContentId?.trim()
        ? getPublicAssetUrl(
              {
                  path: `images/avatars/rumble-channel/${channelContentId.trim()}`,
              },
              runtimeConfig,
          )
        : undefined
function getPrimaryRumbleVideo(
    entity: RumbleContentEntity,
): VideoMediaEntry | undefined {
    return entity.media?.find(
        (entry): entry is VideoMediaEntry => entry.type === 'video',
    )
}
export const renderRumbleResultCardContent = (
    params: ContentTypeRenderParams,
): ContentTypeRenderSpec => {
    const {
        bgModules,
        matchedMediaIndices,
        query,
        shouldShowPendingAuthorImageLoading,
        snippets,
        previewChunkMatches,
        viewMode,
    } = params
    const entity = params.entity as RumbleContentEntity
    const video = getPrimaryRumbleVideo(entity)
    const durationInSeconds = video
        ? getVideoMediaDurationSeconds(video)
        : undefined
    const thumbnailAssetId = video?.thumbnail?.asset_id?.trim()
    const remoteThumbnailUrl = video?.thumbnail?.original_url
    const storedThumbnailUrl = thumbnailAssetId
        ? getPublicAssetUrl(
              { path: getGlobalImageAssetPath(thumbnailAssetId) },
              params.runtimeConfig,
          )
        : undefined
    const thumbnailUrl = storedThumbnailUrl ?? remoteThumbnailUrl
    const storedChannelAvatarUrl = getRumbleChannelAvatarUrl(
        entity.channel_content_id,
        params.runtimeConfig,
    )
    const spec: ContentTypeRenderSpec = {
        tooltip:
            params.initialTooltip ||
            `Saved ${formatDateTime(entity.created_at)}`,
        media: thumbnailUrl ? (
            <div
                data-media-match={
                    matchedMediaIndices.has(0) ? 'true' : undefined
                }
                data-video-preview="true"
                className="f3-ThumbnailContainer group/video relative block w-full aspect-video overflow-hidden bg-card cursor-pointer"
            >
                <VideoThumbnailPreview
                    thumbnailUrl={thumbnailUrl}
                    thumbnailFallbackUrls={
                        storedThumbnailUrl && remoteThumbnailUrl
                            ? [remoteThumbnailUrl]
                            : undefined
                    }
                    alt={entity.title || 'Rumble video'}
                    durationInSeconds={durationInSeconds}
                    bgModules={bgModules}
                />
            </div>
        ) : null,
    }
    applyAdaptiveTextBodyShrink(spec, params)
    spec.pretextTextBody = describeVideoTextBodyForView({
        viewMode,
        description: entity.description,
        snippets,
        chunkMatches: previewChunkMatches,
    })
    spec.children = ({
        isCompact,
        textBodyRef,
        isTextBodyClamped,
        collapsedTextLines,
        listMetadataTags,
    }) => (
        <>
            <SocialAuthorHeader
                isAuthorImageLoading={
                    shouldShowPendingAuthorImageLoading ||
                    (params.isStreamingImport === true &&
                        !storedChannelAvatarUrl &&
                        !entity.channel_avatar_url)
                }
                authorImageUrl={
                    storedChannelAvatarUrl ?? entity.channel_avatar_url
                }
                authorImageFallbackUrl={
                    storedChannelAvatarUrl
                        ? entity.channel_avatar_url
                        : undefined
                }
                authorName={entity.title || 'Rumble video'}
                metadataParts={[entity.author_name]}
                platformIcon="rumbleLogo"
                metadataIconSize="14px"
                showAvatarPlatformBadge={false}
                query={query}
                viewMode={viewMode}
                bgModules={bgModules}
            />
            <VideoTextContent
                description={entity.description}
                snippets={snippets}
                query={query}
                isCompact={isCompact}
                textBodyRef={textBodyRef}
                isTextBodyClamped={isTextBodyClamped}
                collapsedTextLines={collapsedTextLines}
                chunkMatches={previewChunkMatches}
                viewMode={viewMode}
                listMetadataTags={listMetadataTags}
            />
        </>
    )
    return spec
}
export const renderRumbleChannelResultCardContent = (
    params: ContentTypeRenderParams,
): ContentTypeRenderSpec => {
    const entity = params.entity as RumbleChannelContentEntity
    const avatar = entity.media?.find(
        (entry): entry is AvatarMediaEntry => entry.type === 'avatar',
    )
    const spec: ContentTypeRenderSpec = {
        actionsPosition: 'top-right',
        tooltip:
            params.initialTooltip ||
            `Saved ${formatDateTime(entity.created_at)}`,
    }
    applyAdaptiveTextBodyShrink(spec, params)
    spec.pretextTextBody = describeProfileTextBodyForView({
        viewMode: params.viewMode,
        text: entity.description,
        snippets: params.snippets,
        chunkMatches: params.previewChunkMatches,
    })
    spec.children = ({
        isCompact,
        textBodyRef,
        isTextBodyClamped,
        collapsedTextLines,
        listMetadataTags,
    }) => (
        <ProfileCardContent
            isAuthorImageLoading={params.shouldShowPendingAuthorImageLoading}
            hideBanner
            avatarUrl={
                avatar?.original_url
                    ? getRumbleChannelAvatarUrl(entity.id, params.runtimeConfig)
                    : undefined
            }
            avatarFallbackUrl={avatar?.original_url}
            authorName={entity.title?.trim() || 'Rumble channel'}
            authorHandle={entity.channel_path?.split('/').pop()}
            platformIcon="rumbleLogo"
            description={entity.description}
            query={params.query}
            snippets={params.snippets}
            chunkMatches={params.previewChunkMatches}
            viewMode={params.viewMode}
            isCompact={isCompact}
            bgModules={params.bgModules}
            textBodyRef={textBodyRef}
            isTextBodyClamped={isTextBodyClamped}
            collapsedTextLines={collapsedTextLines}
            listMetadataTags={listMetadataTags}
        />
    )
    return spec
}
