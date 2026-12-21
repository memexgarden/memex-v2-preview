export function isTwitterTimelineHost(win: Window = window): boolean {
    const hostname = win.location.hostname.toLowerCase()
    return (
        hostname === 'x.com' ||
        hostname.endsWith('.x.com') ||
        hostname === 'twitter.com' ||
        hostname.endsWith('.twitter.com')
    )
}

export function isTwitterHomeTimelineUrl(win: Window = window): boolean {
    return isTwitterTimelineHost(win) && win.location.pathname === '/home'
}
