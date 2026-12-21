import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import { Logic } from '@app/common/features/core/logic/logic'
import type {
    FileDragOverEvent,
    FileDropEvent,
    FileInputChangeEvent,
    KindleClippingCardEntity,
    KindleClippingsDatePresetOption,
    KindleClippingsToolLandingLogicDependencies,
    KindleClippingsToolLandingLogicState,
    KindleResultEntities,
    ProcessStatus,
} from './kindle-clippings-tool-landing-types'
import {
    buildKindleClippingsBookExport,
    exportKindleClippingsToCsv,
    exportKindleClippingsToJson,
    parseKindleClippingsText,
} from '@/features/kindle-clippings'
import type {
    KindleClippingBookCandidate,
    KindleClippingEntry,
    KindleClippingBookMetadata,
    KindleClippingsBookExport,
    KindleClippingsOutputFormat,
    KindleClippingsParseResult,
} from '@app/common/features/kindle-clippings/types'
import type {
    AnnotationEntity,
    BookContentEntity,
    ContentEntity,
    SelectorEntity,
} from '@app/common/features/page-interactions/types'
import { toContentEntityReferences } from '@app/common/features/page-interactions/types'
import { normalizeContentEntityOriginDate } from '@app/common/features/page-interactions/utils/content-entity-origin-date'
import type { JSONContent } from '@app/common/types/tiptap-json-content'
import { EventEmitter } from '@app/common/features/core/events/event-emitter'
import { normalizeDateFromFreeText } from '@app/common/utils/normalize-date-from-free-text'
import type { BackgroundModuleRemoteInterfaces } from '@/background-worker/types'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type { ExtUICapabilities } from '@/ui-scripts/ui-capabilities'
import type { ImageSupportBackgroundRemoteInterface } from '@/features/image-support/background/types'
import type { KindleClippingsToolBackgroundRemoteInterface } from '@/features/kindle-clippings/background/types'
import {
    KINDLE_IMPORT_AUTH_QUERY_PARAM,
    KINDLE_IMPORT_AUTH_QUERY_VALUE,
} from '@/features/kindle-import/types'
import {
    type KindleClippingsDateFilterFromPreset,
    type KindleClippingsDateFilterToPreset,
    type StoredKindleClippingsImportState,
} from '@/features/kindle-clippings/storage/import-state'

export type {
    KindleClippingsDateFilterFromPreset,
    KindleClippingsDateFilterToPreset,
} from '@/features/kindle-clippings/storage/import-state'
export { createKindleClippingsToolLandingLogicDependencies } from './kindle-clippings-tool-landing-dependencies'
export type {
    KindleClippingCardEntity,
    KindleClippingsDatePresetOption,
    KindleClippingsToolLandingLogicDependencies,
    KindleClippingsToolLandingLogicState,
    KindleResultEntities,
} from './kindle-clippings-tool-landing-types'

type StoreLastImportStateOverrides =
    Partial<KindleClippingsToolLandingLogicState> & {
        manualImportStartedAt?: number
        previousManualImportStartedAt?: number | null
    }

const CARD_TIMESTAMP = 0
const EMPTY_RESULT_ENTITIES: KindleResultEntities = {
    bookEntities: {},
    clippingEntitiesByBookKey: {},
    contentEntitiesById: {},
    referencesByContentEntityId: {},
}
const RESULT_CARD_EVENTS = new EventEmitter()
const RESULT_CARD_STATE = {
    contentEntities: {},
    currentContentEntity: undefined,
    referencesByContentEntityId: {},
    user: undefined,
}
const RESULT_CARD_GLOBAL_LOGIC = {
    state: RESULT_CARD_STATE,
    plugins: {},
    events: RESULT_CARD_EVENTS,
    addContentEntitiesToCache: () => {},
    openVideoMiniPlayer: () => {},
    registerOverlay: () => {},
    unregisterOverlay: () => {},
    getOverlayZIndex: () => undefined,
}
function getPlainBookMetadata(
    parsed: KindleClippingsParseResult,
): KindleClippingBookMetadata[] {
    return parsed.books.map((book) => ({ ...book }))
}

function buildExport(input: {
    parsed: KindleClippingsParseResult | null
    books: KindleClippingBookMetadata[]
}): KindleClippingsBookExport[] {
    if (!input.parsed) {
        return []
    }

    return buildKindleClippingsBookExport({
        parsed: input.parsed,
        books: input.books,
    })
}

function buildKindleResultCardContext(
    contentEntitiesById: Record<string, ContentEntity>,
    imageSupport: Pick<
        ImageSupportBackgroundRemoteInterface,
        'fetchImage'
    > | null,
    uiCapabilities: ExtUICapabilities,
): ExtUIContextType {
    return {
        uiCapabilities,
        events: RESULT_CARD_EVENTS,
        globalState: {
            ...RESULT_CARD_STATE,
            contentEntities: contentEntitiesById,
        },
        globalLogic: {
            ...RESULT_CARD_GLOBAL_LOGIC,
            state: {
                ...RESULT_CARD_STATE,
                contentEntities: contentEntitiesById,
            },
        },
        bgModules: imageSupport ? { imageSupport } : {},
        services: {},
    } as unknown as ExtUIContextType
}

