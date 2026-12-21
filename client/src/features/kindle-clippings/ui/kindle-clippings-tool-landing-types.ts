import type { TaskState } from '@app/common/features/core/logic/logic'
import type {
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
} from '@app/common/features/page-interactions/types'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type { ExtUICapabilities } from '@/ui-scripts/ui-capabilities'
import type { ImageSupportBackgroundRemoteInterface } from '@/features/image-support/background/types'
import type { KindleClippingsToolBackgroundRemoteInterface } from '@/features/kindle-clippings/background/types'
import type {
    KindleClippingsDateFilterFromPreset,
    KindleClippingsDateFilterToPreset,
} from '@/features/kindle-clippings/storage/import-state'

export type ProcessStatus =
    | 'pristine'
    | 'restoring'
    | 'parsing'
    | 'enriching'
    | 'success'
    | 'error'

export interface KindleClippingsDatePresetOption {
    id: string
    label: string
}

export interface KindleClippingCardEntity {
    clipping: KindleClippingEntry
    entity: AnnotationEntity & { unsaved: true }
}

export interface KindleResultEntities {
    bookEntities: Record<string, BookContentEntity & { unsaved: true }>
    clippingEntitiesByBookKey: Record<string, KindleClippingCardEntity[]>
    contentEntitiesById: Record<string, ContentEntity>
    referencesByContentEntityId: ExtUIContextType['globalState']['referencesByContentEntityId']
}

export interface KindleClippingsToolLandingLogicState {
    loadTimestampState: TaskState
    loadTimestampError: string | null
    restoreState: TaskState
    restoreError: string | null
    enrichRestoredState: TaskState
    enrichRestoredError: string | null
    saveAndSearchState: TaskState
    saveAndSearchError: string | null
    persistImportState: TaskState
    persistImportError: string | null
    parseState: TaskState
    parseError: string | null
    enrichState: TaskState
    enrichError: string | null
    readFileState: TaskState
    readFileError: string | null
    saveTimestampState: TaskState
    saveTimestampError: string | null
    sourceText: string
    filename: string | null
    format: KindleClippingsOutputFormat
    shouldEnrich: boolean
    dateFilterFromPreset: KindleClippingsDateFilterFromPreset
    dateFilterFromPresetOptions: KindleClippingsDatePresetOption[]
    dateFilterFromTimestamp?: number
    dateFilterToPreset: KindleClippingsDateFilterToPreset
    dateFilterToPresetOptions: KindleClippingsDatePresetOption[]
    dateFilterToTimestamp?: number
    isDateFilterOpen: boolean
    isDateFilterFromPresetOpen: boolean
    isDateFilterToPresetOpen: boolean
    dateFilterButtonElement: HTMLButtonElement | null
    fromPresetButtonElement: HTMLButtonElement | null
    toPresetButtonElement: HTMLButtonElement | null
    lastSuccessfulParseAt: number | null
    status: ProcessStatus
    error: string | null
    notice: string | null
    query: string
    parsed: KindleClippingsParseResult | null
    books: KindleClippingsBookExport[]
    bookMetadataEnrichmentStatus: 'not-requested' | 'complete'
    visibleBooks: KindleClippingsBookExport[]
    selectedBookKey: string | null
    selectedBook: KindleClippingsBookExport | null
    canExport: boolean
    resultEntities: KindleResultEntities
    resultCardContext: ExtUIContextType
    visibleClippingEntities: KindleClippingCardEntity[]
}

export interface KindleClippingsToolLandingLogicDependencies {
    uiCapabilities: ExtUICapabilities
    persistence?: Pick<
        KindleClippingsToolBackgroundRemoteInterface,
        | 'getLastSuccessfulParseTime'
        | 'storeLastSuccessfulParseTime'
        | 'getLastImportState'
        | 'saveLastImportState'
        | 'deleteLastImportState'
        | 'getLastManualImportStartedAt'
    > | null
    imageSupport?: Pick<
        ImageSupportBackgroundRemoteInterface,
        'fetchImage'
    > | null
    persistImportState?: boolean
    now?: () => Date
    enrichBooks?: (
        parsed: KindleClippingsParseResult,
    ) => Promise<KindleClippingBookMetadata[]>
    downloadText: (params: {
        text: string
        filename: string
        contentType: string
    }) => void
    redirectTo?: (url: string) => void
}

export interface FileInputChangeEvent {
    target: {
        files: FileList | null
        value: string
    }
}

export interface FileDropEvent {
    preventDefault: () => void
    dataTransfer: {
        files: FileList | null
    }
}

export interface FileDragOverEvent {
    preventDefault: () => void
}
