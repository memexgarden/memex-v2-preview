import type {
    SearchChunkContext,
    SearchChunkMatchContext,
} from '@app/common/features/cloud-functions/services/types'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type { ContentEntity } from '@app/common/features/page-interactions/types'

export type SearchResultEntity = ContentEntity & {
    hasStreamedBrowseDetails?: boolean
    relevanceScore?: 1 | 2 | 3 | 4 | 5
    relevanceExplanation?: string
    renderKey?: string
    groupedParentResultId?: string
    searchChunkContext?: SearchChunkContext
    searchChunkMatches?: SearchChunkMatchContext[]
    isFake?: boolean
    fakeType?:
        | 'add-current-page'
        | 'add-everything'
        | 'pending-search-entry'
        | 'pending-image-upload'
        | 'pending-pdf-import'
    pendingSearchEntryLoadState?: TaskState
    pendingSearchEntryErrorMessage?: string
    pendingSearchEntryDisplay?: 'entity' | 'placeholder'
    pendingSearchEntryShowAuthorImageLoading?: boolean
    pendingSearchEntryFailedUrlInboxEntryId?: string
    pendingSearchEntryDeletionInProgress?: boolean
    pendingImageUpload?: {
        tempId: string
        contentEntityId: string
        previewUrl: string
        fileName: string
        progress: number
        status: 'uploading' | 'processing' | 'failed' | 'complete'
        errorMessage?: string
    }
    pendingPdfImport?: {
        tempId: string
        fileName: string
        status: 'uploading' | 'failed' | 'complete'
        errorMessage?: string
    }
    kindleImportSaveState?: 'saving' | 'error' | 'skipped'
    kindleImportSaveError?: string
}

export type DashboardLibrarySource = 'library' | 'views'

export type PersistedDashboardContentScope = DashboardLibrarySource | 'all'

export type DashboardContentScope = PersistedDashboardContentScope | 'page'
