import type { EnrichContentOutput } from '@app/common/features/cloud-functions/services/types'
import type { BookContentEntity } from '@app/common/features/page-interactions/types'
import {
    buildBookIdentityAliasKeys,
    buildIsbnBookExternalId,
    normalizeBookIsbns,
} from '@app/common/features/books/identity'
import {
    isAmazonKindleCoverUrl,
    normalizeKindleCoverUrl,
} from '@app/common/features/books/kindle-cover'
import { getGlobalImageAssetPath, getPublicAssetUrl } from '~/utils/image-url'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import { BooksLogic } from '../logic'

type EnrichBookContentInput = {
    entity_id?: string
    waitForEnrichment?: boolean
}

function toMetadataObject(metadata: unknown): Partial<BookContentEntity> {
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
        return {}
    }

    return metadata as Partial<BookContentEntity>
}

function mergeBookMetadata(params: {
    existing: Partial<BookContentEntity>
    patch: Partial<BookContentEntity>
}): Partial<BookContentEntity> {
    const isbn13 = normalizeBookIsbns([
        ...(params.existing.isbn_13 ?? []),
        ...(params.patch.isbn_13 ?? []),
        ...(params.existing.isbn_10 ?? []),
        ...(params.patch.isbn_10 ?? []),
    ])

    return {
        ...params.existing,
        ...params.patch,
        ...(isbn13.length > 0 ? { isbn_13: isbn13 } : {}),
        google_books: {
            ...(params.existing.google_books ?? {}),
            ...(params.patch.google_books ?? {}),
        },
        open_library: {
            ...(params.existing.open_library ?? {}),
            ...(params.patch.open_library ?? {}),
        },
        kindle: {
            ...(params.existing.kindle ?? {}),
            ...(params.patch.kindle ?? {}),
        },
    }
}

function normalizeBookCoverMetadata(
    metadata: Partial<BookContentEntity>,
): Partial<BookContentEntity> {
    const coverUrl =
        normalizeKindleCoverUrl(metadata.cover_url) ?? metadata.cover_url
    const kindleCoverUrl =
        normalizeKindleCoverUrl(metadata.kindle?.cover_url) ??
        metadata.kindle?.cover_url

    return {
        ...metadata,
        ...(coverUrl ? { cover_url: coverUrl } : {}),
        ...(metadata.kindle || kindleCoverUrl
            ? {
                  kindle: {
                      ...(metadata.kindle ?? {}),
                      ...(kindleCoverUrl ? { cover_url: kindleCoverUrl } : {}),
                  },
              }
            : {}),
    }
}

function resolveKindleId(entity: Partial<BookContentEntity>): string | null {
    return (
        entity.kindle?.asin?.trim() ||
        entity.kindle?.kindle_book_id?.trim() ||
        null
    )
}

function getBookCoverStoragePath(contentEntityId: string): string {
    return getGlobalImageAssetPath(contentEntityId)
}

function isStoredBookCoverUrl(value: string, contentEntityId: string): boolean {
    return (
        value.includes(`/${getBookCoverStoragePath(contentEntityId)}`) ||
        value.includes(`/images/books/${contentEntityId}/cover`)
    )
}

function resolveBookCoverSourceUrl(
    entity: Partial<BookContentEntity>,
): string | undefined {
    const kindleCoverUrl = entity.kindle?.cover_url?.trim()
    if (isAmazonKindleCoverUrl(kindleCoverUrl)) {
        return kindleCoverUrl
    }

    return entity.cover_url?.trim() || kindleCoverUrl || undefined
}

function resolvePreferredBookCoverSourceUrl(
    entity: Partial<BookContentEntity>,
): string | undefined {
    return (
        entity.kindle?.cover_url?.trim() ||
        entity.cover_url?.trim() ||
        undefined
    )
}

function hasFetchedKindleBookMetadata(
    entity: Partial<BookContentEntity>,
): boolean {
    return (
        normalizeBookIsbns([
            ...(entity.isbn_13 ?? []),
            ...(entity.isbn_10 ?? []),
        ]).length > 0 && entity.source_identity === 'isbn'
    )
}

async function persistBookCover(params: {
    deps: FunctionHandlerDeps
    contentEntityId: string
    coverUrl?: string
}): Promise<string | undefined> {
    const coverUrl = params.coverUrl?.trim()
    if (!coverUrl) {
        return undefined
    }
    if (isStoredBookCoverUrl(coverUrl, params.contentEntityId)) {
        return coverUrl
    }

    try {
        const cover = await params.deps.services.books.fetchBookCover(coverUrl)
        const storagePath = getBookCoverStoragePath(params.contentEntityId)
        await params.deps.storage.books.uploadBookCover({
            storagePath,
            bytes: cover.bytes,
            contentType: cover.contentType,
        })

        return getPublicAssetUrl(
            { path: storagePath },
            params.deps.services.runtimeConfig,
        )
    } catch (error) {
        console.error('Failed to store book cover image:', {
            contentEntityId: params.contentEntityId,
            coverUrl,
            error,
        })
        return undefined
    }
}

