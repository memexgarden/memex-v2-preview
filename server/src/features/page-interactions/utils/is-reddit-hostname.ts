export function isRedditHostname(hostname: string): boolean {
    return hostname === 'reddit.com' || hostname.endsWith('.reddit.com')
}
