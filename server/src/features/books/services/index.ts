import { normalizeKindleCoverUrl } from '@app/common/features/books/kindle-cover'
import { SafeOutboundRequestService } from '../../../services/safe-outbound-request-service'

export type { BookMetadataPatch, BookProviderMatchConfidence } from '../types'

export type OpenLibraryEditionDoc = {
    key?: string
    title?: string
    subtitle?: string
    full_title?: string
    publisher?: string[]
    language?: string[]
    isbn?: string[]
    cover_i?: number
    number_of_pages?: number
}

export type OpenLibraryDoc = {
    key?: string
    title?: string
    author_name?: string[]
    author_key?: string[]
    first_publish_year?: number
    publisher?: string[]
    language?: string[]
    isbn?: string[]
    cover_i?: number
    edition_key?: string[]
    number_of_pages_median?: number
    subject?: string[]
    editions?: {
        docs?: OpenLibraryEditionDoc[]
    }
}

export type OpenLibraryAuthorDoc = {
    key?: string
    name?: string
    alternate_names?: string[]
    work_count?: number
    top_work?: string
}

export type OpenLibrarySearchQuery =
    | { q: string; authorKey?: string }
    | { title: string; author: string }

export interface BookMetadataProviderServiceInterface {
    searchOpenLibrary(params: {
        query: OpenLibrarySearchQuery
        limit: number
    }): Promise<OpenLibraryDoc[]>
    searchOpenLibraryAuthors(params: {
        author: string
        limit: number
    }): Promise<OpenLibraryAuthorDoc[]>
}

export interface BooksServiceInterface extends BookMetadataProviderServiceInterface {
    fetchBookCover(sourceUrl: string): Promise<{
        bytes: Uint8Array
        contentType: string
    }>
}

export interface GoogleBooksServiceConfig {
    apiKey?: string
    requestTimeoutMs?: number
    fetch: typeof globalThis.fetch
}

type OpenLibraryResponse = {
    docs?: OpenLibraryDoc[]
}

type OpenLibraryAuthorResponse = {
    docs?: OpenLibraryAuthorDoc[]
}

const MAX_BOOK_COVER_BYTES = 20 * 1024 * 1024
const OPEN_LIBRARY_SEARCH_URL = 'https://openlibrary.org/search.json'
const OPEN_LIBRARY_AUTHOR_SEARCH_URL =
    'https://openlibrary.org/search/authors.json'
const OPEN_LIBRARY_SEARCH_FIELDS = [
    'key',
    'title',
    'author_name',
    'author_key',
    'first_publish_year',
    'publisher',
    'language',
    'isbn',
    'cover_i',
    'edition_key',
    'number_of_pages_median',
    'subject',
    'editions',
    'editions.key',
    'editions.title',
    'editions.subtitle',
    'editions.full_title',
    'editions.publisher',
    'editions.language',
    'editions.isbn',
    'editions.cover_i',
    'editions.number_of_pages',
].join(',')

export class GoogleBooksService implements BooksServiceInterface {
    private readonly outbound: SafeOutboundRequestService

    constructor(private readonly config: GoogleBooksServiceConfig) {
        this.outbound = new SafeOutboundRequestService(config.fetch)
    }

    async searchOpenLibrary(params: {
        query: OpenLibrarySearchQuery
        limit: number
    }): Promise<OpenLibraryDoc[]> {
        const url = new URL(OPEN_LIBRARY_SEARCH_URL)
        url.searchParams.set('fields', OPEN_LIBRARY_SEARCH_FIELDS)
        url.searchParams.set('limit', String(params.limit))
        if ('q' in params.query) {
            url.searchParams.set('q', params.query.q)
            if (params.query.authorKey) {
                url.searchParams.set('author_key', params.query.authorKey)
            }
        } else {
            url.searchParams.set('title', params.query.title)
            url.searchParams.set('author', params.query.author)
        }

        return this.fetchJson<OpenLibraryResponse>(url, 'OpenLibrary').then(
            (payload) => payload.docs ?? [],
        )
    }

    async searchOpenLibraryAuthors(params: {
        author: string
        limit: number
    }): Promise<OpenLibraryAuthorDoc[]> {
        const url = new URL(OPEN_LIBRARY_AUTHOR_SEARCH_URL)
        url.searchParams.set('q', params.author)
        url.searchParams.set('limit', String(params.limit))

        return this.fetchJson<OpenLibraryAuthorResponse>(
            url,
            'OpenLibrary author',
        ).then((payload) => payload.docs ?? [])
    }

    async fetchBookCover(sourceUrl: string): Promise<{
        bytes: Uint8Array
        contentType: string
    }> {
        const protocolNormalizedUrl = sourceUrl.startsWith('//')
            ? `https:${sourceUrl}`
            : sourceUrl
        const normalizedUrl =
            normalizeKindleCoverUrl(protocolNormalizedUrl) ??
            protocolNormalizedUrl
        const response = await this.outbound.fetchResponse(normalizedUrl, {
            allowedProtocols: ['http:', 'https:'],
            maxResponseBytes: MAX_BOOK_COVER_BYTES,
            timeoutMs: null,
            headers: {
                Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
                'User-Agent':
                    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36',
            },
        })
        if (!response.ok) {
            await response.body?.cancel()
            throw new Error(`Failed to fetch book cover: ${response.status}`)
        }

        const contentType =
            response.headers.get('content-type')?.split(';')[0]?.trim() ||
            'image/jpeg'
        if (!contentType.startsWith('image/')) {
            await response.body?.cancel()
            throw new Error(
                `Fetched book cover was not an image: ${contentType}`,
            )
        }

        return {
            bytes: new Uint8Array(await response.arrayBuffer()),
            contentType,
        }
    }

    private async fetchJson<T>(url: URL, requestName: string): Promise<T> {
        const controller = new AbortController()
        const timeoutMs = this.config.requestTimeoutMs ?? 10_000
        const timeout = setTimeout(() => controller.abort(), timeoutMs)

        try {
            const response = await this.config.fetch(url, {
                signal: controller.signal,
            })
            if (!response.ok) {
                throw new Error(
                    `${requestName} request failed with status ${response.status}`,
                )
            }

            return (await response.json()) as T
        } finally {
            clearTimeout(timeout)
        }
    }
}
