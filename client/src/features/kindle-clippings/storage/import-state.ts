import type {
    KindleClippingBookMetadata,
    KindleClippingsOutputFormat,
    KindleClippingsParseResult,
} from '@app/common/features/kindle-clippings/types'

export type KindleClippingsDateFilterFromPreset =
    | 'beginning'
    | 'last-success'
    | 'custom'
export type KindleClippingsDateFilterToPreset = 'today' | 'custom'

export const LAST_IMPORT_STATE_ID = 'last-import'

export interface StoredKindleClippingsImportState {
    id: typeof LAST_IMPORT_STATE_ID
    savedAt: number
    sourceText: string
    filename: string | null
    format: KindleClippingsOutputFormat
    shouldEnrich: boolean
    dateFilterFromPreset: KindleClippingsDateFilterFromPreset
    dateFilterFromTimestamp?: number
    dateFilterToPreset: KindleClippingsDateFilterToPreset
    dateFilterToTimestamp?: number
    lastSuccessfulParseAt: number | null
    manualImportStartedAt?: number
    previousManualImportStartedAt?: number | null
    parsed: KindleClippingsParseResult
    bookMetadata: KindleClippingBookMetadata[]
    bookMetadataEnrichmentStatus?: 'not-requested' | 'complete'
    selectedBookKey: string | null
    query: string
    notice: string | null
}
