import {
    type ContentTypeRenderParams,
    type ContentTypeRenderSpec,
} from './render-spec'
import type { ResultCardViewMode } from '../result-cards/logic'
import { SearchResultEntity, SearchSnippet } from '../search-container/logic'
import { ExtUIContextType } from '@/ui-scripts/types'
import { type SearchResultDateFormatConfig } from '@app/common/features/users/types'
import type { ReactNode, Ref } from 'react'
import { YoutubeContentEntity } from '@app/common/features/page-interactions/types'
import {
    extractPrimaryYoutubeVideoEntry,
    getYoutubePreferredSummary,
} from '@app/common/features/youtube/utils/media'
import { getVideoMediaDurationSeconds } from './video-duration'
import { formatSearchResultDate } from '../result-cards/utils/format-search-result-date'
import {
    getYoutubeChannelAvatarFallbackUrls,
    getYoutubeChannelAvatarUrl,
    getYoutubeChannelDisplayName,
    getYoutubeThumbnailFallbackUrls,
    getYoutubeThumbnailUrl,
    getYoutubeVideoId,
} from '../result-cards/youtube-utils'
import { YoutubeCardMedia } from './youtube-card-media'
import { applyAdaptiveTextBodyShrink } from './render-spec'
import {
    ResultCardDescriptionSkeleton,
    ResultCardMediaSkeleton,
} from './result-card-skeletons'
import { SocialAuthorHeader } from './social-author-header'
import { VideoTextContent } from './video-text'
import { describeVideoTextBodyForView } from './list-text-body-layouts'
type ShrinkableTextBodyRenderProps = {
    textBodyRef?: Ref<HTMLDivElement>
    isTextBodyClamped?: boolean
    isPreviewCollapsed?: boolean
    collapsedTextLines?: number
}
export const VideoContent = ({
    entity,
    showAuthorImageLoading = false,
    snippets = [],
    chunkMatches,
    query = '',
    isCompact = false,
    onSegmentClick,
    viewMode,
    shouldResolveImages,
    bgModules,
    textBodyRef,
    isTextBodyClamped,
    collapsedTextLines,
    listMetadataTags,
    searchResultDateFormat,
    runtimeConfig,
    isStreamingImport = false,
}: {
    entity: YoutubeContentEntity
    showAuthorImageLoading?: boolean
    snippets?: SearchSnippet[]
    chunkMatches?: SearchResultEntity['searchChunkMatches']
    query?: string
    isCompact?: boolean
    onSegmentClick?: (offset: number) => void
    viewMode?: ResultCardViewMode
    shouldResolveImages?: boolean
    bgModules?: ExtUIContextType['bgModules']
    listMetadataTags?: ReactNode
    searchResultDateFormat?: SearchResultDateFormatConfig
    runtimeConfig: ContentTypeRenderParams['runtimeConfig']
    isStreamingImport?: boolean
} & ShrinkableTextBodyRenderProps) => {
    const channelAvatarUrl = getYoutubeChannelAvatarUrl(entity, runtimeConfig)
    const channelAvatarFallbackUrls = getYoutubeChannelAvatarFallbackUrls(
        entity,
        runtimeConfig,
    )
    const channelDisplayName = getYoutubeChannelDisplayName(entity)
    const summary = getYoutubePreferredSummary(entity)?.value.trim()
    const description = summary || entity.description
    const showTitleSkeleton =
        isStreamingImport &&
        (!entity.title?.trim() || entity.title.trim() === entity.url?.trim())
    const showDescriptionSkeleton =
        isStreamingImport &&
        !description?.trim() &&
        snippets.length === 0 &&
        (chunkMatches?.length ?? 0) === 0
    const releaseDate =
        typeof entity.published_at === 'number' &&
        Number.isFinite(entity.published_at)
            ? formatSearchResultDate(
                  entity.published_at,
                  searchResultDateFormat,
              )
            : undefined
    return (
        <>
            <SocialAuthorHeader
                isAuthorImageLoading={
                    showAuthorImageLoading ||
                    (isStreamingImport &&
                        !channelAvatarUrl &&
                        channelAvatarFallbackUrls.length === 0)
                }
                showAuthorNameSkeleton={showTitleSkeleton}
                authorImageUrl={channelAvatarUrl}
                authorImageFallbackUrls={channelAvatarFallbackUrls}
                authorName={entity.title}
                metadataParts={[channelDisplayName, releaseDate]}
                platformIcon="youtubeLogo"
                metadataIconSize="14px"
                showAvatarPlatformBadge={false}
                query={query}
                shouldResolveImages={shouldResolveImages}
                bgModules={bgModules}
            />
            {showDescriptionSkeleton ? (
                <div className="result-card-text-section pt-1">
                    <ResultCardDescriptionSkeleton viewMode={viewMode} />
                </div>
            ) : (
                <VideoTextContent
                    description={description}
                    snippets={snippets}
                    query={query}
                    isCompact={isCompact}
                    textBodyRef={textBodyRef}
                    isTextBodyClamped={isTextBodyClamped}
                    collapsedTextLines={collapsedTextLines}
                    chunkMatches={chunkMatches}
                    onSegmentClick={onSegmentClick}
                    viewMode={viewMode}
                    listMetadataTags={listMetadataTags}
                />
            )}
        </>
    )
}

