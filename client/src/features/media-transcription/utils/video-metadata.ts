import type { VideoMetadata } from '@app/common/features/media-transcription/types'
import {
    getTweetIdFromUrl,
    getTweetUrlFromElement,
} from '@/features/twitter/utils.ts/extract-twitter-metadata'

export function findCurrentTweetVideoElement(params: {
    document: Document
    pageUrl: string
}): HTMLVideoElement | null {
    const pageTweetId = getTweetIdFromUrl(params.pageUrl)
    if (!pageTweetId) {
        return null
    }

    const tweetVideos = Array.from(
        params.document.querySelectorAll<HTMLVideoElement>('article video'),
    )

    for (const video of tweetVideos) {
        const videoTweetUrl = getTweetUrlFromElement(video)
        if (videoTweetUrl && getTweetIdFromUrl(videoTweetUrl) === pageTweetId) {
            return video
        }
    }

    // X does not always render a status link inside the tweet article. On an
    // opened tweet page, the article video is still the current tweet's video.
    return tweetVideos[0] ?? null
}

export function extractVideoMetadata(params: {
    video: HTMLVideoElement
    pageUrl: string
    pageTitle: string
}): VideoMetadata {
    const { video } = params
    const allSources = Array.from(video.querySelectorAll('source'))
        .map((source) => source.src)
        .filter(Boolean)
    const dataAttributes: Record<string, string> = {}

    for (const attribute of Array.from(video.attributes)) {
        if (attribute.name.startsWith('data-')) {
            dataAttributes[attribute.name] = attribute.value
        }
    }

    const tweetUrl = getTweetUrlFromElement(video)
    const tweetId = getTweetIdFromUrl(tweetUrl ?? params.pageUrl)

    return {
        current_src: video.currentSrc || video.src,
        original_src: video.getAttribute('src'),
        all_sources: allSources,
        poster_url: video.poster || video.getAttribute('poster'),
        duration: Number.isFinite(video.duration) ? video.duration : 0,
        video_width: video.videoWidth,
        video_height: video.videoHeight,
        dom_id: video.id || null,
        dom_class_name: video.className || null,
        data_attributes: dataAttributes,
        page_url: params.pageUrl,
        page_title: params.pageTitle,
        host_content_id: tweetId ? `twitter:tweet:${tweetId}` : params.pageUrl,
        host_content_type: tweetId ? 'twitter-tweet' : 'page-url',
    }
}

export function getVideoTranscriptionLookupKeys(
    metadata: VideoMetadata,
): string[] {
    const keys: string[] = []
    const cleanUrl = metadata.current_src
        .split('?')[0]
        .replace(/^https?:\/\//, '')

    if (cleanUrl) {
        keys.push(`url:${cleanUrl}`)
    }

    if (metadata.duration > 0 && metadata.video_width > 0) {
        const dimensions = `${metadata.video_width}_${metadata.video_height}`
        keys.push(`fp:${Math.floor(metadata.duration)}_${dimensions}`)
        keys.push(`fp:${Math.ceil(metadata.duration)}_${dimensions}`)
    }

    if (metadata.poster_url) {
        const cleanPoster = metadata.poster_url
            .split('?')[0]
            .replace(/^https?:\/\//, '')
        keys.push(`poster:${cleanPoster}`)
    }

    const specificId =
        metadata.data_attributes['data-video-id'] ||
        metadata.data_attributes['data-asset-id'] ||
        metadata.dom_id
    if (specificId) {
        keys.push(`id:${specificId}`)
    }

    if (metadata.host_content_id) {
        keys.push(`host:${metadata.host_content_id}`)
    }

    return [...new Set(keys)]
}
