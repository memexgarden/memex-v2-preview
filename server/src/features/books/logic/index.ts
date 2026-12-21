import type { BookContentEntity } from '@app/common/features/page-interactions/types'
import { normalizeBookIsbns } from '@app/common/features/books/identity'
import type {
    BookMetadataProviderServiceInterface,
    OpenLibraryAuthorDoc,
    OpenLibraryDoc,
    OpenLibraryEditionDoc,
} from '../services'
import type { BookMetadataPatch, BookProviderMatchConfidence } from '../types'
import {
    escapeRegExp,
    getAuthorMatchingVariants,
    getAuthorNameMatchStrength,
    getOpenLibrarySearchText,
    getStrongestAuthorMatch,
    normalizeCompactUnicodeSearchText,
    normalizeOpenLibraryQueryText,
    normalizeSearchText,
    normalizeUnicodeSearchText,
    stripSubtitle,
    toTrimmedString,
    type AuthorMatchStrength,
} from '../utils/matching'

type OpenLibraryTitleAuthorMatch = {
    doc: OpenLibraryDoc
    edition?: OpenLibraryEditionDoc
    confidence: BookProviderMatchConfidence
    editionSpecific: boolean
    requiresFallbackRanking: boolean
    authorMatchStrength: AuthorMatchStrength
}

type OpenLibraryTitleMatchKind =
    | 'exact'
    | 'subtitle'
    | 'expanded'
    | 'meaningful_tokens'
    | 'contains'

type OpenLibraryTitleMatch = {
    confidence: BookProviderMatchConfidence
    kind: OpenLibraryTitleMatchKind
}

const OPEN_LIBRARY_COVER_BASE_URL = 'https://covers.openlibrary.org/b'
const MAX_OPEN_LIBRARY_CATEGORIES = 5
const TITLE_FILLER_TOKENS = new Set([
    'a',
    'an',
    'and',
    'by',
    'book',
    'edition',
    'for',
    'from',
    'in',
    'of',
    'on',
    'or',
    'part',
    'the',
    'to',
    'vol',
    'volume',
    'with',
    'without',
])

function getTitleSearchQuery(value: string): string {
    return getOpenLibrarySearchText(value)
}

function getFallbackTitleSearchQueries(params: {
    title: string
    authors: string[]
}): string[] {
    const titleSearchQuery = getTitleSearchQuery(params.title)
    const mainTitleSearchQuery = getTitleSearchQuery(
        stripSubtitle(params.title),
    )
    const reducedTitleSearchQuery = removeAuthorBylineFromTitleSearchQuery({
        titleSearchQuery,
        authors: params.authors,
    })
    const reducedMainTitleSearchQuery = removeAuthorBylineFromTitleSearchQuery({
        titleSearchQuery: mainTitleSearchQuery,
        authors: params.authors,
    })

    return [
        ...new Set([
            titleSearchQuery,
            reducedTitleSearchQuery,
            mainTitleSearchQuery,
            reducedMainTitleSearchQuery,
        ]),
    ].filter(Boolean)
}

function removeAuthorBylineFromTitleSearchQuery(params: {
    titleSearchQuery: string
    authors: string[]
}): string {
    return params.authors
        .flatMap(getAuthorMatchingVariants)
        .reduce((titleSearchQuery, authorVariant) => {
            const authorPattern = authorVariant
                .split(/\s+/)
                .filter(Boolean)
                .map(escapeRegExp)
                .join('\\s+')
            if (!authorPattern) {
                return titleSearchQuery
            }

            return titleSearchQuery.replace(
                new RegExp(`\\bby\\s+${authorPattern}\\b`, 'i'),
                ' ',
            )
        }, params.titleSearchQuery)
        .replace(/\s+/g, ' ')
        .trim()
}

function removeTrailingAuthorSuffixFromTitle(params: {
    title: string
    authors: unknown
}): string {
    let title = params.title
    const authors = Array.isArray(params.authors)
        ? params.authors
              .filter((author): author is string => typeof author === 'string')
              .map((author) => author.trim())
              .filter(Boolean)
        : []

    for (const author of [...authors].sort(
        (left, right) => right.length - left.length,
    )) {
        title = title.replace(
            new RegExp(`\\s*[-–—]\\s*${escapeRegExp(author)}\\s*$`, 'i'),
            '',
        )
    }

    const normalizedAuthorSuffixes = new Set(
        authors.flatMap(getAuthorMatchingVariants).map(normalizeSearchText),
    )
    const trailingDashSuffix = title.match(
        /^(?<title>.+?)\s*[-–—]\s*(?<suffix>.+?)\s*$/u,
    )
    if (
        trailingDashSuffix?.groups?.title &&
        normalizedAuthorSuffixes.has(
            normalizeSearchText(trailingDashSuffix.groups.suffix),
        )
    ) {
        title = trailingDashSuffix.groups.title
    }

    return normalizeOpenLibraryQueryText(title)
}

