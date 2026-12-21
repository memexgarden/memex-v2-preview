/** Checks for `tiktok.com` in the page hostname. */
export function isTikTokHost(location: Pick<Location, 'hostname'>): boolean {
    const hostname = location?.hostname
    return typeof hostname === 'string' && hostname.includes('tiktok.com')
}