function buildBookCardEntity(
    book: KindleClippingsBookExport,
): BookContentEntity & { unsaved: true } {
    return {
        id: `kindle-book:${book.clientBookKey}`,
        created_at: CARD_TIMESTAMP,
        updated_at: CARD_TIMESTAMP,
        type: 'book',
        title: book.title,
        authors: book.authors,
        subtitle: book.subtitle,
        publisher: book.publisher,
        published_at: normalizeContentEntityOriginDate(book.published_date),
        page_count: book.page_count,
        language: book.language,
        categories: book.categories,
        description: book.description,
        isbn_10: book.isbn_10,
        isbn_13: book.isbn_13,
        cover_url: book.cover_url,
        source_identity: 'kindle',
        google_books: book.google_books,
        open_library: book.open_library,
        external_id: book.clientBookKey,
        unsaved: true,
    }
}

function getClippingCreatedAt(clipping: KindleClippingEntry): number {
    return normalizeDateFromFreeText(clipping.addedOn ?? null) ?? CARD_TIMESTAMP
}

function buildClippingSelectorEntity(input: {
    clipping: KindleClippingEntry
    bookEntity: BookContentEntity & { unsaved: true }
}): SelectorEntity & { unsaved: true } {
    const { clipping, bookEntity } = input
    const fallbackText = clipping.rawMetadata.trim()
    const quote = clipping.content?.trim() || fallbackText || clipping.type
    const createdAt = getClippingCreatedAt(clipping)

    return {
        id: `kindle-selector:${clipping.id}`,
        created_at: createdAt,
        updated_at: createdAt,
        type: 'selector',
        selector_type: 'text_selector',
        target_id: bookEntity.id,
        target_entity: bookEntity,
        quote,
        color: 1,
        ...(clipping.pageStart != null
            ? { page_number: clipping.pageStart }
            : {}),
        unsaved: true,
    }
}

function buildMemexReferenceContent(selectorId: string): JSONContent {
    return {
        type: 'doc',
        content: [
            {
                type: 'memex-reference',
                attrs: { contentId: selectorId },
            },
        ],
    }
}

function buildAnnotationCardEntity(input: {
    clipping: KindleClippingEntry
    selectorEntity: SelectorEntity
}): AnnotationEntity & { unsaved: true } {
    const { clipping, selectorEntity } = input
    const fallbackText = clipping.rawMetadata.trim()
    const text = clipping.content?.trim() || fallbackText || clipping.type
    const createdAt = getClippingCreatedAt(clipping)

    return {
        id: `kindle-clipping:${clipping.id}`,
        created_at: createdAt,
        updated_at: createdAt,
        type: 'annotation',
        content: buildMemexReferenceContent(selectorEntity.id),
        text,
        reference_content_ids: [selectorEntity.id],
        unsaved: true,
    }
}

function buildKindleResultEntities(
    books: KindleClippingsBookExport[],
): KindleResultEntities {
    const bookEntities: KindleResultEntities['bookEntities'] = {}
    const clippingEntitiesByBookKey: KindleResultEntities['clippingEntitiesByBookKey'] =
        {}
    const contentEntitiesById: KindleResultEntities['contentEntitiesById'] = {}
    const referencesByContentEntityId: KindleResultEntities['referencesByContentEntityId'] =
        {}

    for (const book of books) {
        const bookEntity = buildBookCardEntity(book)
        bookEntities[book.clientBookKey] = bookEntity
        contentEntitiesById[bookEntity.id] = bookEntity
        clippingEntitiesByBookKey[book.clientBookKey] = []

        for (const clipping of book.highlights) {
            const selectorEntity = buildClippingSelectorEntity({
                clipping,
                bookEntity,
            })
            const annotationEntity = buildAnnotationCardEntity({
                clipping,
                selectorEntity,
            })

            contentEntitiesById[selectorEntity.id] = selectorEntity
            contentEntitiesById[annotationEntity.id] = annotationEntity
            referencesByContentEntityId[annotationEntity.id] = {
                contentEntityIds: toContentEntityReferences([
                    selectorEntity.id,
                ]),
                tagIds: [],
            }
            clippingEntitiesByBookKey[book.clientBookKey].push({
                clipping,
                entity: annotationEntity,
            })
        }
    }

    return {
        bookEntities,
        clippingEntitiesByBookKey,
        contentEntitiesById,
        referencesByContentEntityId,
    }
}

function getEndOfTodayTimestamp(now: Date): number {
    return new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate(),
        23,
        59,
        59,
        999,
    ).getTime()
}

function getClippingTimestamp(clipping: KindleClippingEntry): number | null {
    return normalizeDateFromFreeText(clipping.addedOn ?? null)
}

export function filterKindleClippingsByDateRange(input: {
    parsed: KindleClippingsParseResult
    fromTimestamp?: number
    toTimestamp?: number
    now?: Date
}): KindleClippingsParseResult {
    const highlights = input.parsed.highlights.filter((highlight) => {
        const clippingTimestamp = getClippingTimestamp(highlight)

        if (clippingTimestamp == null) {
            return input.fromTimestamp == null
        }

        if (
            input.fromTimestamp != null &&
            clippingTimestamp < input.fromTimestamp
        ) {
            return false
        }

        if (
            input.toTimestamp != null &&
            clippingTimestamp > input.toTimestamp
        ) {
            return false
        }

        return true
    })
    const bookKeys = new Set(highlights.map((highlight) => highlight.bookKey))

    return {
        ...input.parsed,
        books: input.parsed.books.filter((book) =>
            bookKeys.has(book.clientBookKey),
        ),
        highlights,
    }
}

export function getKindleClippingsOutput(input: {
    books: KindleClippingsBookExport[]
    format: KindleClippingsOutputFormat
}): string {
    return input.format === 'json'
        ? exportKindleClippingsToJson(input.books)
        : exportKindleClippingsToCsv(input.books)
}

export type KindleClippingBookMetadataBatchFetcher = (
    books: KindleClippingBookCandidate[],
) => Promise<KindleClippingBookMetadata[]>

