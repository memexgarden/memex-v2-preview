import { Logic } from '@app/common/features/core/logic/logic'
import type {
    EnrichKindleClippingsBooksInput,
    EnrichKindleClippingsBooksOutput,
    KindleClippingBookCandidate,
    KindleClippingBookMetadata,
} from '@app/common/features/kindle-clippings/types'
import type { BookContentEntity } from '@app/common/features/page-interactions/types'
import type {
    SaveContentBatchInput,
    SaveContentBatchOutput,
} from '@app/common/features/page-interactions/cloud-functions/types'
import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import {
    buildIsbnBookExternalId,
    normalizeBookIsbns,
} from '@app/common/features/books/identity'
import { normalizeContentEntityOriginDate } from '@app/common/features/page-interactions/utils/content-entity-origin-date'
import {
    isAmazonKindleCoverUrl,
    normalizeKindleCoverUrl,
} from '@app/common/features/books/kindle-cover'
import type { BackgroundFunctionTaskTracker } from '../../../functions/types'
import type { KindleClippingsServiceInterface } from '../services'
import type { BookMetadataPatch } from '../../books/types'
import type { EdgeBackgroundTaskServiceInterface } from '../services/types'

const MAX_BOOKS_PER_REQUEST = 1000
const BOOK_ENRICHMENT_BATCH_SIZE = 10
type SaveableBookContentEntity = Partial<BookContentEntity> &
    Pick<BookContentEntity, 'type'>

function formatPublishedAtDate(value: unknown): string | undefined {
    const publishedAt = normalizeContentEntityOriginDate(value)
    if (publishedAt == null) {
        return undefined
    }

    return new Date(publishedAt).toISOString().slice(0, 10)
}

function normalizeBookCandidate(
    value: unknown,
): KindleClippingBookCandidate | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return null
    }

    const record = value as Record<string, unknown>
    const clientBookKey =
        typeof record.clientBookKey === 'string'
            ? record.clientBookKey.trim()
            : ''
    const title = typeof record.title === 'string' ? record.title.trim() : ''
    const authors = Array.isArray(record.authors)
        ? record.authors
              .filter((author): author is string => typeof author === 'string')
              .map((author) => author.trim())
              .filter(Boolean)
        : undefined

    if (!clientBookKey || !title) {
        return null
    }

    const categories = Array.isArray(record.categories)
        ? record.categories
              .filter(
                  (category): category is string =>
                      typeof category === 'string',
              )
              .map((category) => category.trim())
              .filter(Boolean)
        : undefined
    const isbn10 = Array.isArray(record.isbn_10)
        ? record.isbn_10
              .filter((isbn): isbn is string => typeof isbn === 'string')
              .map((isbn) => isbn.trim())
              .filter(Boolean)
        : undefined
    const isbn13 = Array.isArray(record.isbn_13)
        ? record.isbn_13
              .filter((isbn): isbn is string => typeof isbn === 'string')
              .map((isbn) => isbn.trim())
              .filter(Boolean)
        : undefined
    const kindle =
        record.kindle &&
        typeof record.kindle === 'object' &&
        !Array.isArray(record.kindle)
            ? (record.kindle as KindleClippingBookCandidate['kindle'])
            : undefined

    return {
        clientBookKey,
        title,
        ...(authors && authors.length > 0 ? { authors } : {}),
        ...(typeof record.subtitle === 'string' && record.subtitle.trim()
            ? { subtitle: record.subtitle.trim() }
            : {}),
        ...(typeof record.publisher === 'string' && record.publisher.trim()
            ? { publisher: record.publisher.trim() }
            : {}),
        ...(typeof record.published_date === 'string' &&
        record.published_date.trim()
            ? { published_date: record.published_date.trim() }
            : {}),
        ...(typeof record.page_count === 'number'
            ? { page_count: record.page_count }
            : {}),
        ...(typeof record.language === 'string' && record.language.trim()
            ? { language: record.language.trim() }
            : {}),
        ...(categories && categories.length > 0 ? { categories } : {}),
        ...(typeof record.description === 'string' && record.description.trim()
            ? { description: record.description.trim() }
            : {}),
        ...(isbn10 && isbn10.length > 0 ? { isbn_10: isbn10 } : {}),
        ...(isbn13 && isbn13.length > 0 ? { isbn_13: isbn13 } : {}),
        ...(typeof record.cover_url === 'string' && record.cover_url.trim()
            ? { cover_url: record.cover_url.trim() }
            : {}),
        ...(record.google_books &&
        typeof record.google_books === 'object' &&
        !Array.isArray(record.google_books)
            ? {
                  google_books:
                      record.google_books as KindleClippingBookCandidate['google_books'],
              }
            : {}),
        ...(record.open_library &&
        typeof record.open_library === 'object' &&
        !Array.isArray(record.open_library)
            ? {
                  open_library:
                      record.open_library as KindleClippingBookCandidate['open_library'],
              }
            : {}),
        ...(kindle ? { kindle } : {}),
    }
}

