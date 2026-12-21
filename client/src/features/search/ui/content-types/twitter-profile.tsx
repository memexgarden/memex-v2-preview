import {
    type ContentTypeRenderParams,
    type ContentTypeRenderSpec,
} from './render-spec'
import type { ResultCardViewMode } from '../result-cards/logic'
import { SearchResultEntity, SearchSnippet } from '../search-container/logic'
import { ExtUIContextType } from '@/ui-scripts/types'
import { type ReactNode } from 'react'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { TwitterProfileContentEntity } from '@app/common/features/page-interactions/types'
import { normalizeSocialAccountHandle } from '@app/common/features/social/utils/profile-assets'
import { getPublicAssetUrl } from '@/utils/image-url'
import { formatDateTime } from '../result-cards/utils/format-search-result-date'
import { CachedImage } from './image'
import { ProfileCardContent } from './profile-card'
import { describeProfileTextBodyForView } from './list-text-body-layouts'
import { applyAdaptiveTextBodyShrink } from './render-spec'
const getTwitterLegacyAvatarUrl = (
    authorHandle: string | null | undefined,
    runtimeConfig: ContentTypeRenderParams['runtimeConfig'],
): string | undefined => {
    const normalizedHandle = normalizeSocialAccountHandle(authorHandle)
    if (!normalizedHandle) {
        return undefined
    }
    return getPublicAssetUrl(
        {
            path: `images/avatars/twitter/${normalizedHandle}`,
        },
        runtimeConfig,
    )
}
const getTwitterLegacyBannerUrl = (
    authorHandle: string | null | undefined,
    runtimeConfig: ContentTypeRenderParams['runtimeConfig'],
): string | undefined => {
    const normalizedHandle = normalizeSocialAccountHandle(authorHandle)
    if (!normalizedHandle) {
        return undefined
    }
    return getPublicAssetUrl(
        {
            path: `images/banners/twitter/${normalizedHandle}`,
        },
        runtimeConfig,
    )
}
const getTwitterProfileAvatarUrl = (
    entity: TwitterProfileContentEntity,
    runtimeConfig: ContentTypeRenderParams['runtimeConfig'],
): string =>
    getPublicAssetUrl(
        {
            path: `images/avatars/twitter-profile/${entity.id}`,
        },
        runtimeConfig,
    )
const getTwitterProfileBannerUrl = (
    entity: TwitterProfileContentEntity,
    runtimeConfig: ContentTypeRenderParams['runtimeConfig'],
): string =>
    getPublicAssetUrl(
        {
            path: `images/banners/twitter-profile/${entity.id}`,
        },
        runtimeConfig,
    )
const getTwitterProfileMedia = (entity: TwitterProfileContentEntity) =>
    Array.isArray(entity.media) ? entity.media : []
