import type {
    MemexSocialOperation,
    MemexSocialProviderMode,
} from '@app/common/features/self-hosting/providers'

// Reading which social provider is configured stays apart from the provider
// client, so callers that only need the configuration do not load it.

const ALL_OPERATIONS: MemexSocialOperation[] = [
    'youtube-transcript',
    'youtube-video',
    'youtube-audio',
    'youtube-channel',
    'youtube-channel-search',
    'youtube-channel-videos',
    'substack-publication-search',
    'x-post',
    'x-profile',
    'x-authenticated-profile',
    'instagram-post',
    'instagram-profile',
    'tiktok-post',
    'rumble-video',
    'rumble-channel',
    'facebook-post',
    'linkedin-post',
    'linkedin-company',
    'linkedin-profile',
    'reddit-post',
    'reddit-comments',
    'reddit-subreddit',
    'web-json',
]

const DEFAULT_SOCIALCRAWL_URL = 'https://www.socialcrawl.dev'
const DEFAULT_REQUEST_TIMEOUT_MS = 65_000
const MEMEX_OPERATIONS = ALL_OPERATIONS.filter(
    (operation) => operation !== 'web-json',
)
// A save on a server without the bundler replays what memex.garden fetched
// for it, so only the operations a save makes work there.
const MEMEX_GARDEN_OPERATIONS = MEMEX_OPERATIONS.filter(
    (operation) =>
        operation !== 'youtube-channel-search' &&
        operation !== 'youtube-channel-videos' &&
        operation !== 'substack-publication-search' &&
        operation !== 'x-authenticated-profile',
)
const SOCIALCRAWL_OPERATIONS = ALL_OPERATIONS.filter(
    (operation) =>
        operation !== 'x-authenticated-profile' &&
        operation !== 'youtube-audio' &&
        operation !== 'youtube-channel-search' &&
        operation !== 'substack-publication-search' &&
        operation !== 'linkedin-post' &&
        operation !== 'linkedin-company' &&
        operation !== 'linkedin-profile' &&
        operation !== 'rumble-video' &&
        operation !== 'rumble-channel',
)

export type EnvironmentReader = (key: string) => string | undefined

/**
 * Where mode `memex` gets its content: the bundler that memex.garden
 * configures by env, or memex.garden's content API, paid with the
 * memex.garden account of the server.
 */
export type MemexSocialSource = 'bundler' | 'memex-garden'

export interface SocialContentProviderConfig {
    mode: MemexSocialProviderMode
    source?: MemexSocialSource
    apiKey: string
    baseUrl: string
    rapidApiHost?: string
    requestTimeoutMs: number
    operations: MemexSocialOperation[]
}

export class SocialContentProviderError extends Error {
    readonly code:
        | 'not_configured'
        | 'unsupported_operation'
        | 'authentication_failed'
        | 'rate_limited'
        | 'not_found'
        | 'provider_unavailable'
        | 'invalid_response'
    readonly retryAfterSeconds?: number

    constructor(params: {
        code: SocialContentProviderError['code']
        message: string
        retryAfterSeconds?: number
        cause?: unknown
    }) {
        super(params.message, { cause: params.cause })
        this.name = 'SocialContentProviderError'
        this.code = params.code
        this.retryAfterSeconds = params.retryAfterSeconds
    }
}

function parseOperations(
    value: string | undefined,
    supportedOperations: MemexSocialOperation[] = ALL_OPERATIONS,
): MemexSocialOperation[] {
    if (!value?.trim()) {
        return [...supportedOperations]
    }

    const requested = new Set(
        value
            .split(',')
            .map((entry) => entry.trim())
            .filter((entry): entry is MemexSocialOperation =>
                ALL_OPERATIONS.includes(entry as MemexSocialOperation),
            ),
    )
    return supportedOperations.filter((operation) => requested.has(operation))
}

function normalizeBaseUrl(value: string): string {
    return value.replace(/\/+$/, '')
}

export function resolveSocialContentProviderConfig(
    readEnvironment: EnvironmentReader = (key) => process.env[key],
): SocialContentProviderConfig {
    const configuredMode =
        readEnvironment('MEMEX_SOCIAL_PROVIDER_MODE')?.trim() || 'memex'
    if (!['memex', 'socialcrawl', 'disabled'].includes(configuredMode)) {
        throw new SocialContentProviderError({
            code: 'not_configured',
            message: `MEMEX_SOCIAL_PROVIDER_MODE must be memex, socialcrawl, or disabled; received ${configuredMode}`,
        })
    }

    const mode = configuredMode as MemexSocialProviderMode
    const timeout = Number(
        readEnvironment('MEMEX_SOCIAL_PROVIDER_TIMEOUT_MS') ?? '',
    )
    const requestTimeoutMs =
        Number.isFinite(timeout) && timeout > 0
            ? Math.trunc(timeout)
            : DEFAULT_REQUEST_TIMEOUT_MS
    const configuredOperations = readEnvironment(
        'MEMEX_SOCIAL_PROVIDER_OPERATIONS',
    )

    if (mode === 'socialcrawl') {
        const apiKey = readEnvironment('SOCIALCRAWL_API_KEY')?.trim() ?? ''
        if (!apiKey) {
            throw new SocialContentProviderError({
                code: 'not_configured',
                message:
                    'SOCIALCRAWL_API_KEY is required when MEMEX_SOCIAL_PROVIDER_MODE=socialcrawl',
            })
        }
        return {
            mode,
            apiKey,
            baseUrl: normalizeBaseUrl(
                readEnvironment('SOCIALCRAWL_BASE_URL')?.trim() ||
                    DEFAULT_SOCIALCRAWL_URL,
            ),
            requestTimeoutMs,
            operations: parseOperations(
                configuredOperations,
                SOCIALCRAWL_OPERATIONS,
            ),
        }
    }

    if (mode === 'memex') {
        const apiKey = readEnvironment('MEMEX_SOCIAL_API_KEY')?.trim() ?? ''
        const baseUrl = normalizeBaseUrl(
            readEnvironment('MEMEX_SOCIAL_API_URL')?.trim() ?? '',
        )
        const rapidApiHost =
            readEnvironment('MEMEX_SOCIAL_RAPIDAPI_HOST')?.trim() || undefined
        if (!apiKey || !(baseUrl || rapidApiHost)) {
            return {
                mode,
                source: 'memex-garden',
                apiKey: '',
                baseUrl: '',
                requestTimeoutMs,
                operations: parseOperations(
                    configuredOperations,
                    MEMEX_GARDEN_OPERATIONS,
                ),
            }
        }
        return {
            mode,
            source: 'bundler',
            apiKey,
            baseUrl,
            rapidApiHost,
            requestTimeoutMs,
            operations: parseOperations(configuredOperations, MEMEX_OPERATIONS),
        }
    }

    return {
        mode,
        apiKey: '',
        baseUrl: '',
        requestTimeoutMs,
        operations: [],
    }
}