function toBookEntity(candidate: KindleClippingBookCandidate) {
    return {
        title: candidate.title,
        authors: candidate.authors,
        source_identity: 'kindle',
    } satisfies Partial<BookContentEntity>
}

function getBookLookupKey(candidate: KindleClippingBookCandidate): string {
    return JSON.stringify({
        title: candidate.title,
        authors: candidate.authors ?? [],
    })
}

function getUniqueBookCandidates(
    candidates: KindleClippingBookCandidate[],
): KindleClippingBookCandidate[] {
    const byLookupKey = new Map<string, KindleClippingBookCandidate>()
    candidates.forEach((candidate) => {
        const lookupKey = getBookLookupKey(candidate)
        if (!byLookupKey.has(lookupKey)) {
            byLookupKey.set(lookupKey, candidate)
        }
    })
    return [...byLookupKey.values()]
}

function hasSaveableFetchedBookMetadata(
    candidate: KindleClippingBookCandidate,
): boolean {
    return (
        normalizeBookIsbns([
            ...(candidate.isbn_13 ?? []),
            ...(candidate.isbn_10 ?? []),
        ]).length > 0
    )
}

function getCandidateAmazonCoverUrl(
    candidate: KindleClippingBookCandidate,
): string | undefined {
    return (
        normalizeKindleCoverUrl(candidate.kindle?.cover_url) ??
        normalizeKindleCoverUrl(candidate.cover_url)
    )
}

async function resolveBookCoverUrl(params: {
    candidate: KindleClippingBookCandidate
    patch: Partial<BookContentEntity>
    service: KindleClippingsServiceInterface
}): Promise<string | undefined> {
    const amazonCoverUrl = getCandidateAmazonCoverUrl(params.candidate)
    if (
        amazonCoverUrl &&
        isAmazonKindleCoverUrl(amazonCoverUrl) &&
        (await params.service.isReachableImageUrl(amazonCoverUrl))
    ) {
        return amazonCoverUrl
    }

    return params.patch.cover_url?.trim() || params.candidate.cover_url?.trim()
}

async function toBookMetadata(params: {
    candidate: KindleClippingBookCandidate
    patch?: Partial<BookContentEntity>
    service: KindleClippingsServiceInterface
}): Promise<KindleClippingBookMetadata> {
    const patch = params.patch ?? {}
    const coverUrl = await resolveBookCoverUrl({
        candidate: params.candidate,
        patch,
        service: params.service,
    })
    const kindle = {
        ...(params.candidate.kindle ?? {}),
        ...(patch.kindle ?? {}),
    }
    const patchPublishedDate = formatPublishedAtDate(patch.published_at)
    return {
        ...params.candidate,
        ...(patch.title ? { title: patch.title } : {}),
        ...(patch.subtitle ? { subtitle: patch.subtitle } : {}),
        ...(patch.authors?.length ? { authors: patch.authors } : {}),
        ...(patch.publisher ? { publisher: patch.publisher } : {}),
        ...(patchPublishedDate ? { published_date: patchPublishedDate } : {}),
        ...(patch.page_count ? { page_count: patch.page_count } : {}),
        ...(patch.language ? { language: patch.language } : {}),
        ...(patch.categories?.length ? { categories: patch.categories } : {}),
        ...(patch.description ? { description: patch.description } : {}),
        ...(patch.isbn_10?.length ? { isbn_10: patch.isbn_10 } : {}),
        ...(patch.isbn_13?.length ? { isbn_13: patch.isbn_13 } : {}),
        ...(coverUrl ? { cover_url: coverUrl } : {}),
        ...(patch.google_books ? { google_books: patch.google_books } : {}),
        ...(patch.open_library ? { open_library: patch.open_library } : {}),
        ...(Object.keys(kindle).length > 0 ? { kindle } : {}),
    }
}