type ShrinkableTextBodyRenderProps = {
    textBodyRef?: React.Ref<HTMLDivElement>
    isTextBodyClamped?: boolean
    isPreviewCollapsed?: boolean
    collapsedTextLines?: number
}
const getTwitterProfileBannerUrls = (
    entity: TwitterProfileContentEntity,
    runtimeConfig: ContentTypeRenderParams['runtimeConfig'],
) => {
    const storedBannerUrl = getTwitterProfileBannerUrl(entity, runtimeConfig)
    const legacyStoredBannerUrl = getTwitterLegacyBannerUrl(
        entity.author_handle,
        runtimeConfig,
    )
    const remoteBannerUrl = getTwitterProfileMedia(entity).find(
        (media) => media.type === 'banner',
    )?.original_url
    // The stored image by id comes first; the result payload URL is the fallback.
    return {
        bannerUrl: storedBannerUrl,
        bannerFallbackUrl: legacyStoredBannerUrl,
        bannerFallbackUrls: remoteBannerUrl ? [remoteBannerUrl] : [],
    }
}
export const TwitterProfileBannerMedia = ({
    entity,
    shouldResolveImages,
    bgModules,
    runtimeConfig,
}: {
    entity: TwitterProfileContentEntity
    shouldResolveImages?: boolean
    bgModules?: ExtUIContextType['bgModules']
    runtimeConfig: ContentTypeRenderParams['runtimeConfig']
}) => {
    const imageUrls = getTwitterProfileBannerUrls(entity, runtimeConfig)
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
export const TwitterProfileContent = ({
    entity,
    showAuthorImageLoading = false,
    query = '',
    snippets = [],
    chunkMatches,
    shouldResolveImages,
    footerAction,
    viewMode,
    isCompact = false,
    listMetadataTags,
    bgModules,
    textBodyRef,
    isTextBodyClamped,
    collapsedTextLines,
    runtimeConfig,
}: {
    entity: TwitterProfileContentEntity
    showAuthorImageLoading?: boolean
    query?: string
    snippets?: SearchSnippet[]
    chunkMatches?: SearchResultEntity['searchChunkMatches']
    shouldResolveImages?: boolean
    footerAction?: React.ReactNode
    viewMode?: ResultCardViewMode
    isCompact?: boolean
    bgModules?: ExtUIContextType['bgModules']
    listMetadataTags?: React.ReactNode
    runtimeConfig: ContentTypeRenderParams['runtimeConfig']
} & ShrinkableTextBodyRenderProps) => {
    const imageUrls = getTwitterProfileBannerUrls(entity, runtimeConfig)
    const media = getTwitterProfileMedia(entity)
    return (
        <ProfileCardContent
            isAuthorImageLoading={showAuthorImageLoading}
            bannerUrl={imageUrls.bannerUrl}
            bannerFallbackUrl={imageUrls.bannerFallbackUrl}
            bannerFallbackUrls={imageUrls.bannerFallbackUrls}
            hideBanner={viewMode === 'list'}
            avatarUrl={getTwitterProfileAvatarUrl(entity, runtimeConfig)}
            avatarFallbackUrl={getTwitterLegacyAvatarUrl(
                entity.author_handle,
                runtimeConfig,
            )}
            avatarFallbackUrls={[
                media.find((mediaEntry) => mediaEntry.type === 'avatar')
                    ?.original_url,
            ].filter((url): url is string => url != null)}
            authorName={entity.author_name || entity.author_handle}
            authorHandle={entity.author_handle}
            authorHandlePrefix="@"
            platformIcon="xLogo"
            description={entity.description}
            query={query}
            snippets={snippets}
            chunkMatches={chunkMatches}
            shouldResolveImages={shouldResolveImages}
            footerAction={footerAction}
            urlMappings={entity.bio_links}
            displayLinksWithoutProtocol
            autoLinkTwitterMentions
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
export const renderTwitterProfileResultCardContent = (
    params: ContentTypeRenderParams,
): ContentTypeRenderSpec => {
    const spec: ContentTypeRenderSpec = {
        actionsPosition: 'top-right',
        tooltip:
            params.initialTooltip ||
            `Saved ${formatDateTime(params.entity.created_at)}`,
    }
    if (params.viewMode === 'list') {
        spec.media = (
            <TwitterProfileBannerMedia
                entity={params.entity as TwitterProfileContentEntity}
                bgModules={params.bgModules}
                runtimeConfig={params.runtimeConfig}
            />
        )
    }
    applyAdaptiveTextBodyShrink(spec, params)
    spec.pretextTextBody = describeProfileTextBodyForView({
        viewMode: params.viewMode,
        text: (params.entity as TwitterProfileContentEntity).description,
        snippets: params.snippets,
        chunkMatches: params.previewChunkMatches,
        linkOptions: {
            urlMappings: (params.entity as TwitterProfileContentEntity)
                .bio_links,
            displayLinksWithoutProtocol: true,
            autoLinkTwitterMentions: true,
        },
    })
    spec.children = ({
        isCompact,
        textBodyRef,
        isTextBodyClamped,
        collapsedTextLines,
        listMetadataTags,
    }) => (
        <TwitterProfileContent
            entity={params.entity as TwitterProfileContentEntity}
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
            runtimeConfig={params.runtimeConfig}
        />
    )
    return spec
}
