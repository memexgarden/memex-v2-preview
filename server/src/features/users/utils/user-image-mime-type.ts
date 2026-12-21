const ALLOWED_BANNER_MIME_TYPES = new Set([
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/gif',
    'image/avif',
])

export function normalizeBannerMimeType(
    candidate: string | null | undefined,
): string {
    const normalized = candidate?.split(';')[0]?.trim().toLowerCase()
    if (normalized === 'image/jpg') {
        return 'image/jpeg'
    }

    if (normalized && ALLOWED_BANNER_MIME_TYPES.has(normalized)) {
        return normalized
    }

    throw new Error('Unsupported banner image type')
}