function toSaveableBookContentEntity(
    book: KindleClippingBookMetadata,
): SaveableBookContentEntity | null {
    const isbn13 = normalizeBookIsbns([
        ...(book.isbn_13 ?? []),
        ...(book.isbn_10 ?? []),
    ])
    if (isbn13.length === 0) {
        return null
    }

    const coverUrl = book.cover_url?.trim()
    return {
        type: 'book',
        external_id: buildIsbnBookExternalId(isbn13[0]),
        title: book.title,
        ...(book.authors?.length ? { authors: book.authors } : {}),
        ...(book.subtitle?.trim() ? { subtitle: book.subtitle.trim() } : {}),
        ...(book.publisher?.trim() ? { publisher: book.publisher.trim() } : {}),
        ...(book.published_date?.trim()
            ? {
                  published_at: normalizeContentEntityOriginDate(
                      book.published_date,
                  ),
              }
            : {}),
        ...(book.page_count != null ? { page_count: book.page_count } : {}),
        ...(book.language?.trim() ? { language: book.language.trim() } : {}),
        ...(book.categories?.length ? { categories: book.categories } : {}),
        ...(book.description?.trim()
            ? { description: book.description.trim() }
            : {}),
        ...(book.isbn_10?.length ? { isbn_10: book.isbn_10 } : {}),
        isbn_13: isbn13,
        ...(coverUrl ? { cover_url: coverUrl } : {}),
        source_identity: 'isbn',
        ...(book.google_books ? { google_books: book.google_books } : {}),
        ...(book.open_library ? { open_library: book.open_library } : {}),
        ...(book.kindle ? { kindle: book.kindle } : {}),
    }
}

function toSaveableBookContentEntities(
    books: KindleClippingBookMetadata[],
): SaveableBookContentEntity[] {
    return books.flatMap((book) => {
        const entity = toSaveableBookContentEntity(book)
        return entity ? [entity] : []
    })
}

function buildFetchedBookSaveBatch(params: {
    bookEntities: SaveableBookContentEntity[]
    userId: string | null
}): SaveContentBatchInput {
    const itemsByExternalId = new Map<
        string,
        SaveContentBatchInput['items'][number]
    >()

    for (const bookEntity of params.bookEntities) {
        const externalId =
            typeof bookEntity.external_id === 'string'
                ? bookEntity.external_id.trim()
                : ''
        if (!externalId) {
            continue
        }
        if (itemsByExternalId.has(externalId)) {
            continue
        }

        itemsByExternalId.set(externalId, {
            data: bookEntity,
            skipEnrichmentScheduling: true,
            skipUserLibrary: params.userId == null,
            waitForEnrichment: false,
            waitForIndexing: false,
        })
    }

    return { items: [...itemsByExternalId.values()] }
}

async function saveFetchedBookMetadata(params: {
    bookEntities: SaveableBookContentEntity[]
    userId: string | null
    saveBatch: (batch: SaveContentBatchInput) => Promise<SaveContentBatchOutput>
    logger: LoggerServiceInterface
}): Promise<void> {
    const batch = buildFetchedBookSaveBatch({
        bookEntities: params.bookEntities,
        userId: params.userId,
    })
    if (batch.items.length === 0) {
        return
    }

    try {
        const result = await params.saveBatch(batch)
        const failures = result.results.filter((item) => !item.ok)
        if (failures.length > 0) {
            params.logger.warn('Failed to save fetched Kindle book metadata', {
                failures: failures.map((failure) => failure.error),
            })
        }
    } catch (error) {
        params.logger.warn('Failed to save fetched Kindle book metadata', {
            error,
        })
    }
}

