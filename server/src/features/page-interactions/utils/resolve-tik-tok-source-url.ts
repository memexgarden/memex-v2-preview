import { shouldResolveTikTokShortUrl } from './should-resolve-tik-tok-short-url'
import type { PageInteractionsServiceInterface } from '../services'

export async function resolveTikTokSourceUrl(
    url: string,
    service: PageInteractionsServiceInterface,
): Promise<string> {
    if (!shouldResolveTikTokShortUrl(url)) {
        return url
    }

    const response = await service.fetchRedirectResponse(url)
    const finalUrl = response.url?.trim()
    return finalUrl?.length ? finalUrl : url
}