export const renderYoutubeResultCardContent = (
    params: ContentTypeRenderParams,
): ContentTypeRenderSpec => {
    const {
        bgModules,
        entity,
        isStreamingImport = false,
        matchedMediaIndices,
        query,
        searchResultDateFormat,
        runtimeConfig,
        shouldShowPendingAuthorImageLoading,
        snippets,
        previewChunkMatches,
        viewMode,
    } = params
    const videoEntity = entity as YoutubeContentEntity
    const thumbnailUrl = getYoutubeThumbnailUrl(videoEntity, runtimeConfig)
    const thumbnailFallbackUrls = getYoutubeThumbnailFallbackUrls(
        videoEntity,
        runtimeConfig,
    )
    const primaryVideoEntry = extractPrimaryYoutubeVideoEntry(videoEntity)
    const durationInSeconds = primaryVideoEntry
        ? getVideoMediaDurationSeconds(primaryVideoEntry)
        : undefined
    const youtubeId =
        getYoutubeVideoId(videoEntity) ??
        videoEntity.external_id ??
        videoEntity.id
    const hasThumbnail =
        Boolean(thumbnailUrl) || thumbnailFallbackUrls.length > 0
    const spec: ContentTypeRenderSpec = {
        media:
            !hasThumbnail && isStreamingImport ? (
                <ResultCardMediaSkeleton viewMode={viewMode} />
            ) : (
                <YoutubeCardMedia
                    youtubeId={youtubeId}
                    title={videoEntity.title}
                    thumbnailUrl={thumbnailUrl}
                    thumbnailFallbackUrls={thumbnailFallbackUrls}
                    durationInSeconds={durationInSeconds}
                    isMatched={matchedMediaIndices.has(0)}
                    bgModules={bgModules}
                />
            ),
    }
    applyAdaptiveTextBodyShrink(spec, params)
    spec.pretextTextBody = describeVideoTextBodyForView({
        viewMode,
        description:
            getYoutubePreferredSummary(videoEntity)?.value.trim() ||
            videoEntity.description,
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
        <VideoContent
            entity={videoEntity}
            showAuthorImageLoading={shouldShowPendingAuthorImageLoading}
            snippets={snippets}
            chunkMatches={previewChunkMatches}
            query={query}
            isCompact={isCompact}
            textBodyRef={textBodyRef}
            isTextBodyClamped={isTextBodyClamped}
            collapsedTextLines={collapsedTextLines}
            onSegmentClick={(offset) =>
                params.handleYoutubeSegmentClick({
                    offset,
                    youtubeId,
                })
            }
            viewMode={viewMode}
            listMetadataTags={listMetadataTags}
            bgModules={bgModules}
            searchResultDateFormat={searchResultDateFormat}
            runtimeConfig={runtimeConfig}
            isStreamingImport={isStreamingImport}
        />
    )
    return spec
}
