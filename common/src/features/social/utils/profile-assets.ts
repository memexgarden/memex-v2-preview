export function normalizeSocialAccountHandle(
    value: string | undefined | null,
): string | undefined {
    if (typeof value !== 'string') {
        return undefined
    }

    const normalized = value
        .trim()
        .replace(/^@+/, '')
        .replace(/^u\//i, '')
        .replace(/^r\//i, '')
        .replace(/[^a-zA-Z0-9._-]+/g, '_')
        .replace(/^_+|_+$/g, '')

    return normalized.length > 0 ? normalized : undefined
}

export type SocialAvatarNetwork =
    | 'twitter'
    | 'reddit'
    | 'tiktok'
    | 'facebook'
    | 'linkedin'
    | 'instagram'

export function getSocialAvatarAssetPath(params: {
    network: SocialAvatarNetwork
    handle: string
}): string {
    const normalizedHandle = normalizeSocialAccountHandle(params.handle)
    if (!normalizedHandle) {
        throw new Error(
            `Cannot derive ${params.network} avatar path from handle "${params.handle}"`,
        )
    }

    return `avatars/${params.network}/${normalizedHandle}`
}
