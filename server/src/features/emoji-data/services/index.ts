const EMOJIBASE_CDN_BASE_URL =
    'https://cdn.jsdelivr.net/npm/emojibase-data@latest'
const EMOJI_DATA_CACHE_CONTROL =
    'public, max-age=604800, stale-while-revalidate=86400'
const EMOJI_DATA_FETCH_TIMEOUT_MS = 15_000

export interface EmojiDataServiceInterface {
    fetchEmojiData(params: {
        locale: string
        fileName: string
        method: 'GET' | 'HEAD'
        ifNoneMatch: string | null
        ifModifiedSince: string | null
    }): Promise<Response>
}

export class EmojiDataService implements EmojiDataServiceInterface {
    constructor(private readonly fetchImpl: typeof fetch) {}

    async fetchEmojiData(
        params: Parameters<EmojiDataServiceInterface['fetchEmojiData']>[0],
    ): Promise<Response> {
        const controller = new AbortController()
        const timeoutId = setTimeout(
            () => controller.abort(),
            EMOJI_DATA_FETCH_TIMEOUT_MS,
        )

        try {
            const headers = new Headers()
            if (params.ifNoneMatch) {
                headers.set('if-none-match', params.ifNoneMatch)
            }
            if (params.ifModifiedSince) {
                headers.set('if-modified-since', params.ifModifiedSince)
            }

            const upstreamResponse = await this.fetchImpl(
                `${EMOJIBASE_CDN_BASE_URL}/${params.locale}/${params.fileName}`,
                {
                    method: params.method,
                    headers,
                    signal: controller.signal,
                },
            )
            const responseHeaders = this.buildResponseHeaders(upstreamResponse)

            if (upstreamResponse.status === 304 || params.method === 'HEAD') {
                return new Response(null, {
                    status: upstreamResponse.status,
                    headers: responseHeaders,
                })
            }

            if (!upstreamResponse.ok) {
                return new Response(
                    JSON.stringify({ error: 'Emoji data fetch failed' }),
                    {
                        status: upstreamResponse.status,
                        headers: { 'Content-Type': 'application/json' },
                    },
                )
            }

            return new Response(upstreamResponse.body, {
                status: upstreamResponse.status,
                headers: responseHeaders,
            })
        } finally {
            clearTimeout(timeoutId)
        }
    }

    private buildResponseHeaders(upstreamResponse: Response): Headers {
        const headers = new Headers()
        const contentType = upstreamResponse.headers.get('content-type')
        const etag = upstreamResponse.headers.get('etag')
        const lastModified = upstreamResponse.headers.get('last-modified')

        headers.set('Cache-Control', EMOJI_DATA_CACHE_CONTROL)
        headers.set('Vary', 'Accept-Encoding')
        headers.set(
            'Content-Type',
            contentType ?? 'application/json; charset=utf-8',
        )

        if (etag) {
            headers.set('ETag', etag)
        }
        if (lastModified) {
            headers.set('Last-Modified', lastModified)
        }

        return headers
    }
}
