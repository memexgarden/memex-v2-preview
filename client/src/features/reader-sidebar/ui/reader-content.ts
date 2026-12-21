import { extractYoutubeIdFromUrl } from '@app/common/utils/url-utils/youtube-url'
import { extractTwitterVideoTranscriptGroups } from '@app/common/features/twitter/utils/video-transcripts'
import { extractTwitterVideoMediaEntries } from '@app/common/features/twitter/utils/media'
import { transcriptRefHasSegments } from '@app/common/features/content-bodies/utils'
import type { TranscriptSegment } from '@app/common/features/transcript-display/types'
import { resolveCurrentContentEntity } from '@/ui-scripts/content-entity-cache'
import type {
    ContentEntity,
    YoutubeContentEntity,
} from '@app/common/features/page-interactions/types'
import type { ReaderSidebarContent } from '../types'
import { findCurrentTweetVideoElement } from '@/features/media-transcription/utils/video-metadata'
import {
    findCurrentSocialPostVideoElement,
    isTranscribedSocialVideoPostType,
} from '@/features/media-transcription/utils/social-post-video'
import type { ReaderSidebarLogicDependencies } from './reader-sidebar-logic'

export function getFirstVideoTranscript(
    entity: ContentEntity,
): TranscriptSegment[] {
    return 'media' in entity
        ? (extractTwitterVideoTranscriptGroups(entity.media)[0]?.segments ?? [])
        : []
}

/** True when a video transcript is stored but was not loaded with the entity. */
export function hasUnloadedVideoTranscript(entity: ContentEntity): boolean {
    return (
        'media' in entity &&
        getFirstVideoTranscript(entity).length === 0 &&
        extractTwitterVideoMediaEntries(entity.media).some((video) =>
            transcriptRefHasSegments(video.transcript_ref),
        )
    )
}

export function resolveReaderContent(
    deps: Pick<ReaderSidebarLogicDependencies, 'readerContent' | 'globalState'>,
): ReaderSidebarContent | null {
    if (deps.readerContent != null) {
        return deps.readerContent
    }

    const currentEntity = resolveCurrentContentEntity(deps.globalState)
    if (currentEntity?.type === 'twitter') {
        const sourceUrl = currentEntity.url ?? window.location.href
        const video = findCurrentTweetVideoElement({
            document,
            pageUrl: sourceUrl,
        })
        if (video) {
            return {
                type: 'twitter-video-transcript',
                sourceUrl,
                title: currentEntity.title ?? undefined,
            }
        }
    }

    const socialPostUrl = currentEntity?.url ?? window.location.href
    if (
        currentEntity != null &&
        isTranscribedSocialVideoPostType(currentEntity.type) &&
        findCurrentSocialPostVideoElement({
            document,
            pageUrl: socialPostUrl,
        })
    ) {
        return {
            type: 'social-video-transcript',
            sourceUrl: socialPostUrl,
            title:
                'title' in currentEntity
                    ? (currentEntity.title ?? undefined)
                    : undefined,
        }
    }

    if (
        currentEntity?.type === 'youtube' ||
        currentEntity?.type === 'youtubeShorts'
    ) {
        const youtubeEntity = currentEntity as YoutubeContentEntity
        const videoId =
            extractYoutubeIdFromUrl(youtubeEntity.url ?? '') ??
            youtubeEntity.external_id ??
            youtubeEntity.id

        if (videoId) {
            return {
                type: 'youtube-transcript',
                videoId,
                sourceUrl:
                    youtubeEntity.url ??
                    `https://www.youtube.com/watch?v=${videoId}`,
                title: youtubeEntity.title ?? undefined,
            }
        }
    }

    const videoId = extractYoutubeIdFromUrl(window.location.href)
    if (videoId) {
        return {
            type: 'youtube-transcript',
            videoId,
            sourceUrl: window.location.href,
            title: document.title,
        }
    }

    return null
}
