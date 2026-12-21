import type {
    BookGoogleBooksMetadata,
    BookOpenLibraryMetadata,
} from '../page-interactions/types'

export type KindleBookImportSource =
    | 'purchase_history'
    | 'library'
    | 'notebook'
    | 'direct'
    | 'notebook_dom'

export type KindleImportMediaType = 'book' | 'audiobook'

export type KindleImportStatus = 'pristine' | 'running' | 'success' | 'error'

export interface KindleImportBook {
    title: string
    authors?: string[]
    narrators?: string[]
    asin?: string
    kindleBookId?: string
    marketplaceDomain: string
    mediaType?: KindleImportMediaType
    notebookUrl?: string
    readerUrl?: string
    coverUrl?: string
    cover_url?: string
    isbns?: string[]
    isbn_10?: string[]
    isbn_13?: string[]
    subtitle?: string
    publisher?: string
    published_date?: string
    page_count?: number
    language?: string
    categories?: string[]
    description?: string
    google_books?: BookGoogleBooksMetadata
    open_library?: BookOpenLibraryMetadata
    sourceLabels?: KindleBookImportSource[]
    readingProgress?: string
}

export interface KindleImportAnnotation {
    bookAsin?: string
    kindleBookId?: string
    bookTitle?: string
    marketplaceDomain: string
    highlightId?: string
    text?: string
    note?: string
    color?: string
    location?: string
    page?: string
    createdAt?: string
    updatedAt?: string
}

export interface KindleImportSettingsConfig {
    enabled: boolean
    syncsPerDay: number
    marketplaceDomain?: string | null
    lastSyncAt?: string | null
    status: KindleImportStatus
    errorMessage?: string | null
}

export type KindleImportSettings = KindleImportSettingsConfig

export interface UpdateKindleImportSettingsInput {
    enabled?: boolean
    syncsPerDay?: number
    marketplaceDomain?: string | null
    lastSyncAt?: string | null
    status?: KindleImportStatus
    errorMessage?: string | null
    pause?: boolean
    resume?: boolean
}
