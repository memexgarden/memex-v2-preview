const YOUTUBE_LEGACY_USERNAME_PATTERN = /^[A-Za-z0-9._-]+$/

export function normalizeMemexV1ContentUrlForSave(url: string): string {
    try {
        const parsedUrl = new URL(url)
        const hostname = parsedUrl.hostname
            .toLowerCase()
            .replace(/^(?:www\.){2,}/, 'www.')
        parsedUrl.hostname = hostname
        const pathSegments = parsedUrl.pathname.split('/').filter(Boolean)
        if (
            (hostname !== 'youtube.com' &&
                !hostname.endsWith('.youtube.com')) ||
            pathSegments[0]?.toLowerCase() !== 'user' ||
            !pathSegments[1]
        ) {
            return parsedUrl.toString()
        }

        const legacyUsername = decodeURIComponent(pathSegments[1])
        if (!YOUTUBE_LEGACY_USERNAME_PATTERN.test(legacyUsername)) {
            return parsedUrl.toString()
        }

        return `https://www.youtube.com/@${legacyUsername}`
    } catch {
        return url
    }
}
