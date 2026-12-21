export function normalizeComparableUrl(
    value: string | undefined,
): string | null {
    if (!value) {
        return null
    }

    try {
        const parsed = new URL(value, window.location.href)
        parsed.hash = ''
        return parsed.toString().replace(/\/$/, '')
    } catch {
        return value.trim().replace(/#.*$/, '').replace(/\/$/, '') || null
    }
}

export function isYoutubeUrl(value: string | undefined): boolean {
    if (!value) {
        return false
    }

    try {
        const parsed = new URL(value, window.location.href)
        return (
            parsed.hostname === 'youtu.be' ||
            parsed.hostname.endsWith('youtube.com')
        )
    } catch {
        return value.includes('youtube.com') || value.includes('youtu.be')
    }
}