function isDomainLikeAuthor(value: string): boolean {
    const normalized = value.trim().toLowerCase()
    if (!normalized) {
        return false
    }

    if (normalized.includes('://')) {
        return true
    }

    return /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}(?:\/|$)/.test(normalized)
}

function getFirstSearchableAuthor(values: unknown): string | undefined {
    return Array.isArray(values)
        ? values.find(
              (value): value is string =>
                  typeof value === 'string' &&
                  Boolean(value.trim()) &&
                  !isDomainLikeAuthor(value),
          )
        : undefined
}

function hasMatchingAuthor(params: {
    incomingAuthors: string[]
    candidateAuthors: string[]
}): AuthorMatchStrength | null {
    if (params.incomingAuthors.length === 0) {
        return null
    }

    return getStrongestAuthorMatch(
        params.incomingAuthors.flatMap(getAuthorMatchingVariants),
        params.candidateAuthors,
    )
}

function normalizeOpenLibraryAuthorKey(value: string): string {
    return value.trim().replace(/^\/?authors\//, '')
}

function hasMatchingOpenLibraryAuthor(params: {
    incomingAuthors: string[]
    candidateAuthors: string[]
    candidateAuthorKeys: string[]
    resolvedAuthorKeys: Set<string>
}): AuthorMatchStrength | null {
    if (
        params.candidateAuthorKeys.some((authorKey) =>
            params.resolvedAuthorKeys.has(
                normalizeOpenLibraryAuthorKey(authorKey),
            ),
        )
    ) {
        return 'key'
    }

    return hasMatchingAuthor({
        incomingAuthors: params.incomingAuthors,
        candidateAuthors: params.candidateAuthors,
    })
}

function normalizeBookIsbn10Values(values: readonly string[]): string[] {
    return [
        ...new Set(
            values
                .map((value) => value.replace(/[^0-9Xx]/g, '').toUpperCase())
                .filter((value) => /^[0-9]{9}[0-9X]$/.test(value)),
        ),
    ]
}

function extractOpenLibraryIsbn13Values(doc: OpenLibraryDoc): string[] {
    return normalizeBookIsbns(doc.isbn ?? [])
}

function getOpenLibraryIsbnValues(params: {
    doc: OpenLibraryDoc
    edition?: OpenLibraryEditionDoc
}): string[] {
    const values: string[] = []
    values.push(...(params.edition?.isbn ?? []))
    values.push(...(params.doc.isbn ?? []))
    values.push(
        ...(params.doc.editions?.docs ?? []).flatMap(
            (edition) => edition.isbn ?? [],
        ),
    )
    return [...new Set(values.map(toTrimmedString).filter(Boolean))]
}

function normalizeOpenLibraryEditionKey(value: string): string {
    return value.trim().replace(/^\/?books\//, '')
}

function getFirstOpenLibraryEditionKey(
    doc: OpenLibraryDoc,
): string | undefined {
    return doc.edition_key?.map(normalizeOpenLibraryEditionKey).find(Boolean)
}

function getOpenLibraryCoverId(params: {
    doc: OpenLibraryDoc
    edition?: OpenLibraryEditionDoc
}): number | undefined {
    if (
        typeof params.edition?.cover_i === 'number' &&
        params.edition.cover_i > 0
    ) {
        return params.edition.cover_i
    }
    if (typeof params.doc.cover_i === 'number' && params.doc.cover_i > 0) {
        return params.doc.cover_i
    }

    return undefined
}

function getOpenLibraryCoverUrl(params: {
    doc: OpenLibraryDoc
    edition?: OpenLibraryEditionDoc
}): string | undefined {
    const coverId = getOpenLibraryCoverId(params)
    if (coverId) {
        return `${OPEN_LIBRARY_COVER_BASE_URL}/id/${coverId}-L.jpg?default=false`
    }

    const editionKey = getOpenLibraryEditionKey(params)
    if (editionKey) {
        return `${OPEN_LIBRARY_COVER_BASE_URL}/olid/${editionKey}-L.jpg?default=false`
    }

    return undefined
}

function getOpenLibraryEditionKey(params: {
    doc: OpenLibraryDoc
    edition?: OpenLibraryEditionDoc
}): string | undefined {
    return params.edition?.key
        ? normalizeOpenLibraryEditionKey(params.edition.key)
        : getFirstOpenLibraryEditionKey(params.doc)
}

function buildOpenLibraryMetadataPatch(params: {
    doc: OpenLibraryDoc
    edition?: OpenLibraryEditionDoc
    confidence: BookProviderMatchConfidence
    reason: string
}): BookMetadataPatch {
    const isbnValues = getOpenLibraryIsbnValues({
        doc: params.doc,
        edition: params.edition,
    })
    const isbn13Values = normalizeBookIsbns(isbnValues)
    const isbn10Values = normalizeBookIsbn10Values(isbnValues)
    const publisher = (params.edition?.publisher ?? params.doc.publisher)
        ?.map(toTrimmedString)
        .find(Boolean)
    const language = (params.edition?.language ?? params.doc.language)
        ?.map(toTrimmedString)
        .find(Boolean)
    const editionKey = getOpenLibraryEditionKey(params)
    const coverId = getOpenLibraryCoverId(params)
    const coverUrl = getOpenLibraryCoverUrl(params)
    const pageCount =
        params.edition?.number_of_pages ?? params.doc.number_of_pages_median
    const title = toTrimmedString(params.edition?.title ?? params.doc.title)
    const categories =
        params.doc.subject
            ?.map(toTrimmedString)
            .filter(Boolean)
            .slice(0, MAX_OPEN_LIBRARY_CATEGORIES) ?? []

    const publicationYear = params.doc.first_publish_year

    return {
        ...(title ? { title } : {}),
        ...(toTrimmedString(params.edition?.subtitle)
            ? { subtitle: toTrimmedString(params.edition?.subtitle) }
            : {}),
        ...(Array.isArray(params.doc.author_name) &&
        params.doc.author_name.length > 0
            ? { authors: params.doc.author_name }
            : {}),
        ...(publisher ? { publisher } : {}),
        ...(typeof publicationYear === 'number'
            ? { published_at: new Date(0).setUTCFullYear(publicationYear) }
            : {}),
        ...(typeof pageCount === 'number' && pageCount > 0
            ? { page_count: pageCount }
            : {}),
        ...(language ? { language } : {}),
        ...(categories.length > 0 ? { categories } : {}),
        ...(isbn10Values.length > 0 ? { isbn_10: isbn10Values } : {}),
        ...(isbn13Values.length > 0 ? { isbn_13: isbn13Values } : {}),
        ...(coverUrl ? { cover_url: coverUrl } : {}),
        open_library: {
            ...(toTrimmedString(params.doc.key)
                ? { work_key: toTrimmedString(params.doc.key) }
                : {}),
            ...(editionKey ? { edition_key: editionKey } : {}),
            ...(typeof coverId === 'number' ? { cover_id: coverId } : {}),
            match_confidence: params.confidence,
            match_reason: params.reason,
        },
    }
}

function getMeaningfulTitleTokens(value: string): string[] {
    return normalizeUnicodeSearchText(value)
        .split(/\s+/)
        .filter(
            (token) =>
                token.length > 1 &&
                !/^\d+$/.test(token) &&
                !TITLE_FILLER_TOKENS.has(token),
        )
}

function getMeaningfulTitleTokenMatch(params: {
    incomingTitle: string
    candidateTitle: string
}): OpenLibraryTitleMatch | null {
    const compactIncomingTitle = normalizeCompactUnicodeSearchText(
        params.incomingTitle,
    )
    const compactCandidateTitle = normalizeCompactUnicodeSearchText(
        params.candidateTitle,
    )
    if (
        compactIncomingTitle.length >= 12 &&
        compactIncomingTitle === compactCandidateTitle
    ) {
        return { confidence: 'high', kind: 'meaningful_tokens' }
    }

    const incomingTokens = new Set(
        getMeaningfulTitleTokens(params.incomingTitle),
    )
    const candidateTokens = new Set(
        getMeaningfulTitleTokens(params.candidateTitle),
    )
    if (incomingTokens.size < 3 || candidateTokens.size < 3) {
        return null
    }

    const commonTokenCount = [...incomingTokens].filter((token) =>
        candidateTokens.has(token),
    ).length
    const incomingCoverage = commonTokenCount / incomingTokens.size
    if (commonTokenCount >= 3 && incomingCoverage === 1) {
        return { confidence: 'high', kind: 'meaningful_tokens' }
    }

    return null
}

function getOpenLibraryTitleMatch(params: {
    incomingTitle: string
    candidateTitle: string
}): OpenLibraryTitleMatch | null {
    const incomingTitle = normalizeUnicodeSearchText(params.incomingTitle)
    const candidateTitle = normalizeUnicodeSearchText(params.candidateTitle)
    if (!incomingTitle || !candidateTitle) {
        return null
    }

    if (incomingTitle === candidateTitle) {
        return { confidence: 'high', kind: 'exact' }
    }

    const incomingBaseTitle = normalizeUnicodeSearchText(
        stripSubtitle(params.incomingTitle),
    )
    if (
        incomingBaseTitle &&
        incomingBaseTitle ===
            normalizeUnicodeSearchText(stripSubtitle(params.candidateTitle))
    ) {
        return { confidence: 'medium', kind: 'subtitle' }
    }

    if (
        candidateTitle.startsWith(`${incomingTitle} `) &&
        candidateTitle.slice(incomingTitle.length).trim().split(/\s+/).length >=
            2
    ) {
        return { confidence: 'high', kind: 'expanded' }
    }

    const meaningfulTokenMatch = getMeaningfulTitleTokenMatch(params)
    if (meaningfulTokenMatch) {
        return meaningfulTokenMatch
    }

    if (
        incomingTitle.length >= 12 &&
        candidateTitle.length >= 12 &&
        (incomingTitle.includes(candidateTitle) ||
            candidateTitle.includes(incomingTitle))
    ) {
        return { confidence: 'low', kind: 'contains' }
    }

    return null
}

function getOpenLibraryTitleConfidence(params: {
    incomingTitle: string
    candidateTitle: string
}): BookProviderMatchConfidence | null {
    return getOpenLibraryTitleMatch(params)?.confidence ?? null
}

function getOpenLibraryMatchReason(
    confidence: BookProviderMatchConfidence,
): string {
    if (confidence === 'high') {
        return 'title_author'
    }
    if (confidence === 'medium') {
        return 'title_author_partial'
    }
    return 'title_author_low_confidence'
}

function getOpenLibraryEditionScore(edition?: OpenLibraryEditionDoc): number {
    if (!edition) {
        return 0
    }

    return (
        normalizeBookIsbns(edition.isbn ?? []).length * 8 +
        normalizeBookIsbn10Values(edition.isbn ?? []).length * 4 +
        (typeof edition.cover_i === 'number' && edition.cover_i > 0 ? 18 : 0) +
        (edition.publisher?.length ?? 0) * 3 +
        (edition.language?.length ?? 0) * 3 +
        (typeof edition.number_of_pages === 'number' &&
        edition.number_of_pages > 0
            ? 8
            : 0) +
        (toTrimmedString(edition.subtitle) ? 8 : 0) +
        (toTrimmedString(edition.full_title) ? 4 : 0)
    )
}

function getOpenLibraryDocScore(params: {
    doc: OpenLibraryDoc
    edition?: OpenLibraryEditionDoc
}): number {
    return (
        extractOpenLibraryIsbn13Values(params.doc).length * 8 +
        normalizeBookIsbn10Values(params.doc.isbn ?? []).length * 4 +
        (typeof params.doc.cover_i === 'number' && params.doc.cover_i > 0
            ? 16
            : 0) +
        (params.doc.edition_key?.length ?? 0) * 4 +
        (params.doc.publisher?.length ?? 0) * 2 +
        (params.doc.subject?.length ?? 0) +
        (params.doc.language?.length ?? 0) * 3 +
        (typeof params.doc.number_of_pages_median === 'number' &&
        params.doc.number_of_pages_median > 0
            ? 6
            : 0) +
        getOpenLibraryEditionScore(params.edition)
    )
}

function hasLowQualityPublisher(params: {
    doc: OpenLibraryDoc
    edition?: OpenLibraryEditionDoc
}): boolean {
    return (params.edition?.publisher ?? params.doc.publisher ?? [])
        .map((publisher) => normalizeSearchText(publisher))
        .some(
            (publisher) =>
                publisher === 'imprint unknown' ||
                publisher === 'n a' ||
                publisher === 'na',
        )
}

function chooseRichestOpenLibraryDoc(docs: OpenLibraryDoc[]): OpenLibraryDoc {
    const [richestDoc] = [...docs].sort(
        (left, right) =>
            getOpenLibraryDocScore({ doc: right }) -
            getOpenLibraryDocScore({ doc: left }),
    )
    if (!richestDoc) {
        throw new Error('Cannot choose an OpenLibrary doc from an empty list')
    }

    return richestDoc
}

function getSharedOpenLibraryIsbns(docs: OpenLibraryDoc[]): string[] {
    const isbnSets = docs.map(
        (doc) => new Set(normalizeBookIsbns(doc.isbn ?? [])),
    )
    if (isbnSets.length === 0 || isbnSets.some((set) => set.size === 0)) {
        return []
    }

    const [firstSet, ...remainingSets] = isbnSets
    return [...firstSet].filter((isbn) =>
        remainingSets.every((set) => set.has(isbn)),
    )
}

function selectDuplicateOpenLibraryMatch(
    docs: OpenLibraryDoc[],
): OpenLibraryDoc | null {
    if (docs.length < 2 || getSharedOpenLibraryIsbns(docs).length === 0) {
        return null
    }

    return chooseRichestOpenLibraryDoc(docs)
}

function getOpenLibraryAuthorNameScore(params: {
    incomingAuthor: string
    candidateName: string
}): number | null {
    const strength = getAuthorNameMatchStrength({
        incomingAuthor: params.incomingAuthor,
        candidateAuthor: params.candidateName,
    })
    if (!strength) {
        return null
    }

    return {
        key: 55,
        exact: 50,
        reordered: 48,
        middle_name: 44,
        initials: 40,
        weak: 25,
    }[strength]
}

function getOpenLibraryAuthorScore(params: {
    author: string
    title: string
    doc: OpenLibraryAuthorDoc
}): number | null {
    const nameCandidates = [
        params.doc.name,
        ...(params.doc.alternate_names ?? []),
    ].filter(
        (value): value is string =>
            typeof value === 'string' && Boolean(value.trim()),
    )
    const bestNameScore = nameCandidates
        .map((candidateName) =>
            getOpenLibraryAuthorNameScore({
                incomingAuthor: params.author,
                candidateName,
            }),
        )
        .filter((score): score is number => score != null)
        .sort((left, right) => right - left)[0]
    if (typeof bestNameScore !== 'number') {
        return null
    }

    const workCount =
        typeof params.doc.work_count === 'number' && params.doc.work_count > 0
            ? params.doc.work_count
            : 0
    const workCountScore = Math.min(30, Math.log10(workCount + 1) * 8)
    const normalizedTitle = normalizeSearchText(stripSubtitle(params.title))
    const normalizedTopWork = normalizeSearchText(params.doc.top_work ?? '')
    const topWorkScore =
        normalizedTitle &&
        normalizedTopWork &&
        (normalizedTitle === normalizedTopWork ||
            normalizedTitle.includes(normalizedTopWork) ||
            normalizedTopWork.includes(normalizedTitle))
            ? 15
            : 0

    return bestNameScore + workCountScore + topWorkScore
}

export class BooksLogic {
    constructor(
        private readonly service: BookMetadataProviderServiceInterface,
    ) {}

    async enrichBook(
        entity: Partial<BookContentEntity>,
    ): Promise<BookMetadataPatch> {
        const isbnMatch = await this.lookupByIsbn(entity)
        if (isbnMatch) {
            return isbnMatch
        }

        return (await this.lookupByTitleAuthor(entity)) ?? {}
    }

    private async lookupByIsbn(
        entity: Partial<BookContentEntity>,
    ): Promise<BookMetadataPatch | null> {
        const isbns = normalizeBookIsbns([
            ...(entity.isbn_13 ?? []),
            ...(entity.isbn_10 ?? []),
        ])
        if (isbns.length === 0) {
            return null
        }

        for (const isbn of isbns) {
            const docs = await this.service.searchOpenLibrary({
                query: { q: `isbn:${isbn}` },
                limit: 10,
            })
            const exactDoc = docs.find((doc) =>
                extractOpenLibraryIsbn13Values(doc).includes(isbn),
            )
            if (exactDoc) {
                return buildOpenLibraryMetadataPatch({
                    doc: exactDoc,
                    confidence: 'high',
                    reason: 'isbn',
                })
            }
        }

        return null
    }

    private async lookupByTitleAuthor(
        entity: Partial<BookContentEntity>,
    ): Promise<BookMetadataPatch | null> {
        const title = removeTrailingAuthorSuffixFromTitle({
            title: toTrimmedString(entity.title),
            authors: entity.authors,
        })
        const author = getFirstSearchableAuthor(entity.authors)
        if (!title || !author) {
            return null
        }

        const incomingAuthors = Array.isArray(entity.authors)
            ? entity.authors.filter(
                  (value): value is string =>
                      typeof value === 'string' &&
                      Boolean(value.trim()) &&
                      !isDomainLikeAuthor(value),
              )
            : []
        const strictMatches = this.getTitleAuthorMatchesFromDocs({
            title,
            incomingAuthors,
            resolvedAuthorKeys: new Set(),
            docs: await this.service.searchOpenLibrary({
                query: {
                    title: getOpenLibrarySearchText(title),
                    author: getOpenLibrarySearchText(author),
                },
                limit: 10,
            }),
        })
        const titleAuthorMatch = this.selectTitleAuthorMatch(strictMatches)
        if (
            titleAuthorMatch &&
            titleAuthorMatch.authorMatchStrength === 'exact' &&
            typeof getOpenLibraryCoverId({
                doc: titleAuthorMatch.doc,
                edition: titleAuthorMatch.edition,
            }) === 'number' &&
            !titleAuthorMatch.requiresFallbackRanking
        ) {
            return buildOpenLibraryMetadataPatch({
                doc: titleAuthorMatch.doc,
                edition: titleAuthorMatch.edition,
                confidence: titleAuthorMatch.confidence,
                reason: titleAuthorMatch.reason,
            })
        }

        const resolvedAuthorKeys = await this.resolveAuthorKeys({
            title,
            author: getOpenLibrarySearchText(author),
        })
        const resolvedAuthorKeySet = new Set(resolvedAuthorKeys)
        const fallbackMatches = [...strictMatches]
        for (const titleSearchQuery of getFallbackTitleSearchQueries({
            title,
            authors: incomingAuthors,
        })) {
            for (const resolvedAuthorKey of resolvedAuthorKeys) {
                fallbackMatches.push(
                    ...this.getTitleAuthorMatchesFromDocs({
                        title,
                        incomingAuthors,
                        resolvedAuthorKeys: resolvedAuthorKeySet,
                        docs: await this.service.searchOpenLibrary({
                            query: {
                                q: titleSearchQuery,
                                authorKey: resolvedAuthorKey,
                            },
                            limit: 10,
                        }),
                    }),
                )
            }
            fallbackMatches.push(
                ...this.getTitleAuthorMatchesFromDocs({
                    title,
                    incomingAuthors,
                    resolvedAuthorKeys: resolvedAuthorKeySet,
                    docs: await this.service.searchOpenLibrary({
                        query: { q: titleSearchQuery },
                        limit: 10,
                    }),
                }),
            )
            const selectedMatch = this.selectTitleAuthorMatch(fallbackMatches)
            if (selectedMatch) {
                return buildOpenLibraryMetadataPatch({
                    doc: selectedMatch.doc,
                    edition: selectedMatch.edition,
                    confidence: selectedMatch.confidence,
                    reason: selectedMatch.reason,
                })
            }
        }
        return null
    }

    private getTitleAuthorMatchesFromDocs(params: {
        title: string
        incomingAuthors: string[]
        resolvedAuthorKeys: Set<string>
        docs: OpenLibraryDoc[]
    }): OpenLibraryTitleAuthorMatch[] {
        return params.docs
            .map((doc) => {
                const workTitleConfidence = getOpenLibraryTitleConfidence({
                    incomingTitle: params.title,
                    candidateTitle: doc.title ?? '',
                })
                const authorMatchStrength = hasMatchingOpenLibraryAuthor({
                    incomingAuthors: params.incomingAuthors,
                    candidateAuthors: doc.author_name ?? [],
                    candidateAuthorKeys: doc.author_key ?? [],
                    resolvedAuthorKeys: params.resolvedAuthorKeys,
                })
                if (!authorMatchStrength) {
                    return null
                }

                const titleMatch = this.getBestTitleMatchForDoc({
                    title: params.title,
                    doc,
                    workTitleConfidence,
                })
                return titleMatch
                    ? {
                          ...titleMatch,
                          authorMatchStrength,
                      }
                    : null
            })
            .filter(
                (match): match is OpenLibraryTitleAuthorMatch => match != null,
            )
    }

    private getBestTitleMatchForDoc(params: {
        title: string
        doc: OpenLibraryDoc
        workTitleConfidence: BookProviderMatchConfidence | null
    }): {
        doc: OpenLibraryDoc
        edition?: OpenLibraryEditionDoc
        confidence: BookProviderMatchConfidence
        editionSpecific: boolean
        requiresFallbackRanking: boolean
    } | null {
        const editionMatches =
            params.doc.editions?.docs
                ?.map((edition) => {
                    const candidates = [
                        edition.title,
                        edition.subtitle,
                        edition.full_title,
                        edition.title && edition.subtitle
                            ? `${edition.title} ${edition.subtitle}`
                            : undefined,
                    ].filter(
                        (value): value is string =>
                            typeof value === 'string' && Boolean(value.trim()),
                    )
                    const titleMatch = candidates
                        .map((candidateTitle) =>
                            getOpenLibraryTitleMatch({
                                incomingTitle: params.title,
                                candidateTitle,
                            }),
                        )
                        .filter(
                            (value): value is OpenLibraryTitleMatch =>
                                value != null,
                        )
                        .sort(
                            (left, right) =>
                                this.getConfidenceRank(right.confidence) -
                                    this.getConfidenceRank(left.confidence) ||
                                this.getTitleMatchKindRank(right.kind) -
                                    this.getTitleMatchKindRank(left.kind),
                        )[0]

                    return titleMatch
                        ? {
                              doc: params.doc,
                              edition,
                              confidence: titleMatch.confidence,
                              editionSpecific: true,
                              requiresFallbackRanking:
                                  titleMatch.kind === 'meaningful_tokens',
                          }
                        : null
                })
                .filter(
                    (
                        match,
                    ): match is {
                        doc: OpenLibraryDoc
                        edition: OpenLibraryEditionDoc
                        confidence: BookProviderMatchConfidence
                        editionSpecific: true
                        requiresFallbackRanking: boolean
                    } => match != null,
                ) ?? []

        const [bestEditionMatch] = [...editionMatches].sort(
            (left, right) =>
                this.getConfidenceRank(right.confidence) -
                    this.getConfidenceRank(left.confidence) ||
                getOpenLibraryDocScore({
                    doc: right.doc,
                    edition: right.edition,
                }) -
                    getOpenLibraryDocScore({
                        doc: left.doc,
                        edition: left.edition,
                    }),
        )

        if (
            bestEditionMatch &&
            (!params.workTitleConfidence ||
                this.getConfidenceRank(bestEditionMatch.confidence) >=
                    this.getConfidenceRank(params.workTitleConfidence))
        ) {
            return bestEditionMatch
        }

        if (!params.workTitleConfidence) {
            return null
        }

        return {
            doc: params.doc,
            confidence: params.workTitleConfidence,
            editionSpecific: false,
            requiresFallbackRanking: false,
        }
    }

    private selectTitleAuthorMatch(matches: OpenLibraryTitleAuthorMatch[]): {
        doc: OpenLibraryDoc
        edition?: OpenLibraryEditionDoc
        confidence: BookProviderMatchConfidence
        reason: string
        requiresFallbackRanking: boolean
        authorMatchStrength: AuthorMatchStrength
    } | null {
        const uniqueMatches = this.dedupeTitleAuthorMatches(matches)
        for (const confidence of ['high', 'medium', 'low'] as const) {
            const confidenceMatches = uniqueMatches.filter(
                (match) => match.confidence === confidence,
            )
            if (confidenceMatches.length === 1) {
                const [match] = confidenceMatches
                const selectedConfidence =
                    match.authorMatchStrength === 'key'
                        ? 'medium'
                        : match.confidence
                return {
                    doc: match.doc,
                    edition: match.edition,
                    confidence: selectedConfidence,
                    reason:
                        match.editionSpecific &&
                        match.authorMatchStrength === 'key'
                            ? 'title_author_edition'
                            : getOpenLibraryMatchReason(selectedConfidence),
                    requiresFallbackRanking: match.requiresFallbackRanking,
                    authorMatchStrength: match.authorMatchStrength,
                }
            }

            const duplicateDoc = selectDuplicateOpenLibraryMatch(
                confidenceMatches.map((match) => match.doc),
            )
            if (duplicateDoc) {
                return {
                    doc: duplicateDoc,
                    confidence: 'medium',
                    reason: 'title_author_duplicate_isbn',
                    requiresFallbackRanking: false,
                    authorMatchStrength: 'exact',
                }
            }

            const selectedScoredMatch =
                this.selectHighestScoredTitleAuthorMatch(confidenceMatches)
            if (selectedScoredMatch) {
                return {
                    doc: selectedScoredMatch.doc,
                    edition: selectedScoredMatch.edition,
                    confidence:
                        selectedScoredMatch.authorMatchStrength === 'key'
                            ? 'medium'
                            : selectedScoredMatch.confidence,
                    reason: selectedScoredMatch.editionSpecific
                        ? 'title_author_edition'
                        : getOpenLibraryMatchReason(
                              selectedScoredMatch.confidence,
                          ),
                    requiresFallbackRanking:
                        selectedScoredMatch.requiresFallbackRanking,
                    authorMatchStrength:
                        selectedScoredMatch.authorMatchStrength,
                }
            }
        }

        return null
    }

    private dedupeTitleAuthorMatches(
        matches: OpenLibraryTitleAuthorMatch[],
    ): OpenLibraryTitleAuthorMatch[] {
        const matchesByKey = new Map<string, OpenLibraryTitleAuthorMatch>()
        for (const match of matches) {
            const matchKey = `${match.doc.key ?? ''}|${
                getOpenLibraryEditionKey({
                    doc: match.doc,
                    edition: match.edition,
                }) ?? ''
            }`
            const existingMatch = matchesByKey.get(matchKey)
            if (
                !existingMatch ||
                this.getTitleAuthorMatchScore(match) >
                    this.getTitleAuthorMatchScore(existingMatch)
            ) {
                matchesByKey.set(matchKey, match)
            }
        }

        return [...matchesByKey.values()]
    }

    private selectHighestScoredTitleAuthorMatch(
        matches: OpenLibraryTitleAuthorMatch[],
    ): OpenLibraryTitleAuthorMatch | null {
        if (matches.length === 0) {
            return null
        }

        const [bestMatch, secondBestMatch] = [...matches].sort(
            (left, right) =>
                this.getTitleAuthorMatchScore(right) -
                this.getTitleAuthorMatchScore(left),
        )
        if (
            !bestMatch ||
            (secondBestMatch &&
                this.getTitleAuthorMatchScore(bestMatch) -
                    this.getTitleAuthorMatchScore(secondBestMatch) <=
                    5)
        ) {
            return null
        }

        return bestMatch
    }

    private getTitleAuthorMatchScore(
        match: OpenLibraryTitleAuthorMatch,
    ): number {
        const titleScore =
            this.getConfidenceRank(match.confidence) * 1_000 +
            (match.editionSpecific ? 25 : 0)
        const authorScore =
            {
                key: 100,
                exact: 80,
                reordered: 40,
                middle_name: 40,
                initials: 40,
                weak: 10,
            }[match.authorMatchStrength] ?? 0
        const firstPublishYearScore =
            typeof match.doc.first_publish_year === 'number'
                ? Math.max(0, 2030 - match.doc.first_publish_year) / 2
                : 0

        return (
            titleScore +
            authorScore +
            firstPublishYearScore +
            getOpenLibraryDocScore({
                doc: match.doc,
                edition: match.edition,
            }) -
            (hasLowQualityPublisher({
                doc: match.doc,
                edition: match.edition,
            })
                ? 40
                : 0)
        )
    }

    private getConfidenceRank(confidence: BookProviderMatchConfidence): number {
        return confidence === 'high' ? 3 : confidence === 'medium' ? 2 : 1
    }

    private getTitleMatchKindRank(kind: OpenLibraryTitleMatchKind): number {
        return {
            exact: 5,
            subtitle: 4,
            expanded: 3,
            meaningful_tokens: 2,
            contains: 1,
        }[kind]
    }

    private async resolveAuthorKeys(params: {
        title: string
        author: string
    }): Promise<string[]> {
        if (!normalizeSearchText(params.author)) {
            return []
        }

        const docs = await this.service.searchOpenLibraryAuthors({
            author: params.author,
            limit: 20,
        })
        const scoredDocs = docs
            .map((doc) => {
                const key = normalizeOpenLibraryAuthorKey(doc.key ?? '')
                const score = getOpenLibraryAuthorScore({
                    title: params.title,
                    author: params.author,
                    doc,
                })
                return key && typeof score === 'number' ? { key, score } : null
            })
            .filter(
                (match): match is { key: string; score: number } =>
                    match != null,
            )
            .sort((left, right) => right.score - left.score)
        const bestScore = scoredDocs[0]?.score
        if (typeof bestScore !== 'number' || bestScore < 60) {
            return []
        }

        return [
            ...new Set(
                scoredDocs
                    .filter(
                        (match) =>
                            match.score >= 60 && bestScore - match.score <= 5,
                    )
                    .slice(0, 3)
                    .map((match) => match.key),
            ),
        ]
    }
}