export async function enrichBookContent(
    payload: EnrichBookContentInput,
    deps: FunctionHandlerDeps,
    _options?: FunctionHandlerOptions,
): Promise<EnrichContentOutput> {
    const entityId = payload.entity_id?.trim()
    if (!entityId) {
        return { success: false, updated: false, message: 'Missing entity_id' }
    }

    const row = await deps.storage.books.getBookContentEntity(entityId)
    if (!row || row.type !== 'book') {
        return { success: true, updated: false, message: 'Book not found' }
    }

    const metadata = {
        ...toMetadataObject(row.metadata),
        id: row.id,
        type: 'book' as const,
        external_id: row.external_id ?? undefined,
    }
    const initialStoredCoverUrl = await persistBookCover({
        deps,
        contentEntityId: row.id,
        coverUrl: resolveBookCoverSourceUrl(metadata),
    })
    let patch: Partial<BookContentEntity> = {}
    let bookEnrichmentError: unknown
    if (!hasFetchedKindleBookMetadata(metadata)) {
        try {
            patch = await new BooksLogic(deps.services.books).enrichBook(
                metadata,
            )
        } catch (error) {
            bookEnrichmentError = error
            if (!initialStoredCoverUrl) {
                throw error
            }
            console.warn(
                'Book metadata enrichment failed after storing cover:',
                {
                    contentEntityId: row.id,
                    error,
                },
            )
        }
    }
    const hasPatch = Object.keys(patch).length > 0
    const merged = normalizeBookCoverMetadata(
        mergeBookMetadata({ existing: metadata, patch }),
    )
    const storedCoverUrl =
        initialStoredCoverUrl ??
        (await persistBookCover({
            deps,
            contentEntityId: row.id,
            coverUrl: resolveBookCoverSourceUrl(merged),
        }))
    const hasStoredCover = storedCoverUrl != null
    if (!hasPatch && !hasStoredCover) {
        return {
            success: true,
            updated: false,
            message: 'No confident book metadata match',
            ...(payload.waitForEnrichment
                ? { entity: metadata as BookContentEntity }
                : {}),
        }
    }

    const canonicalIsbn = merged.isbn_13?.[0]
    const canonicalExternalId = canonicalIsbn
        ? buildIsbnBookExternalId(canonicalIsbn)
        : (row.external_id ?? undefined)
    let nextMetadata: Partial<BookContentEntity> = {
        ...merged,
        ...(storedCoverUrl ? { cover_url: storedCoverUrl } : {}),
        external_id: canonicalExternalId,
        source_identity: canonicalIsbn
            ? ('isbn' as const)
            : (merged.source_identity ?? 'kindle'),
    }
    let canonicalContentEntityId = row.id
    if (canonicalExternalId && canonicalExternalId !== row.external_id) {
        const existingCanonicalRow =
            await deps.storage.books.findBookByExternalId({
                externalId: canonicalExternalId,
                excludeContentEntityId: row.id,
            })
        if (existingCanonicalRow) {
            canonicalContentEntityId = existingCanonicalRow.id
            const existingCanonicalMetadata = {
                ...toMetadataObject(existingCanonicalRow.metadata),
                id: existingCanonicalRow.id,
                type: 'book' as const,
                external_id: existingCanonicalRow.external_id ?? undefined,
            }
            const canonicalStoredCoverUrl = await persistBookCover({
                deps,
                contentEntityId: existingCanonicalRow.id,
                coverUrl: resolvePreferredBookCoverSourceUrl(nextMetadata),
            })
            nextMetadata = {
                ...mergeBookMetadata({
                    existing: existingCanonicalMetadata,
                    patch: nextMetadata,
                }),
                ...(canonicalStoredCoverUrl
                    ? { cover_url: canonicalStoredCoverUrl }
                    : {}),
                id: existingCanonicalRow.id,
                external_id: canonicalExternalId,
                source_identity: 'isbn' as const,
            }

            await deps.storage.pageInteractions.updateContentEntity({
                userId: deps.userId ?? '',
                contentEntityId: existingCanonicalRow.id,
                data: nextMetadata,
            })
            await deps.storage.pageInteractions.updateContentEntity({
                userId: deps.userId ?? '',
                contentEntityId: row.id,
                data: {
                    ...metadata,
                    superseded_by_content_id: existingCanonicalRow.id,
                },
            })
        }
    }

    if (canonicalContentEntityId === row.id) {
        await deps.storage.pageInteractions.updateContentEntity({
            userId: deps.userId ?? '',
            contentEntityId: row.id,
            data: nextMetadata,
        })
    }

    if (
        canonicalContentEntityId === row.id &&
        canonicalExternalId &&
        canonicalExternalId !== row.external_id
    ) {
        await deps.storage.books.updateBookExternalId({
            contentEntityId: row.id,
            externalId: canonicalExternalId,
        })
    }

    const aliasKeys = buildBookIdentityAliasKeys({
        isbns: nextMetadata.isbn_13 ?? [],
        marketplaceDomain: nextMetadata.kindle?.marketplace_domain,
        kindleId: resolveKindleId(nextMetadata),
    })
    if (aliasKeys.length > 0) {
        await deps.storage.books.upsertBookIdentityAliases(
            aliasKeys.map((aliasKey) => ({
                aliasKey,
                bookContentId: canonicalContentEntityId,
                aliasSource: aliasKey.startsWith('isbn:') ? 'isbn' : 'kindle',
                confidence: aliasKey.startsWith('isbn:') ? 'high' : 'medium',
                metadata: {
                    google_books: nextMetadata.google_books,
                    open_library: nextMetadata.open_library,
                },
            })),
        )
    }

    return {
        success: true,
        updated: true,
        ...(bookEnrichmentError
            ? { message: 'Stored book cover; book metadata enrichment failed' }
            : {}),
        entity: {
            ...nextMetadata,
            id: canonicalContentEntityId,
            type: 'book',
        } as BookContentEntity,
    }
}
