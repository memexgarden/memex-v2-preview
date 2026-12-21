import type {
    BookGoogleBooksMetadata,
    BookKindleMetadata,
    BookOpenLibraryMetadata,
} from '../page-interactions/types'

export type KindleClippingsOutputFormat = 'json' | 'csv'

export interface KindleClippingBookCandidate {
    clientBookKey: string
    title: string
    authors?: string[]
    subtitle?: string
    publisher?: string
    published_date?: string
    page_count?: number
    language?: string
    categories?: string[]
    description?: string
    isbn_10?: string[]
    isbn_13?: string[]
    cover_url?: string
    google_books?: BookGoogleBooksMetadata
    open_library?: BookOpenLibraryMetadata
    kindle?: BookKindleMetadata
}

export interface KindleClippingEntry {
    id: string
    bookKey: string
    title: string
    author?: string
    authors?: string[]
    type: string
    locationStart?: number
    locationEnd?: number
    pageStart?: number
    pageEnd?: number
    addedOn?: string
    content?: string
    rawMetadata: string
    sourceIndex: number
}

export type KindleClippingBookMetadata = KindleClippingBookCandidate

export interface KindleClippingsParseResult {
    books: KindleClippingBookCandidate[]
    highlights: KindleClippingEntry[]
    rawBlockCount: number
    parsedBlockCount: number
}

export interface KindleClippingsBookExport extends KindleClippingBookMetadata {
    highlights: KindleClippingEntry[]
}

export interface EnrichKindleClippingsBooksInput {
    books?: KindleClippingBookCandidate[]
    enrich?: boolean
}

export interface EnrichKindleClippingsBooksOutput {
    books: KindleClippingBookMetadata[]
}