async function enrichBookCandidate(params: {
    candidate: KindleClippingBookCandidate
    logger: LoggerServiceInterface
    enrichBook: (
        entity: Partial<BookContentEntity>,
    ) => Promise<BookMetadataPatch>
}): Promise<{
    lookupKey: string
    patch?: Partial<BookContentEntity>
}> {
    const lookupKey = getBookLookupKey(params.candidate)

    try {
        return {
            lookupKey,
            patch: await params.enrichBook(toBookEntity(params.candidate)),
        }
    } catch (error) {
        params.logger.warn('Failed to enrich Kindle clipping book metadata', {
            clientBookKey: params.candidate.clientBookKey,
            title: params.candidate.title,
            error,
        })
        return { lookupKey }
    }
}

async function enrichUniqueBookCandidates(params: {
    candidates: KindleClippingBookCandidate[]
    logger: LoggerServiceInterface
    enrichBook: (
        entity: Partial<BookContentEntity>,
    ) => Promise<BookMetadataPatch>
}): Promise<Map<string, Partial<BookContentEntity> | undefined>> {
    const patchesByLookupKey = new Map<
        string,
        Partial<BookContentEntity> | undefined
    >()

    for (
        let index = 0;
        index < params.candidates.length;
        index += BOOK_ENRICHMENT_BATCH_SIZE
    ) {
        const batch = params.candidates.slice(
            index,
            index + BOOK_ENRICHMENT_BATCH_SIZE,
        )
        const batchResults = await Promise.all(
            batch.map((candidate) =>
                enrichBookCandidate({
                    candidate,
                    enrichBook: params.enrichBook,
                    logger: params.logger,
                }),
            ),
        )

        batchResults.forEach((result) => {
            patchesByLookupKey.set(result.lookupKey, result.patch)
        })
    }

    return patchesByLookupKey
}

type KindleClippingsLogicDeps = {
    services: { kindleClippings: KindleClippingsServiceInterface }
    enrichBook: (
        entity: Partial<BookContentEntity>,
    ) => Promise<BookMetadataPatch>
    edgeBackgroundTask: EdgeBackgroundTaskServiceInterface
}

export class KindleClippingsLogic extends Logic<
    KindleClippingsLogicDeps,
    Record<string, never>
> {
    constructor(deps: KindleClippingsLogicDeps) {
        super({ deps, initialState: {} })
    }

    async enrichBooks(params: {
        payload: EnrichKindleClippingsBooksInput
        userId: string | null
        saveBatch: (
            batch: SaveContentBatchInput,
        ) => Promise<SaveContentBatchOutput>
        logger: LoggerServiceInterface
        backgroundTaskTracker?: BackgroundFunctionTaskTracker
    }): Promise<EnrichKindleClippingsBooksOutput> {
        const { payload } = params
        const deps = this.deps
        const candidates = (payload.books ?? [])
            .slice(0, MAX_BOOKS_PER_REQUEST)
            .map(normalizeBookCandidate)
            .filter(
                (candidate): candidate is KindleClippingBookCandidate =>
                    candidate != null,
            )

        if (payload.enrich === false) {
            return {
                books: await Promise.all(
                    candidates.map((candidate) =>
                        toBookMetadata({
                            candidate,
                            service: deps.services.kindleClippings,
                        }),
                    ),
                ),
            }
        }

        const patchesByLookupKey = await enrichUniqueBookCandidates({
            candidates: getUniqueBookCandidates(
                candidates.filter(
                    (candidate) => !hasSaveableFetchedBookMetadata(candidate),
                ),
            ),
            enrichBook: deps.enrichBook,
            logger: params.logger,
        })

        const books = await Promise.all(
            candidates.map((candidate) =>
                toBookMetadata({
                    candidate,
                    patch: hasSaveableFetchedBookMetadata(candidate)
                        ? undefined
                        : patchesByLookupKey.get(getBookLookupKey(candidate)),
                    service: deps.services.kindleClippings,
                }),
            ),
        )
        const bookEntities = toSaveableBookContentEntities(books)

        const savePromise = saveFetchedBookMetadata({
            bookEntities,
            userId: params.userId,
            saveBatch: params.saveBatch,
            logger: params.logger,
        })
        params.backgroundTaskTracker?.track({
            functionName: 'save-content-entity',
            promise: savePromise,
            contextLabel: 'enrich-kindle-clippings-books:save-fetched-books',
            payload: {
                bookCount: bookEntities.length,
            },
        })
        deps.edgeBackgroundTask.waitUntil(savePromise)

        return { books }
    }
}
