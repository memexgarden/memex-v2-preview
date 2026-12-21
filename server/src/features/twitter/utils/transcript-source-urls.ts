export function isHlsUrl(url: string | undefined): boolean {
    return !!url && /\.m3u8(?:$|\?)/i.test(url)
}

export function isTwitterDirectVideoHlsPlaylistUrl(
    url: string | undefined,
): boolean {
    if (!url) {
        return false
    }

    return /video\.twimg\.com\/(?:amplify_video|ext_tw_video)\/.*\/pl\/avc1\//i.test(
        url,
    )
}

export function isPreferredTwitterTranscriptHlsUrl(
    url: string | undefined,
): boolean {
    return isHlsUrl(url) && !isTwitterDirectVideoHlsPlaylistUrl(url)
}

export function normalizeStoredTwitterTranscriptSourceUrl(
    url: string | undefined,
): string | undefined {
    const trimmed = url?.trim()
    if (!trimmed || isTwitterDirectVideoHlsPlaylistUrl(trimmed)) {
        return undefined
    }

    return trimmed
}
