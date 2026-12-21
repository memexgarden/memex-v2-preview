import type { FunctionHandlerDeps } from '../../../functions/types'

const ALLOWED_EMOJI_DATA_FILES = new Set(['data.json', 'messages.json'])
const ALLOWED_EMOJI_DATA_LOCALES = new Set([
    'bn', 'da', 'de', 'en-gb', 'en', 'es-mx', 'es', 'et', 'fi', 'fr', 'hi',
    'hu', 'it', 'ja', 'ko', 'lt', 'ms', 'nb', 'nl', 'pl', 'pt', 'ru', 'sv',
    'th', 'uk', 'vi', 'zh-hant', 'zh',
])

function getEmojiDataPathParts(requestUrl: string): {
    locale: string
    fileName: string
} | null {
    const url = new URL(requestUrl)
    const parts = url.pathname.split('/').filter(Boolean)
    const functionNameIndex = parts.lastIndexOf('emoji-data')
    const pathParts =
        functionNameIndex >= 0 ? parts.slice(functionNameIndex + 1) : parts

    if (pathParts.length !== 2) return null

    const [locale, fileName] = pathParts.map((part) => {
        try {
            return decodeURIComponent(part)
        } catch {
            return part
        }
    })

    if (
        !ALLOWED_EMOJI_DATA_LOCALES.has(locale) ||
        !ALLOWED_EMOJI_DATA_FILES.has(fileName)
    ) {
        return null
    }

    return { locale, fileName }
}

export class EmojiDataProxyLogic {
    constructor(
        private readonly emojiData: FunctionHandlerDeps['services']['emojiData'],
    ) {}

    async proxy(request: Request): Promise<Response> {
        if (request.method !== 'GET' && request.method !== 'HEAD') {
            return new Response(null, {
                status: 405,
                headers: { Allow: 'GET, HEAD' },
            })
        }

        const pathParts = getEmojiDataPathParts(request.url)
        if (!pathParts) {
            return new Response(
                JSON.stringify({ error: 'Invalid emoji data path' }),
                { status: 400, headers: { 'Content-Type': 'application/json' } },
            )
        }

        return this.emojiData.fetchEmojiData({
            ...pathParts,
            method: request.method === 'HEAD' ? 'HEAD' : 'GET',
            ifNoneMatch: request.headers.get('if-none-match'),
            ifModifiedSince: request.headers.get('if-modified-since'),
        })
    }
}