export function createKindleClippingBookEnricher(
    fetchBookMetadataBatch: KindleClippingBookMetadataBatchFetcher,
): (
    parsed: KindleClippingsParseResult,
) => Promise<KindleClippingBookMetadata[]> {
    return async (parsed) => {
        if (parsed.books.length === 0) {
            return []
        }

        const uniqueBooks = getUniqueBookLookupCandidates(parsed.books)
        const enrichedByClientBookKey = new Map<
            string,
            KindleClippingBookMetadata
        >()
        const enrichedByLookupKey = new Map<
            string,
            KindleClippingBookMetadata
        >()

        const enrichedBooks = await fetchBookMetadataBatch(uniqueBooks)
        for (const book of enrichedBooks) {
            enrichedByClientBookKey.set(book.clientBookKey, book)
            enrichedByLookupKey.set(getBookLookupKey(book), book)
        }

        return parsed.books.map((book) => {
            const metadata =
                enrichedByClientBookKey.get(book.clientBookKey) ??
                enrichedByLookupKey.get(getBookLookupKey(book))

            return toCandidateMetadata({
                candidate: book,
                metadata,
            })
        })
    }
}

export function getPlainKindleClippingBookMetadata(
    parsed: KindleClippingsParseResult,
): KindleClippingBookMetadata[] {
    return parsed.books.map((book) => ({ ...book }))
}

function normalizeBookLookupValue(value: string): string {
    return value.toLowerCase().replace(/\s+/g, ' ').trim()
}

function getBookLookupKey(book: KindleClippingBookCandidate): string {
    return JSON.stringify({
        title: normalizeBookLookupValue(book.title),
        authors: (book.authors ?? []).map(normalizeBookLookupValue),
    })
}

function getUniqueBookLookupCandidates(
    books: KindleClippingBookCandidate[],
): KindleClippingBookCandidate[] {
    const byLookupKey = new Map<string, KindleClippingBookCandidate>()
    books.forEach((book) => {
        const lookupKey = getBookLookupKey(book)
        if (!byLookupKey.has(lookupKey)) {
            byLookupKey.set(lookupKey, book)
        }
    })
    return [...byLookupKey.values()]
}

function toCandidateMetadata(params: {
    candidate: KindleClippingBookCandidate
    metadata?: KindleClippingBookMetadata
}): KindleClippingBookMetadata {
    if (!params.metadata) {
        return params.candidate
    }

    return {
        ...params.metadata,
        clientBookKey: params.candidate.clientBookKey,
    }
}

function getKindleClippingsExportContentType(
    format: KindleClippingsOutputFormat,
): string {
    return format === 'json'
        ? 'application/json;charset=utf-8'
        : 'text/csv;charset=utf-8'
}

function getDateFilterFromPresetOptions(
    lastSuccessfulParseAt: number | null,
): KindleClippingsDatePresetOption[] {
    return [
        { id: 'beginning', label: 'Since beginning' },
        ...(lastSuccessfulParseAt != null
            ? [
                  {
                      id: 'last-success',
                      label: `Since last time: ${new Date(
                          lastSuccessfulParseAt,
                      ).toLocaleString()}`,
                  },
              ]
            : []),
        { id: 'custom', label: 'Custom' },
    ]
}

function getDateFilterToPresetOptions(): KindleClippingsDatePresetOption[] {
    return [
        { id: 'today', label: 'Today' },
        { id: 'custom', label: 'Custom' },
    ]
}

