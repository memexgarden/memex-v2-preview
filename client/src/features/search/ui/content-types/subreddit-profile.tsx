import { SubredditContentEntity } from '@app/common/features/page-interactions/types'

import { getPublicAssetUrl } from '@/utils/image-url'

import { type ReactNode } from 'react'

import { ExtUIContextType } from '@/ui-scripts/types'

import { SearchResultEntity, SearchSnippet } from '../search-container/logic'

import type { ResultCardViewMode } from '../result-cards/logic'

import { formatDateTime } from '../result-cards/utils/format-search-result-date'

import { ProfileCardContent } from './profile-card'
import { describeProfileTextBodyForView } from './list-text-body-layouts'
import {
    applyAdaptiveTextBodyShrink,
    type ContentTypeRenderParams,
    type ContentTypeRenderSpec,
} from './render-spec'

const getSubredditAvatarUrl = (
    subredditId: string,
    runtimeConfig: ContentTypeRenderParams['runtimeConfig'],
): string =>
    getPublicAssetUrl(
        { path: `images/avatars/reddit/${subredditId}` },
        runtimeConfig,
    )

const getSubredditBannerUrl = (
    subredditId: string,
    runtimeConfig: ContentTypeRenderParams['runtimeConfig'],
): string =>
    getPublicAssetUrl(
        { path: `images/banners/reddit/${subredditId}` },
        runtimeConfig,
    )

type ShrinkableTextBodyRenderProps = {
    textBodyRef?: React.Ref<HTMLDivElement>
    isTextBodyClamped?: boolean
    isPreviewCollapsed?: boolean
    collapsedTextLines?: number
}

export const SubredditProfileContent = ({
    entity,
    showAuthorImageLoading = false,
    query = '',
    snippets = [],
    chunkMatches,
    shouldResolveImages,
    viewMode,
    isCompact = false,
    listMetadataTags,
    bgModules,
    textBodyRef,
    isTextBodyClamped,
    collapsedTextLines,
    runtimeConfig,
}: {
    entity: SubredditContentEntity
    showAuthorImageLoading?: boolean
    query?: string
    snippets?: SearchSnippet[]
    chunkMatches?: SearchResultEntity['searchChunkMatches']
    shouldResolveImages?: boolean
    viewMode?: ResultCardViewMode
    isCompact?: boolean
    listMetadataTags?: React.ReactNode
    bgModules?: ExtUIContextType['bgModules']
    runtimeConfig: ContentTypeRenderParams['runtimeConfig']
} & ShrinkableTextBodyRenderProps) => {
    const mediaEntries = Array.isArray(entity.media) ? entity.media : []
    const avatarEntry = mediaEntries.find((media) => media.type === 'avatar')
    const bannerEntry = mediaEntries.find((media) => media.type === 'banner')
    const subredditId = entity.subreddit_id?.trim() || undefined
    const storedAvatarUrl = subredditId
        ? getSubredditAvatarUrl(subredditId, runtimeConfig)
        : undefined
    const storedBannerUrl = subredditId
        ? getSubredditBannerUrl(subredditId, runtimeConfig)
        : undefined

    return (
        <ProfileCardContent
            isAuthorImageLoading={showAuthorImageLoading}
            bannerUrl={storedBannerUrl ?? bannerEntry?.original_url}
            bannerFallbackUrl={
                storedBannerUrl ? bannerEntry?.original_url : undefined
            }
            avatarUrl={storedAvatarUrl ?? avatarEntry?.original_url}
            avatarFallbackUrl={
                storedAvatarUrl ? avatarEntry?.original_url : undefined
            }
            authorName={entity.title || entity.subreddit_name}
            authorHandle={entity.subreddit_name}
            authorHandlePrefix="r/"
            platformIcon="reddit"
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

export const renderSubredditProfileResultCardContent = (
    params: ContentTypeRenderParams,
): ContentTypeRenderSpec => {
    const spec: ContentTypeRenderSpec = {
        actionsPosition: 'top-right',
        tooltip:
            params.initialTooltip ||
            `Saved ${formatDateTime(params.entity.created_at)}`,
    }
    applyAdaptiveTextBodyShrink(spec, params)
    spec.pretextTextBody = describeProfileTextBodyForView({
        viewMode: params.viewMode,
        text: (params.entity as SubredditContentEntity).description,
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
        <SubredditProfileContent
            entity={params.entity as SubredditContentEntity}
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
