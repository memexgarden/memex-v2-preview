import { getTikTokVideoIdFromUrl } from './save-content-entity-shared'

export function shouldResolveTikTokShortUrl(url: string): boolean {
    if (getTikTokVideoIdFromUrl(url)) {
        return false
    }

    try {
        const parsed = new URL(url)
        const hostname = parsed.hostname.toLowerCase()

        return hostname === 'vm.tiktok.com' || hostname === 'vt.tiktok.com'
    } catch {
        return false
    }
}
