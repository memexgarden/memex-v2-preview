import { isRedditHostname } from './is-reddit-hostname'

export function shouldResolveRedditUrlRedirects(url: string): boolean {
    try {
        const parsed = new URL(url)
        return isRedditHostname(parsed.hostname.toLowerCase())
    } catch {
        return false
    }
}
