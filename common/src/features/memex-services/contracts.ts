// Memex services: paid services of memex.garden that a self-hosted instance can
// use with the credits of one account, the memex.garden account setting of the
// server. Either an admin stores an account API key, or signs in on
// memex.garden and allows the instance to spend the credits. Then the instance
// keeps a token; memex.garden stores only its digest, which the admin carries
// over in the connect link. The instance
// shows that link in a frame. Everything in it (sign-in, credit packs, prices
// and the wait for the payment) is a page of memex.garden, so a change there
// needs no update of the instances. prices.ts has the prices it publishes.

export const MEMEX_SERVICES_FUNCTION = 'self-hosted-services'

/** Credits charged for each AI call that memex.garden makes for an instance, as a multiple of what the provider charges. */
export const MEMEX_SERVICES_MARKUP = 10

/** The AI work besides search that credits pay for when the server has no OpenRouter key. */
export const MEMEX_SERVICES_AI_COVERAGE =
    'Credits also pay for reading PDFs, describing images, summaries and sorting results with AI.'

/** An account with less cannot pay for a request: a charge of one micro counts as none. */
export const MEMEX_SERVICES_MIN_BALANCE_MICROS = 2

/** The OpenRouter endpoints that memex.garden calls for an instance without its own key. Streams are not among them. */
export const MEMEX_SERVICES_OPENROUTER_PATHS = [
    'v1/chat/completions',
    'alpha/decisions',
] as const

export type MemexServicesOpenRouterPath =
    (typeof MEMEX_SERVICES_OPENROUTER_PATHS)[number]

/** OpenRouter's answer as memex.garden got it, so the instance handles an error as if it had called OpenRouter. */
export type MemexServicesOpenRouterResponse = { status: number; body: unknown }

export type MemexServicesEmbeddingInput =
    | string
    | string[]
    | Array<{
          content: Array<{ type: 'image_url'; image_url: { url: string } }>
      }>

export type MemexServicesRequest =
    | { service: 'account' }
    | { service: 'embeddings'; input: MemexServicesEmbeddingInput }
    // The social content of a URL, as the content API's fetch mode returns it.
    | { service: 'content'; url: string }
    // A request to OpenRouter that memex.garden makes with its own key.
    | {
          service: 'openrouter'
          path: MemexServicesOpenRouterPath
          body: Record<string, unknown>
      }
    | { service: 'disconnect' }

export type MemexServicesAccount = { balanceMicros: number }

/**
 * How a self-hosted server signs in to memex.garden: the token that the
 * sign-in frame creates, usable only for these services, or an account API key.
 */
export type MemexServicesCredentialKind = 'instance-token' | 'api-key'

export type MemexServicesCredential = {
    kind: MemexServicesCredentialKind
    value: string
}

export const isMemexServicesCredentialKind = (
    value: unknown,
): value is MemexServicesCredentialKind =>
    value === 'instance-token' || value === 'api-key'

export type MemexServicesErrorCode =
    | 'MEMEX_SERVICES_NOT_CONNECTED'
    | 'MEMEX_SERVICES_INSUFFICIENT_CREDITS'

export type ConnectSelfHostedInstanceInput = {
    instanceId: string
    tokenDigest: string
}

export type ConnectSelfHostedInstanceRequest =
    ConnectSelfHostedInstanceInput & { instanceOrigin: string }

// The page of memex.garden that any instance may show in a frame. The edge
// worker of the web app allows it for the same mode.
const CONNECT_MODE = 'connect-instance'

export function buildConnectInstanceUrl(
    hostedOrigin: string,
    request: ConnectSelfHostedInstanceRequest,
): string {
    const url = new URL('/auth', hostedOrigin)
    url.searchParams.set('mode', CONNECT_MODE)
    url.searchParams.set('instance', request.instanceId)
    url.searchParams.set('origin', request.instanceOrigin)
    url.searchParams.set('token', request.tokenDigest)
    return url.href
}

export function isConnectInstanceRequest(
    input: Partial<ConnectSelfHostedInstanceInput> | null | undefined,
): input is ConnectSelfHostedInstanceInput {
    return (
        /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(
            input?.instanceId ?? '',
        ) && /^[0-9a-f]{64}$/.test(input?.tokenDigest ?? '')
    )
}

/** The request of a connect link: null on other pages, 'invalid' when the link is damaged. */
export function parseConnectInstanceSearch(
    search: string,
): ConnectSelfHostedInstanceRequest | 'invalid' | null {
    const params = new URLSearchParams(search)
    if (params.get('mode') !== CONNECT_MODE) return null
    const request = {
        instanceId: params.get('instance') ?? '',
        tokenDigest: params.get('token') ?? '',
    }
    const origin = params.get('origin') ?? ''
    if (
        !isConnectInstanceRequest(request) ||
        !URL.canParse(origin) ||
        !['http:', 'https:'].includes(new URL(origin).protocol)
    ) {
        return 'invalid'
    }
    return { ...request, instanceOrigin: new URL(origin).origin }
}

/** What the framed page tells the instance around it. */
export type ConnectInstanceFrameMessage =
    | { type: 'memex-services:height'; height: number }
    /** The account approved the token, so the instance can keep it. */
    | { type: 'memex-services:connected' }
    /** The account has credits to spend, and the frame can close. */
    | { type: 'memex-services:done' }

export function parseConnectInstanceFrameMessage(
    data: unknown,
): ConnectInstanceFrameMessage | null {
    if (!data || typeof data !== 'object' || !('type' in data)) return null
    switch (data.type) {
        case 'memex-services:connected':
        case 'memex-services:done':
            return { type: data.type }
        case 'memex-services:height':
            return 'height' in data && typeof data.height === 'number'
                ? { type: data.type, height: data.height }
                : null
        default:
            return null
    }
}
