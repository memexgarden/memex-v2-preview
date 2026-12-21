import {
    type ContentTypeRenderParams,
    type ContentTypeRenderSpec,
} from './render-spec'
import type { ResultCardViewMode } from '../result-cards/logic'
import { SearchResultEntity, SearchSnippet } from '../search-container/logic'
import { ExtUIContextType } from '@/ui-scripts/types'
import { type ReactNode } from 'react'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { YoutubeChannelContentEntity } from '@app/common/features/page-interactions/types'
import { formatDateTime } from '../result-cards/utils/format-search-result-date'
import {
    getYoutubeChannelCardBannerUrl,
    getYoutubeChannelDirectAvatarUrl,
    getYoutubeChannelDirectBannerUrl,
    getYoutubeChannelStoredAvatarUrl,
    getYoutubeChannelStoredBannerUrl,
} from '../result-cards/youtube-utils'
import { CachedImage } from './image'
import { ProfileCardContent } from './profile-card'
import { describeProfileTextBodyForView } from './list-text-body-layouts'
import { applyAdaptiveTextBodyShrink } from './render-spec'
type ShrinkableTextBodyRenderProps = {
    textBodyRef?: React.Ref<HTMLDivElement>
    isTextBodyClamped?: boolean
    isPreviewCollapsed?: boolean
    collapsedTextLines?: number
}
type YoutubeChannelProfileImageUrls = {
    avatarUrl?: string
    avatarFallbackUrl?: string
    avatarFallbackUrls?: string[]
    bannerUrl?: string
    bannerFallbackUrl?: string
    bannerFallbackUrls?: string[]
}
export const getYoutubeChannelProfileImageUrls = (
    entity: YoutubeChannelContentEntity,
    runtimeConfig: ContentTypeRenderParams['runtimeConfig'],
): YoutubeChannelProfileImageUrls => {
    const avatarAssetId = entity.media
        ?.find((entry) => entry.type === 'avatar')
        ?.asset_id?.trim()
    const bannerAssetId = entity.media
        ?.find((entry) => entry.type === 'banner')
        ?.asset_id?.trim()
    const avatarChannelAssetId =
        avatarAssetId || entity.id || entity.external_id?.trim()
    const bannerSourceUrl = getYoutubeChannelCardBannerUrl(entity)
    const bannerChannelAssetId =
        bannerAssetId || (bannerSourceUrl ? entity.id : undefined)
    const bannerFallbackUrls = [
        bannerChannelAssetId
            ? getYoutubeChannelDirectBannerUrl(
                  bannerChannelAssetId,
                  runtimeConfig,
              )
            : undefined,
        bannerSourceUrl,
    ].filter((candidate): candidate is string => Boolean(candidate))
    return {
        avatarUrl: avatarChannelAssetId
            ? getYoutubeChannelStoredAvatarUrl(
                  avatarChannelAssetId,
                  runtimeConfig,
              )
            : undefined,
        avatarFallbackUrl: avatarChannelAssetId
            ? getYoutubeChannelDirectAvatarUrl(
                  avatarChannelAssetId,
                  runtimeConfig,
              )
            : undefined,
        bannerUrl: bannerChannelAssetId
            ? getYoutubeChannelStoredBannerUrl(
                  bannerChannelAssetId,
                  runtimeConfig,
              )
            : undefined,
        bannerFallbackUrls:
            bannerFallbackUrls.length > 0 ? bannerFallbackUrls : undefined,
    }
}
export const YoutubeChannelBannerMedia = ({
    imageUrls,
    shouldResolveImages,
    bgModules,
}: {
    imageUrls: YoutubeChannelProfileImageUrls
    shouldResolveImages?: boolean
    bgModules?: ExtUIContextType['bgModules']
}) => {
    if (!imageUrls.bannerUrl) {
        return null
    }
    return (
        <div
            className={cn(
                'f3-TwitterProfileBannerContainer w-full aspect-3/1 overflow-hidden bg-card',
            )}
        >
            <CachedImage
                src={imageUrls.bannerUrl}
                fallbackSrc={imageUrls.bannerFallbackUrl}
                fallbackSrcs={imageUrls.bannerFallbackUrls}
                component="img"
                shouldResolve={shouldResolveImages}
                bgModules={bgModules}
                className="w-full h-full object-cover block"
            />
        </div>
    )
}
export const YoutubeChannelContent = ({
    entity,
    runtimeConfig,
    showAuthorImageLoading = false,
    query = '',
    snippets = [],
    chunkMatches,
    shouldResolveImages,
    viewMode,
    isCompact = false,
    bgModules,
    textBodyRef,
    isTextBodyClamped,
    collapsedTextLines,
    listMetadataTags,
}: {
    entity: YoutubeChannelContentEntity
    runtimeConfig: ContentTypeRenderParams['runtimeConfig']
    showAuthorImageLoading?: boolean
    query?: string
    snippets?: SearchSnippet[]
    chunkMatches?: SearchResultEntity['searchChunkMatches']
    shouldResolveImages?: boolean
    viewMode?: ResultCardViewMode
    isCompact?: boolean
    bgModules?: ExtUIContextType['bgModules']
    listMetadataTags?: React.ReactNode
} & ShrinkableTextBodyRenderProps) => {
    const imageUrls = getYoutubeChannelProfileImageUrls(entity, runtimeConfig)
    return (
        <ProfileCardContent
            isAuthorImageLoading={showAuthorImageLoading}
            bannerUrl={imageUrls.bannerUrl}
            bannerFallbackUrl={imageUrls.bannerFallbackUrl}
            bannerFallbackUrls={imageUrls.bannerFallbackUrls}
            hideBanner={viewMode === 'list'}
            avatarUrl={imageUrls.avatarUrl}
            avatarFallbackUrl={imageUrls.avatarFallbackUrl}
            avatarFallbackUrls={imageUrls.avatarFallbackUrls}
            authorName={
                entity.title || entity.channel_handle || 'YouTube channel'
            }
            authorHandle={entity.channel_handle}
            platformIcon="youtubeLogo"
            description={entity.description}
            query={query}
            snippets={snippets}
            chunkMatches={chunkMatches}
            shouldResolveImages={shouldResolveImages}
            viewMode={viewMode}
            isCompact={isCompact}
            bgModules={bgModules}
            listMetadataTags={listMetadataTags}
            textBodyRef={textBodyRef}
            isTextBodyClamped={isTextBodyClamped}
            collapsedTextLines={collapsedTextLines}
        />
    )
}
export const renderYoutubeChannelResultCardContent = (
    params: ContentTypeRenderParams,
): ContentTypeRenderSpec => {
    const channelEntity = params.entity as YoutubeChannelContentEntity
    const spec: ContentTypeRenderSpec = {
        actionsPosition: 'top-right',
        suppressRowMediaPlaceholder: true,
        tooltip:
            params.initialTooltip ||
            `Saved ${formatDateTime(channelEntity.created_at)}`,
    }
    if (params.viewMode === 'list') {
        const youtubeChannelImageUrls = getYoutubeChannelProfileImageUrls(
            channelEntity,
            params.runtimeConfig,
        )
        if (youtubeChannelImageUrls.bannerUrl) {
            spec.media = (
                <YoutubeChannelBannerMedia
                    imageUrls={youtubeChannelImageUrls}
                    bgModules={params.bgModules}
                />
            )
        }
    }
    applyAdaptiveTextBodyShrink(spec, params)
    spec.pretextTextBody = describeProfileTextBodyForView({
        viewMode: params.viewMode,
        text: channelEntity.description,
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
        <YoutubeChannelContent
            entity={channelEntity}
            runtimeConfig={params.runtimeConfig}
            showAuthorImageLoading={params.shouldShowPendingAuthorImageLoading}
            query={params.query}
            snippets={params.snippets}
            chunkMatches={params.previewChunkMatches}
            viewMode={params.viewMode}
            isCompact={isCompact}
            textBodyRef={textBodyRef}
            isTextBodyClamped={isTextBodyClamped}
            collapsedTextLines={collapsedTextLines}
            listMetadataTags={listMetadataTags}
            bgModules={params.bgModules}
        />
    )
    return spec
}
