import {
    LANDING_DEMO_DEFAULT_SLUG,
    parseLandingDemoSessionResponse,
} from '../../../../common/src/features/demo-mode/types'
import { DEFAULT_SEARCH_LIMIT } from '../../../../common/src/features/search/logic/constants'

const sessionPath = '/api/v1/functions/create-landing-demo-session'
const searchPath = '/api/v1/functions/stream-search'
const streamType = 'application/x-ndjson'

// The dashboard's first library page excludes notes and chat threads. Only
// this scope is public. Arbitrary filter expressions can include user text.
const initialScope = JSON.stringify({
    type: 'not',
    child: {
        type: 'group',
        operator: 'OR',
        children: ['annotation', 'chatThread'].map((contentType) => ({
            type: 'contentType',
            contentType,
        })),
    },
})

function isInitialBrowse(input: Record<string, unknown>): boolean {
    return (
        input.streamLibraryBrowse === true &&
        input.offset === 0 &&
        input.limit === DEFAULT_SEARCH_LIMIT &&
        input.dateBasis === 'saved' &&
        input.sortBy === 'date-desc' &&
        input.includeUserLibrary === true &&
        JSON.stringify(input.scopeExpression) === initialScope &&
        JSON.stringify(input.siteDomains) === '[]' &&
        JSON.stringify(input.timeRange) === '{}' &&
        Object.keys(input).every((key) =>
            [
                'streamLibraryBrowse',
                'offset',
                'limit',
                'dateBasis',
                'sortBy',
                'includeUserLibrary',
                'scopeExpression',
                'siteDomains',
                'timeRange',
            ].includes(key),
        )
    )
}

async function cacheKey(url: URL, release: string, value: string) {
    const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(JSON.stringify([release, value])),
    )
    const hash = Array.from(new Uint8Array(digest), (byte) =>
        byte.toString(16).padStart(2, '0'),
    ).join('')
    return new Request(new URL('/__demo-cache/' + hash, url))
}

// Only the origin's validated read-only sign-in can mint this proof. Never
// cache session responses, bearer tokens or claims supplied by the browser.
async function rememberSession(
    cache: Cache,
    url: URL,
    release: string,
    response: Response,
) {
    const session = parseLandingDemoSessionResponse(await response.json())
    if (
        !session.accessToken ||
        session.expiresAt == null ||
        !Number.isInteger(session.expiresAt)
    )
        return
    const ttl = Math.min(300, session.expiresAt - Math.ceil(Date.now() / 1000))
    if (ttl <= 0) return
    const key = await cacheKey(url, release, 'session:' + session.accessToken)
    await cache.put(
        key,
        new Response(null, {
            headers: { 'cache-control': 'public, max-age=' + ttl },
        }),
    )
}

async function storeBrowse(cache: Cache, key: Request, response: Response) {
    const lines = (await response.text()).trim().split('\n')
    let hasResults = false
    for (const [index, line] of lines.entries()) {
        const event = JSON.parse(line)
        if (event.error || event.meta?.searchSessionId) return
        switch (event.type) {
            case 'results':
                if (
                    index !== 0 ||
                    !event.browseDetailsFollow ||
                    !Array.isArray(event.results)
                )
                    return
                hasResults = true
                break
            case 'browse_tags':
            case 'browse_references':
            case 'browse_note_presence':
                break
            case 'complete':
                if (!hasResults || index !== lines.length - 1) return
                // Server timings describe the origin request, never a cache hit.
                if (event.meta) delete event.meta.serverTiming
                lines[index] = JSON.stringify(event)
                await cache.put(
                    key,
                    new Response(lines.join('\n') + '\n', {
                        headers: {
                            'content-type': streamType,
                            'cache-control': 'public, max-age=86400',
                        },
                    }),
                )
                return
            default:
                return
        }
    }
}

export async function cachedInitialSearch(
    request: Request,
    release: string,
    forward: () => Promise<Response>,
    ctx: { waitUntil(task: Promise<void>): void },
): Promise<Response> {
    const url = new URL(request.url)
    if (
        !release ||
        request.method !== 'POST' ||
        url.search ||
        (url.pathname !== sessionPath && url.pathname !== searchPath) ||
        request.headers.has('content-encoding') ||
        !request.headers.get('content-type')?.startsWith('application/json')
    )
        return forward()

    if (Number(request.headers.get('content-length')) > 4096) return forward()
    const body = await request.clone().text()
    let input: Record<string, unknown>
    try {
        input = JSON.parse(body)
    } catch {
        // Leave malformed request handling to the function.
        return forward()
    }
    if (!input || typeof input !== 'object') return forward()

    if (url.pathname === sessionPath) {
        const response = await forward()
        if (
            response.status === 200 &&
            input.slug === LANDING_DEMO_DEFAULT_SLUG
        ) {
            const copy = response.clone()
            ctx.waitUntil(
                caches
                    .open('landing-demo')
                    .then((cache) =>
                        rememberSession(cache, url, release, copy),
                    ),
            )
        }
        return response
    }
    const token = request.headers
        .get('authorization')
        ?.match(/^Bearer (\S+)$/i)?.[1]
    if (!token || !isInitialBrowse(input)) return forward()
    const cache = await caches.open('landing-demo')
    const proof = await cacheKey(url, release, 'session:' + token)
    if (!(await cache.match(proof))) return forward()

    const key = await cacheKey(url, release, 'browse:' + body)
    const hit = await cache.match(key)
    if (hit) {
        return new Response(hit.body, {
            headers: {
                'content-type': streamType,
                'cache-control': 'no-store',
            },
        })
    }

    const response = await forward()
    if (
        response.status === 200 &&
        !response.headers.has('set-cookie') &&
        response.headers.get('content-type')?.startsWith(streamType)
    ) {
        ctx.waitUntil(storeBrowse(cache, key, response.clone()))
    }
    return response
}
