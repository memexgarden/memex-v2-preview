import { extractYoutubeIdFromUrl } from '@app/common/utils/url-utils/youtube-url'
import { getPreservedMobileViewerSearch } from '@/utils/open-in-viewer'
import type { YoutubeToolMode } from '../types'
import { buildSharedExternalUrlPath } from '@app/common/features/sharing/shared-link-url'

function extractYoutubeToolVideoId(url: string): string | null {
    const sharedParserVideoId = extractYoutubeIdFromUrl(url)

    if (sharedParserVideoId) {
        return sharedParserVideoId
    }

    try {
        const parsedUrl = new URL(url)
        const hostname = parsedUrl.hostname.toLowerCase()
        const isYoutubeHost =
            hostname === 'youtube.com' ||
            hostname.endsWith('.youtube.com') ||
            hostname === 'youtube-nocookie.com' ||
            hostname.endsWith('.youtube-nocookie.com')

        if (!isYoutubeHost) {
            return null
        }

        const pathSegments = parsedUrl.pathname
            .split('/')
            .map((segment) => segment.trim())
            .filter((segment) => segment.length > 0)
        const videoPathPrefixes = new Set(['embed', 'live', 'shorts', 'v'])
        const videoPrefix = pathSegments.find((segment) =>
            videoPathPrefixes.has(segment),
        )
        const videoId =
            videoPrefix != null
                ? pathSegments[pathSegments.indexOf(videoPrefix) + 1]
                : null

        return videoId || null
    } catch {
        return null
    }
}

export function normalizeYoutubeToolUrl(value: string): string | null {
    const trimmedValue = value.trim()

    if (!trimmedValue) {
        return null
    }

    const valueWithProtocol = /^https?:\/\//i.test(trimmedValue)
        ? trimmedValue
        : `https://${trimmedValue}`

    const videoId = extractYoutubeToolVideoId(valueWithProtocol)

    if (!videoId) {
        return null
    }

    return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`
}

export function buildYoutubeToolViewerUrl(input: {
    url: string
    mode: YoutubeToolMode
    search?: string
}): string {
    const preservedSearch = getPreservedMobileViewerSearch(input.search ?? '')
    const params = new URLSearchParams(preservedSearch)
    const publicMode =
        input.mode === 'transcript'
            ? 'transcribe'
            : input.mode === 'summary'
              ? 'summary'
              : 'notes'

    const path = buildSharedExternalUrlPath({
        url: input.url,
        mode: publicMode,
    })
    const queryString = params.toString().replace(/\+/g, '%20')
    return `${path}${queryString ? `?${queryString}` : ''}`
}
