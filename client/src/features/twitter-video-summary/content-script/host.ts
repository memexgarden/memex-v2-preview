export function isXVideoSummaryHost(
    location: Pick<Location, 'hostname'>,
): boolean {
    const hostname = location?.hostname
    return (
        typeof hostname === 'string' &&
        (hostname === 'x.com' ||
            hostname.endsWith('.x.com') ||
            hostname === 'twitter.com' ||
            hostname.endsWith('.twitter.com'))
    )
}
