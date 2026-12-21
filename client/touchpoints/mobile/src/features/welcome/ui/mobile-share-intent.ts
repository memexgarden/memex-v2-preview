import type { ShareIntent } from 'expo-share-intent'

const SHARED_IMAGE_URL_EXTENSIONS = [
    '.png',
    '.jpg',
    '.jpeg',
    '.gif',
    '.webp',
    '.bmp',
    '.svg',
    '.avif',
    '.heic',
    '.heif',
]

type MobileShareIntentProviderOptions = {
    scheme: 'memex'
    disabled?: boolean
}

export const MOBILE_SHARE_INTENT_PROVIDER_OPTIONS: MobileShareIntentProviderOptions =
    {
        scheme: 'memex',
    }

export const extractFirstHttpUrl = (
    value?: string | null,
): string | undefined => {
    if (!value) {
        return undefined
    }

    const match = value.match(/https?:\/\/[^\s]+/i)
    return match?.[0]
}

export const getSharedHttpUrlFromShareIntent = (
    shareIntent: Pick<ShareIntent, 'webUrl' | 'text'>,
): string | undefined =>
    extractFirstHttpUrl(shareIntent.webUrl) ??
    extractFirstHttpUrl(shareIntent.text)

export const isSharedImageUrl = (url: string): boolean => {
    try {
        const pathname = new URL(url).pathname.toLowerCase()
        return SHARED_IMAGE_URL_EXTENSIONS.some((extension) =>
            pathname.endsWith(extension),
        )
    } catch {
        return false
    }
}
