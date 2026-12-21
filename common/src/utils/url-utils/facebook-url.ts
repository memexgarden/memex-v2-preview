import { isHostOnDomain } from './url-host'

type ParsedFacebookUrl =
    | {
          type: 'post'
          url: string
          handle?: string
          postToken: string
      }
    | {
          type: 'watch'
          url: string
          videoId: string
      }
    | {
          type: 'reel'
          url: string
          videoId: string
      }
    | {
          type: 'profile'
          url: string
          handle: string
      }
    | {
          type: 'unsupported-story'
          url: string
      }

const RESERVED_PROFILE_SEGMENTS = new Set([
    'watch',
    'reel',
    'permalink.php',
    'share',
    'groups',
    'events',
    'marketplace',
    'photo.php',
    'story.php',
    'stories',
])

export const FACEBOOK_REEL_EXTERNAL_ID_PREFIX = 'fb:reel:'

export function buildFacebookReelExternalId(videoId: string): string {
    const normalizedVideoId = videoId.trim()
    if (!normalizedVideoId) {
        throw new Error('Facebook Reel video ID is required')
    }
    return `${FACEBOOK_REEL_EXTERNAL_ID_PREFIX}${normalizedVideoId}`
}

function tryParseFacebookUrl(url: string): URL | null {
    try {
        return url.startsWith('/')
            ? new URL(url, 'https://www.facebook.com')
            : new URL(url)
    } catch {
        return null
    }
}

function normalizeFacebookUrl(parsed: URL): string {
    parsed.hash = ''
    return parsed.toString()
}

export function parseFacebookUrl(url: string): ParsedFacebookUrl | null {
    const parsed = tryParseFacebookUrl(url)
    if (!parsed) {
        return null
    }

    if (!isHostOnDomain(parsed.hostname, 'facebook.com')) {
        return null
    }

    if (parsed.pathname === '/permalink.php') {
        return {
            type: 'unsupported-story',
            url: normalizeFacebookUrl(parsed),
        }
    }

    const trimmedPath = parsed.pathname.replace(/\/+$/, '')
    if (trimmedPath === '/watch') {
        const videoId = parsed.searchParams.get('v')?.trim()
        if (videoId) {
            return {
                type: 'watch',
                url: normalizeFacebookUrl(parsed),
                videoId,
            }
        }
    }

    const parts = trimmedPath.split('/').filter(Boolean)
    if (parts.length >= 2 && parts[0] === 'reel') {
        return {
            type: 'reel',
            url: normalizeFacebookUrl(parsed),
            videoId: parts[1],
        }
    }

    if (parts.length >= 3 && parts[1] === 'posts') {
        return {
            type: 'post',
            url: normalizeFacebookUrl(parsed),
            handle: parts[0] || undefined,
            postToken: parts[2],
        }
    }

    if (
        parts.length === 1 &&
        !RESERVED_PROFILE_SEGMENTS.has(parts[0].toLowerCase())
    ) {
        return {
            type: 'profile',
            url: normalizeFacebookUrl(parsed),
            handle: parts[0],
        }
    }

    return null
}

export function getFacebookVideoIdFromUrl(url: string): string | undefined {
    const parsed = parseFacebookUrl(url)
    return parsed?.type === 'watch' || parsed?.type === 'reel'
        ? parsed.videoId
        : undefined
}

export function getFacebookPostTokenFromUrl(url: string): string | undefined {
    const parsed = parseFacebookUrl(url)
    return parsed?.type === 'post' ? parsed.postToken : undefined
}

export function getFacebookHandleFromUrl(url: string): string | undefined {
    const parsed = parseFacebookUrl(url)
    return parsed?.type === 'post' || parsed?.type === 'profile'
        ? parsed.handle
        : undefined
}

export function isUnsupportedFacebookStoryUrl(url: string): boolean {
    return parseFacebookUrl(url)?.type === 'unsupported-story'
}

export function buildFacebookUrlFromIds(params: {
    postId: string
    postUrlToken?: string
    videoId?: string
    authorHandle?: string
    authorId?: string
}): string | undefined {
    const postId = params.postId?.trim()
    const postUrlToken = params.postUrlToken?.trim()
    const videoId = params.videoId?.trim()
    const authorSegment = params.authorHandle?.trim() || params.authorId?.trim()
    if (authorSegment && postUrlToken) {
        return `https://www.facebook.com/${authorSegment}/posts/${postUrlToken}`
    }

    if (videoId) {
        return `https://www.facebook.com/watch/?v=${videoId}`
    }
    if (!postId || !authorSegment) {
        return undefined
    }

    return `https://www.facebook.com/${authorSegment}/posts/${postId}`
}