function highlightMatchesQuery(
    clipping: KindleClippingEntry,
    query: string,
): boolean {
    const normalizedQuery = query.trim().toLowerCase()
    if (!normalizedQuery) {
        return true
    }

    return [
        clipping.type,
        clipping.content,
        clipping.rawMetadata,
        clipping.addedOn,
        clipping.title,
        clipping.author,
    ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(normalizedQuery)
}

function bookMetadataMatchesQuery(
    book: KindleClippingsBookExport,
    query: string,
): boolean {
    const normalizedQuery = query.trim().toLowerCase()
    if (!normalizedQuery) {
        return true
    }

    return [
        book.title,
        ...(book.authors ?? []),
        book.description,
        book.publisher,
        book.published_date,
        book.language,
        ...(book.isbn_10 ?? []),
        ...(book.isbn_13 ?? []),
    ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(normalizedQuery)
}

function bookMatchesQuery(
    book: KindleClippingsBookExport,
    query: string,
): boolean {
    return (
        bookMetadataMatchesQuery(book, query) ||
        book.highlights.some((highlight) =>
            highlightMatchesQuery(highlight, query),
        )
    )
}

function getSelectedBookView(input: {
    books: KindleClippingsBookExport[]
    resultEntities: KindleResultEntities
    selectedBookKey: string | null
    query: string
}): Pick<
    KindleClippingsToolLandingLogicState,
    | 'visibleBooks'
    | 'selectedBook'
    | 'selectedBookKey'
    | 'visibleClippingEntities'
> {
    const visibleBooks = input.books.filter((book) =>
        bookMatchesQuery(book, input.query),
    )
    const selectedBook =
        visibleBooks.find(
            (book) => book.clientBookKey === input.selectedBookKey,
        ) ??
        visibleBooks[0] ??
        null
    const resolvedBookKey = selectedBook?.clientBookKey ?? null
    const selectedBookMatchesMetadata =
        selectedBook != null
            ? bookMetadataMatchesQuery(selectedBook, input.query)
            : false

    return {
        visibleBooks,
        selectedBook,
        selectedBookKey: resolvedBookKey,
        visibleClippingEntities: (resolvedBookKey != null
            ? input.resultEntities.clippingEntitiesByBookKey[resolvedBookKey]
            : []
        ).filter(
            ({ clipping }) =>
                selectedBookMatchesMetadata ||
                highlightMatchesQuery(clipping, input.query),
        ),
    }
}

function buildCompiledResultState(input: {
    parsed: KindleClippingsParseResult
    books: KindleClippingBookMetadata[]
    selectedBookKey: string | null
    query: string
    imageSupport: Pick<
        ImageSupportBackgroundRemoteInterface,
        'fetchImage'
    > | null
    uiCapabilities: ExtUICapabilities
}): Pick<
    KindleClippingsToolLandingLogicState,
    | 'books'
    | 'visibleBooks'
    | 'canExport'
    | 'resultEntities'
    | 'resultCardContext'
    | 'selectedBook'
    | 'selectedBookKey'
    | 'visibleClippingEntities'
> {
    const books = buildExport({
        parsed: input.parsed,
        books: input.books,
    })
    const resultEntities = buildKindleResultEntities(books)

    return {
        books,
        canExport: books.length > 0,
        resultEntities,
        resultCardContext: buildKindleResultCardContext(
            resultEntities.contentEntitiesById,
            input.imageSupport,
            input.uiCapabilities,
        ),
        ...getSelectedBookView({
            books,
            resultEntities,
            selectedBookKey: input.selectedBookKey,
            query: input.query,
        }),
    }
}

function getEmptyCompiledResultState(
    uiCapabilities: ExtUICapabilities,
): Pick<
    KindleClippingsToolLandingLogicState,
    | 'books'
    | 'visibleBooks'
    | 'canExport'
    | 'resultEntities'
    | 'resultCardContext'
    | 'selectedBook'
    | 'selectedBookKey'
    | 'visibleClippingEntities'
> {
    return {
        books: [],
        visibleBooks: [],
        canExport: false,
        resultEntities: EMPTY_RESULT_ENTITIES,
        resultCardContext: buildKindleResultCardContext(
            {},
            null,
            uiCapabilities,
        ),
        selectedBook: null,
        selectedBookKey: null,
        visibleClippingEntities: [],
    }
}

export function getBookMetadataForStorage(
    books: KindleClippingsBookExport[],
): KindleClippingBookMetadata[] {
    return books.map((book) => {
        const { highlights, ...metadata } = book
        void highlights
        return metadata
    })
}

function canRestoreImportState(
    value: StoredKindleClippingsImportState | null,
): value is StoredKindleClippingsImportState {
    return (
        value != null &&
        typeof value.sourceText === 'string' &&
        value.parsed != null &&
        Array.isArray(value.parsed.books) &&
        Array.isArray(value.parsed.highlights) &&
        Array.isArray(value.bookMetadata)
    )
}

function hasEnrichedBookMetadata(book: KindleClippingBookMetadata): boolean {
    return Boolean(
        book.cover_url?.trim() ||
        book.subtitle?.trim() ||
        book.publisher?.trim() ||
        book.published_date?.trim() ||
        book.description?.trim() ||
        book.language?.trim() ||
        book.page_count != null ||
        book.google_books != null ||
        book.open_library != null ||
        (book.isbn_10?.length ?? 0) > 0 ||
        (book.isbn_13?.length ?? 0) > 0 ||
        (book.categories?.length ?? 0) > 0,
    )
}

function shouldRefreshRestoredImportState(
    state: StoredKindleClippingsImportState,
): boolean {
    if (state.bookMetadataEnrichmentStatus === 'complete') {
        return false
    }

    return (
        state.shouldEnrich &&
        state.bookMetadata.length > 0 &&
        state.bookMetadata.some((book) => !hasEnrichedBookMetadata(book))
    )
}

function getDefaultDeps(): Required<
    Pick<
        KindleClippingsToolLandingLogicDependencies,
        'enrichBooks' | 'now' | 'redirectTo'
    >
> {
    return {
        enrichBooks: async (parsed) =>
            getPlainKindleClippingBookMetadata(parsed),
        now: () => new Date(),
        redirectTo: (url: string) => window.location.assign(url),
    }
}

type KindleClippingsToolLandingLogicDeps = {
    bgModules?: Pick<BackgroundModuleRemoteInterfaces, 'errorHandling'>
    services: { logger: LoggerServiceInterface }
    initialInputs: KindleClippingsToolLandingLogicDependencies
}

export class KindleClippingsToolLandingLogic extends Logic<
    KindleClippingsToolLandingLogicDeps,
    KindleClippingsToolLandingLogicState
> {
    private inputs: KindleClippingsToolLandingLogicDependencies
    private lastImportStateSave: Promise<void> = Promise.resolve()

    constructor(deps: KindleClippingsToolLandingLogicDeps) {
        const props = deps.initialInputs
        const now = props.now?.() ?? new Date()
        const shouldRestoreImportState =
            props.persistence != null && props.persistImportState !== false

        super({
            deps,

            initialState: {
                loadTimestampState: 'pristine',
                loadTimestampError: null,
                restoreState: 'pristine',
                restoreError: null,
                enrichRestoredState: 'pristine',
                enrichRestoredError: null,
                saveAndSearchState: 'pristine',
                saveAndSearchError: null,
                persistImportState: 'pristine',
                persistImportError: null,
                parseState: 'pristine',
                parseError: null,
                enrichState: 'pristine',
                enrichError: null,
                readFileState: 'pristine',
                readFileError: null,
                saveTimestampState: 'pristine',
                saveTimestampError: null,
                sourceText: '',
                filename: null,
                format: 'json',
                shouldEnrich: true,
                dateFilterFromPreset: 'beginning',
                dateFilterFromPresetOptions:
                    getDateFilterFromPresetOptions(null),
                dateFilterFromTimestamp: undefined,
                dateFilterToPreset: 'today',
                dateFilterToPresetOptions: getDateFilterToPresetOptions(),
                dateFilterToTimestamp: getEndOfTodayTimestamp(now),
                isDateFilterOpen: false,
                isDateFilterFromPresetOpen: false,
                isDateFilterToPresetOpen: false,
                dateFilterButtonElement: null,
                fromPresetButtonElement: null,
                toPresetButtonElement: null,
                lastSuccessfulParseAt: null,
                status: shouldRestoreImportState ? 'restoring' : 'pristine',
                error: null,
                notice: null,
                query: '',
                parsed: null,
                bookMetadataEnrichmentStatus: 'not-requested',
                ...getEmptyCompiledResultState(props.uiCapabilities),
            },
        })
        this.inputs = props
    }

    protected async onInitialize(): Promise<void> {
        const persistence = this.inputs.persistence

        await this.executeTask('loadTimestamp', async () => {
            try {
                if (persistence) {
                    const lastSuccessfulParseAt =
                        await persistence.getLastSuccessfulParseTime()
                    this.setState({
                        lastSuccessfulParseAt,
                        dateFilterFromPresetOptions:
                            getDateFilterFromPresetOptions(
                                lastSuccessfulParseAt,
                            ),
                    })
                }
            } catch (storageError) {
                this.deps.services.logger.warn(
                    'Failed to load Kindle clipping parse timestamp',
                    { error: storageError },
                )
                throw storageError
            }
        })

        if (this.signal.aborted) return
        await this.executeTask('restore', async () => {
            try {
                const storedImportState =
                    persistence && this.inputs.persistImportState !== false
                        ? await persistence.getLastImportState()
                        : null
                if (this.signal.aborted) return
                if (canRestoreImportState(storedImportState)) {
                    const lastSuccessfulParseAt =
                        storedImportState.lastSuccessfulParseAt
                    this.setState({
                        sourceText: storedImportState.sourceText,
                        filename: storedImportState.filename,
                        format: storedImportState.format,
                        shouldEnrich: storedImportState.shouldEnrich,
                        dateFilterFromPreset:
                            storedImportState.dateFilterFromPreset,
                        dateFilterFromTimestamp:
                            storedImportState.dateFilterFromTimestamp,
                        dateFilterToPreset:
                            storedImportState.dateFilterToPreset,
                        dateFilterToTimestamp:
                            storedImportState.dateFilterToTimestamp,
                        lastSuccessfulParseAt,
                        dateFilterFromPresetOptions:
                            getDateFilterFromPresetOptions(
                                lastSuccessfulParseAt,
                            ),
                        status: 'success',
                        error: null,
                        notice: storedImportState.notice,
                        query: storedImportState.query,
                        parsed: storedImportState.parsed,
                        bookMetadataEnrichmentStatus:
                            storedImportState.bookMetadataEnrichmentStatus ??
                            'not-requested',
                        ...buildCompiledResultState({
                            parsed: storedImportState.parsed,
                            books: storedImportState.bookMetadata,
                            selectedBookKey: storedImportState.selectedBookKey,
                            query: storedImportState.query,
                            imageSupport: this.inputs.imageSupport ?? null,
                            uiCapabilities: this.inputs.uiCapabilities,
                        }),
                    })
                    if (shouldRefreshRestoredImportState(storedImportState)) {
                        await this.refreshRestoredImportStateMetadata(
                            storedImportState,
                        )
                    }
                    return
                }
            } catch (storageError) {
                this.deps.services.logger.warn(
                    'Failed to restore Kindle clipping import',
                    { error: storageError },
                )
                throw storageError
            }
        })

        if (this.state.status === 'restoring') {
            this.setState({ status: 'pristine' })
        }
    }

    private storeLastImportState = (
        overrides: StoreLastImportStateOverrides = {},
    ): Promise<void> => {
        const persistence = this.inputs.persistence
        const state = {
            ...this.state,
            ...overrides,
        }
        const parsed = state.parsed
        if (
            !persistence ||
            this.inputs.persistImportState === false ||
            !parsed ||
            !state.canExport ||
            (state.saveAndSearchState === 'running' &&
                overrides.manualImportStartedAt == null)
        ) {
            return Promise.resolve()
        }

        const deps = { ...getDefaultDeps(), ...this.inputs }
        return this.queueImportStateWrite(async () => {
            await persistence.saveLastImportState({
                savedAt: deps.now().getTime(),
                sourceText: state.sourceText,
                filename: state.filename,
                format: state.format,
                shouldEnrich: state.shouldEnrich,
                dateFilterFromPreset: state.dateFilterFromPreset,
                dateFilterFromTimestamp: state.dateFilterFromTimestamp,
                dateFilterToPreset: state.dateFilterToPreset,
                dateFilterToTimestamp: state.dateFilterToTimestamp,
                lastSuccessfulParseAt: state.lastSuccessfulParseAt,
                manualImportStartedAt: state.manualImportStartedAt,
                previousManualImportStartedAt:
                    state.previousManualImportStartedAt,
                parsed,
                bookMetadata: getBookMetadataForStorage(state.books),
                bookMetadataEnrichmentStatus:
                    state.bookMetadataEnrichmentStatus,
                selectedBookKey: state.selectedBookKey,
                query: state.query,
                notice: state.notice,
            })
        })
    }

    private queueImportStateWrite(write: () => Promise<void>): Promise<void> {
        const result = this.lastImportStateSave.then(async () => {
            // Rule W: write even if the Logic has unmounted.
            const operation = Promise.resolve().then(write)
            const task = this.executeTask('persistImport', () => operation)
            try {
                await operation
            } catch (error) {
                this.captureError(error, 'kindle-clippings:write-import-state')
                throw error
            } finally {
                await task
            }
        })
        // The task records failures. Keep the queue open for the next write.
        this.lastImportStateSave = result.catch(() => {})
        return result
    }

    private captureError(error: unknown, context: string): void {
        this.deps.bgModules?.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: { context, errorClass: 'yellow' },
        })
    }

    private refreshRestoredImportStateMetadata = async (
        storedImportState: StoredKindleClippingsImportState,
    ): Promise<void> => {
        await this.executeTask('enrichRestored', async () => {
            this.setState({ status: 'enriching' })
            try {
                const deps = { ...getDefaultDeps(), ...this.inputs }
                const enrichedBooks = await deps.enrichBooks(
                    storedImportState.parsed,
                )
                const compiledState = buildCompiledResultState({
                    parsed: storedImportState.parsed,
                    books: enrichedBooks,
                    selectedBookKey: storedImportState.selectedBookKey,
                    query: storedImportState.query,
                    imageSupport: this.inputs.imageSupport ?? null,
                    uiCapabilities: this.inputs.uiCapabilities,
                })
                this.setState({
                    ...compiledState,
                    bookMetadataEnrichmentStatus: 'complete',
                    status: 'success',
                })
                // The write queue records persistence failures separately.
                void this.storeLastImportState({
                    parsed: storedImportState.parsed,
                    ...compiledState,
                    bookMetadataEnrichmentStatus: 'complete',
                    status: 'success',
                })
            } catch (enrichmentError) {
                this.deps.services.logger.warn(
                    'Failed to refresh restored Kindle clipping book metadata',
                    { error: enrichmentError },
                )
                this.setState({ status: 'success' })
                throw enrichmentError
            }
        })
    }

    setSourceText = (sourceText: string) => {
        this.setState({ sourceText })
    }

    selectFormat = (format: KindleClippingsOutputFormat) => {
        this.setFormat(
            format === this.state.format
                ? format === 'json'
                    ? 'csv'
                    : 'json'
                : format,
        )
    }

    setFormat = (format: KindleClippingsOutputFormat) => {
        this.setState({ format })
        void this.storeLastImportState({ format })
    }

    setQuery = (query: string) => {
        const selectedBookView = getSelectedBookView({
            books: this.state.books,
            resultEntities: this.state.resultEntities,
            selectedBookKey: this.state.selectedBookKey,
            query,
        })
        this.setState({
            query,
            ...selectedBookView,
        })
        void this.storeLastImportState({
            query,
            ...selectedBookView,
        })
    }

    setSelectedBookKey = (selectedBookKey: string) => {
        const selectedBookView = getSelectedBookView({
            books: this.state.books,
            resultEntities: this.state.resultEntities,
            selectedBookKey,
            query: this.state.query,
        })
        this.setState(selectedBookView)
        void this.storeLastImportState(selectedBookView)
    }

    setDateFilterFromPreset = (value: string) => {
        const preset: KindleClippingsDateFilterFromPreset =
            value === 'last-success'
                ? 'last-success'
                : value === 'custom'
                  ? 'custom'
                  : 'beginning'

        this.setState({
            dateFilterFromPreset: preset,
            isDateFilterFromPresetOpen: false,
            ...(preset === 'beginning'
                ? { dateFilterFromTimestamp: undefined }
                : {}),
            ...(preset === 'last-success'
                ? {
                      dateFilterFromTimestamp:
                          this.state.lastSuccessfulParseAt ?? undefined,
                  }
                : {}),
        })
    }

    setDateFilterToPreset = (value: string) => {
        const preset: KindleClippingsDateFilterToPreset =
            value === 'custom' ? 'custom' : 'today'
        const now = this.inputs.now?.() ?? new Date()

        this.setState({
            dateFilterToPreset: preset,
            isDateFilterToPresetOpen: false,
            ...(preset === 'today'
                ? { dateFilterToTimestamp: getEndOfTodayTimestamp(now) }
                : {}),
        })
    }

    setDateFilterFromTimestamp = (value?: number) => {
        this.setState({
            dateFilterFromTimestamp: value,
            dateFilterFromPreset: value == null ? 'beginning' : 'custom',
        })
    }

    setDateFilterToTimestamp = (value?: number) => {
        this.setState({
            dateFilterToTimestamp: value,
            dateFilterToPreset: 'custom',
        })
    }

    setDateFilterButtonElement = (element: HTMLButtonElement | null) => {
        this.setState({ dateFilterButtonElement: element })
    }

    setFromPresetButtonElement = (element: HTMLButtonElement | null) => {
        this.setState({ fromPresetButtonElement: element })
    }

    setToPresetButtonElement = (element: HTMLButtonElement | null) => {
        this.setState({ toPresetButtonElement: element })
    }

    onDateFilterClose = () => {
        this.setState({ isDateFilterOpen: false })
    }

    onDateFilterToggle = () => {
        this.setState({ isDateFilterOpen: !this.state.isDateFilterOpen })
    }

    onDateFilterFromPresetClose = () => {
        this.setState({ isDateFilterFromPresetOpen: false })
    }

    onDateFilterFromPresetToggle = () => {
        this.setState({
            isDateFilterFromPresetOpen: !this.state.isDateFilterFromPresetOpen,
        })
    }

    onDateFilterToPresetClose = () => {
        this.setState({ isDateFilterToPresetOpen: false })
    }

    onDateFilterToPresetToggle = () => {
        this.setState({
            isDateFilterToPresetOpen: !this.state.isDateFilterToPresetOpen,
        })
    }

    processText = async (text: string) => {
        this.setState({ parseState: 'running', parseError: null })
        const trimmedText = text.trim()
        if (!trimmedText) {
            this.setState({
                parseState: 'error',
                parseError: 'Paste or upload a My Clippings.txt file first.',
                error: 'Paste or upload a My Clippings.txt file first.',
                status: 'error',
            })
            return
        }

        this.setState({
            sourceText: text,
            status: 'parsing',
            error: null,
            notice: null,
        })

        try {
            const nextParsed = parseKindleClippingsText(trimmedText)
            const filteredParsed = filterKindleClippingsByDateRange({
                parsed: nextParsed,
                fromTimestamp: this.state.dateFilterFromTimestamp,
                toTimestamp: this.state.dateFilterToTimestamp,
            })

            if (filteredParsed.highlights.length === 0) {
                this.setState({
                    parsed: null,
                    ...getEmptyCompiledResultState(this.inputs.uiCapabilities),
                    parseState: 'error',
                    parseError:
                        'No Kindle clippings were found for this date filter.',
                    error: 'No Kindle clippings were found for this date filter.',
                    status: 'error',
                })
                return
            }

            const plainBooks = getPlainBookMetadata(filteredParsed)
            const plainCompiledState = buildCompiledResultState({
                parsed: filteredParsed,
                books: plainBooks,
                selectedBookKey: filteredParsed.books[0]?.clientBookKey ?? null,
                query: this.state.query,
                imageSupport: this.inputs.imageSupport ?? null,
                uiCapabilities: this.inputs.uiCapabilities,
            })

            this.setState({
                parsed: filteredParsed,
                ...plainCompiledState,
                bookMetadataEnrichmentStatus: 'not-requested',
            })

            let compiledStateForStorage = plainCompiledState
            let bookMetadataEnrichmentStatus: KindleClippingsToolLandingLogicState['bookMetadataEnrichmentStatus'] =
                'not-requested'
            let noticeForStorage: string | null = null

            if (this.state.shouldEnrich) {
                this.setState({ status: 'enriching' })
                try {
                    const deps = { ...getDefaultDeps(), ...this.inputs }
                    const enrichedBooks = await deps.enrichBooks(filteredParsed)
                    compiledStateForStorage = buildCompiledResultState({
                        parsed: filteredParsed,
                        books: enrichedBooks,
                        selectedBookKey:
                            this.state.selectedBookKey ??
                            filteredParsed.books[0]?.clientBookKey ??
                            null,
                        query: this.state.query,
                        imageSupport: this.inputs.imageSupport ?? null,
                        uiCapabilities: this.inputs.uiCapabilities,
                    })
                    this.setState(compiledStateForStorage)
                    bookMetadataEnrichmentStatus = 'complete'
                } catch (enrichmentError) {
                    this.deps.services.logger.warn(
                        'Failed to enrich Kindle clipping books',
                        { error: enrichmentError },
                    )
                    noticeForStorage =
                        'Parsed locally. Google Books enrichment is unavailable right now.'
                    this.setState({
                        notice: noticeForStorage,
                        ...plainCompiledState,
                    })
                    compiledStateForStorage = plainCompiledState
                }
            }

            const deps = { ...getDefaultDeps(), ...this.inputs }
            const successfulParseAt = deps.now().getTime()
            this.setState({
                lastSuccessfulParseAt: successfulParseAt,
                dateFilterFromPresetOptions:
                    getDateFilterFromPresetOptions(successfulParseAt),
                status: 'success',
                bookMetadataEnrichmentStatus,
            })
            await Promise.allSettled([
                this.executeTask('saveTimestamp', async () => {
                    try {
                        await this.inputs.persistence?.storeLastSuccessfulParseTime(
                            successfulParseAt,
                        )
                    } catch (error) {
                        this.captureError(
                            error,
                            'kindle-clippings:save-timestamp',
                        )
                        throw error
                    }
                }),
                this.storeLastImportState({
                    sourceText: text,
                    parsed: filteredParsed,
                    ...compiledStateForStorage,
                    lastSuccessfulParseAt: successfulParseAt,
                    bookMetadataEnrichmentStatus,
                    dateFilterFromPresetOptions:
                        getDateFilterFromPresetOptions(successfulParseAt),
                    status: 'success',
                    notice: noticeForStorage,
                }),
            ])
            this.setState({ parseState: 'success' })
        } catch (parseError) {
            this.setState({
                parseState: 'error',
                parseError:
                    parseError instanceof Error
                        ? parseError.message
                        : 'Failed to parse this clipping file.',
                parsed: null,
                ...getEmptyCompiledResultState(this.inputs.uiCapabilities),
                error:
                    parseError instanceof Error
                        ? parseError.message
                        : 'Failed to parse this clipping file.',
                status: 'error',
            })
        }
    }

    onInputChange = (event: FileInputChangeEvent) => {
        const file = event.target.files?.[0] ?? null
        event.target.value = ''

        if (!file) {
            return
        }

        if (
            file.type &&
            file.type !== 'text/plain' &&
            !file.name.toLowerCase().endsWith('.txt')
        ) {
            this.setState({
                error: 'Choose a plain text My Clippings.txt file.',
                status: 'error',
            })
            return
        }

        this.setState({ filename: file.name })
        this.setState({ readFileState: 'running', readFileError: null })
        void file
            .text()
            .then((text) => {
                this.setState({ sourceText: text, readFileState: 'success' })
                void this.processText(text)
            })
            .catch((error) => {
                this.setState({
                    readFileState: 'error',
                    readFileError:
                        error instanceof Error ? error.message : String(error),
                })
            })
    }

    onDrop = (event: FileDropEvent) => {
        event.preventDefault()
        const file = event.dataTransfer.files?.[0] ?? null
        if (!file) {
            return
        }
        this.setState({ filename: file.name })
        this.setState({ readFileState: 'running', readFileError: null })
        void file
            .text()
            .then((text) => {
                this.setState({ sourceText: text, readFileState: 'success' })
                void this.processText(text)
            })
            .catch((error) => {
                this.setState({
                    readFileState: 'error',
                    readFileError:
                        error instanceof Error ? error.message : String(error),
                })
            })
    }

    onDragOver = (event: FileDragOverEvent) => {
        event.preventDefault()
    }

    onParseClick = () => {
        void this.processText(this.state.sourceText)
    }

    onEnrichChange = (nextValue: boolean) => {
        this.setState({
            shouldEnrich: nextValue,
            enrichState:
                nextValue && this.state.parsed ? 'running' : 'pristine',
            enrichError: null,
        })
        if (this.state.parsed && nextValue) {
            this.setState({ status: 'enriching' })
            const deps = { ...getDefaultDeps(), ...this.inputs }
            void deps
                .enrichBooks(this.state.parsed)
                .then((nextBooks) => {
                    if (!this.state.parsed) {
                        return
                    }
                    const compiledState = buildCompiledResultState({
                        parsed: this.state.parsed,
                        books: nextBooks,
                        selectedBookKey: this.state.selectedBookKey,
                        query: this.state.query,
                        imageSupport: this.inputs.imageSupport ?? null,
                        uiCapabilities: this.inputs.uiCapabilities,
                    })
                    this.setState({
                        ...compiledState,
                        bookMetadataEnrichmentStatus: 'complete',
                        enrichState: 'success',
                        status: 'success',
                    })
                    void this.storeLastImportState({
                        ...compiledState,
                        bookMetadataEnrichmentStatus: 'complete',
                        status: 'success',
                    })
                })
                .catch((enrichmentError) => {
                    this.deps.services.logger.warn(
                        'Failed to enrich Kindle clipping books',
                        { error: enrichmentError },
                    )
                    this.setState({
                        enrichState: 'error',
                        enrichError:
                            enrichmentError instanceof Error
                                ? enrichmentError.message
                                : String(enrichmentError),
                        notice: 'Parsed locally. Google Books enrichment is unavailable right now.',
                        status: 'success',
                    })
                    void this.storeLastImportState({
                        notice: 'Parsed locally. Google Books enrichment is unavailable right now.',
                        status: 'success',
                    })
                })
        }
        if (this.state.parsed && !nextValue) {
            const compiledState = buildCompiledResultState({
                parsed: this.state.parsed,
                books: getPlainBookMetadata(this.state.parsed),
                selectedBookKey: this.state.selectedBookKey,
                query: this.state.query,
                imageSupport: this.inputs.imageSupport ?? null,
                uiCapabilities: this.inputs.uiCapabilities,
            })
            this.setState({
                ...compiledState,
                bookMetadataEnrichmentStatus: 'not-requested',
            })
            void this.storeLastImportState({
                ...compiledState,
                bookMetadataEnrichmentStatus: 'not-requested',
            })
        }
    }

    onDownloadFormatClick = (nextFormat: KindleClippingsOutputFormat) => {
        if (!this.state.canExport) {
            return
        }
        const text = getKindleClippingsOutput({
            books: this.state.books,
            format: nextFormat,
        })
        const extension = nextFormat === 'json' ? 'json' : 'csv'
        this.inputs.downloadText({
            text,
            filename: `kindle-my-clippings.${extension}`,
            contentType: getKindleClippingsExportContentType(nextFormat),
        })
    }

    onDownloadCsvClick = () => {
        this.onDownloadFormatClick('csv')
    }

    onDownloadJsonClick = () => {
        this.onDownloadFormatClick('json')
    }

    onSaveAndSearchClick = async () => {
        await this.executeTask('saveAndSearch', async () => {
            try {
                const { persistence, persistImportState } = this.inputs
                if (!persistence || persistImportState === false) {
                    throw new Error('Kindle import storage is unavailable.')
                }
                if (!this.state.parsed || !this.state.canExport) {
                    throw new Error('There are no Kindle clippings to save.')
                }
                const deps = { ...getDefaultDeps(), ...this.inputs }
                const manualImportStartedAt = deps.now().getTime()
                const previousManualImportStartedAt =
                    await persistence.getLastManualImportStartedAt()

                await this.storeLastImportState({
                    manualImportStartedAt,
                    previousManualImportStartedAt,
                })
                deps.redirectTo(
                    `/dashboard?${KINDLE_IMPORT_AUTH_QUERY_PARAM}=${KINDLE_IMPORT_AUTH_QUERY_VALUE}`,
                )
            } catch (error) {
                this.captureError(error, 'kindle-clippings:save-and-search')
                throw error
            }
        })
    }

    onNewClick = () => {
        if (this.state.saveAndSearchState === 'running') return
        this.setState({
            saveAndSearchError: null,
            sourceText: '',
            filename: null,
            status: 'pristine',
            error: null,
            notice: null,
            query: '',
            parsed: null,
            ...getEmptyCompiledResultState(this.inputs.uiCapabilities),
        })
        const { persistence, persistImportState } = this.inputs
        if (persistence && persistImportState !== false) {
            void this.queueImportStateWrite(() =>
                persistence.deleteLastImportState(),
            )
        }
    }
}
