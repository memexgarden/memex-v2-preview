import { classifyPublicWebContent } from './save-content-entity-shared'

export function shouldProbePublicWebFeeds(
    detection: ReturnType<typeof classifyPublicWebContent> | null,
): boolean {
    if (detection?.scope !== 'user-scoped-web') {
        return false
    }

    return !detection.evidence.some((evidence) => {
        if (evidence.type === 'public-fetch-failed') {
            return true
        }
        if (
            evidence.type !== 'robots-meta' &&
            evidence.type !== 'x-robots-tag'
        ) {
            return false
        }
        const tokens = new Set(
            evidence.value
                .toLowerCase()
                .split(/[,\s]+/)
                .map((token) => token.trim())
                .filter(Boolean),
        )
        return tokens.has('noindex') && tokens.has('nofollow')
    })
}
