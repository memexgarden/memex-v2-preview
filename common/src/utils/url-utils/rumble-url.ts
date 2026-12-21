const RUMBLE_ORIGIN = 'https://rumble.com'

function parseRumbleUrl(url: string | undefined | null): URL | null {
    if (!url) return null
    try {
        const parsed = new URL(url.trim())
        const host = parsed.hostname.toLowerCase()
        return host === 'rumble.com' || host === 'www.rumble.com'
            ? parsed
            : null
    } catch {
        return null
    }
}

export function isRumbleUrl(url: string | undefined | null): boolean {
    return parseRumbleUrl(url) != null
}

/** Watch pages look like `https://rumble.com/v7hycys-some-title.html`. */
export function getRumbleVideoIdFromUrl(
    url: string | undefined | null,
): string | undefined {
    const parsed = parseRumbleUrl(url)
    const match = parsed
        ? /^\/(v[a-z0-9]+)(?:-[^/]*)?\.html$/i.exec(parsed.pathname)
        : null
    return match?.[1]?.toLowerCase()
}

/** Channel and user pages: `/c/RubinReport` or `/user/name`, plus subpaths. */
export function getRumbleChannelPathFromUrl(
    url: string | undefined | null,
): string | undefined {
    const parsed = parseRumbleUrl(url)
    const match = parsed
        ? /^\/(c|user)\/([A-Za-z0-9_.-]+)(?:\/.*)?$/.exec(parsed.pathname)
        : null
    return match ? `${match[1]}/${match[2]}` : undefined
}

const RUMBLE_EXTERNAL_ID_PREFIX = 'rumble:'

export function buildRumbleVideoExternalId(videoId: string): string {
    return `${RUMBLE_EXTERNAL_ID_PREFIX}${videoId.toLowerCase()}`
}

export function buildRumbleChannelExternalId(channelPath: string): string {
    return `${RUMBLE_EXTERNAL_ID_PREFIX}${channelPath.replace(/^\/+/, '').toLowerCase()}`
}

export function getRumbleVideoExternalIdFromUrl(
    url: string | undefined | null,
): string | undefined {
    const videoId = getRumbleVideoIdFromUrl(url)
    return videoId ? buildRumbleVideoExternalId(videoId) : undefined
}

export function getRumbleChannelExternalIdFromUrl(
    url: string | undefined | null,
): string | undefined {
    const channelPath = getRumbleChannelPathFromUrl(url)
    return channelPath ? buildRumbleChannelExternalId(channelPath) : undefined
}

export function isRumbleChannelExternalId(externalId: string): boolean {
    return /^rumble:(?:c|user)\//.test(externalId)
}

export function isRumbleVideoExternalId(externalId: string): boolean {
    return /^rumble:v[a-z0-9]+$/.test(externalId)
}

export function buildRumbleChannelUrl(channelPath: string): string {
    return `${RUMBLE_ORIGIN}/${channelPath.replace(/^\/+/, '')}`
}
