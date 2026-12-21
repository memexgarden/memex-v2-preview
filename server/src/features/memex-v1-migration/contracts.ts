import { MEMEX_V1_FIREBASE_PROJECT_ID } from './types'

export { MEMEX_V1_FIREBASE_PROJECT_ID } from './types'

export const MEMEX_V1_SOURCE_COLLECTIONS = [
    'personalContentMetadata',
    'personalContentLocator',
    'personalTag',
    'personalTagConnection',
    'personalList',
    'personalListEntry',
    'personalAnnotation',
    'personalAnnotationSelector',
    'personalAnnotationListEntry',
] as const

export type MemexV1SourceCollection =
    (typeof MEMEX_V1_SOURCE_COLLECTIONS)[number]

export type MemexV1Document = {
    collection: MemexV1SourceCollection
    id: string
    path: string
    createTime: string | null
    updateTime: string | null
    data: Record<string, unknown>
}

export type MemexV1SourceSnapshot = {
    projectId: typeof MEMEX_V1_FIREBASE_PROJECT_ID
    legacyFirebaseUid: string
    documentsByCollection: Record<MemexV1SourceCollection, MemexV1Document[]>
    readCounts: Record<MemexV1SourceCollection, number>
}

export type MemexV1ProjectedContent = {
    sourceId: string
    sourcePath: string
    sourceCreatedAt: string
    sourceUpdatedAt: string
    url: string
    normalizedUrl: string
    sourceContentType: ContentType
    contentType: ContentType
    externalId: string
    contentId: string
    libraryId: string
    title: string | null
    description: string | null
    imageUrl: string | null
    pdfSourceUploadId: string | null
}

export type MemexV1ProjectedTag = {
    sourceId: string
    id: string
    name: string
    kind: 'tag' | 'list'
    createdAt: string
    updatedAt: string
}

export type MemexV1ProjectedAnnotation = {
    sourceId: string
    externalId: string
    id: string
    libraryId: string
    parentContentId: string
    parentLibraryId: string
    createdAt: string
    updatedAt: string
    body: string | null
    comment: string | null
    text: string
    content: Json
    images?: MemexV1AnnotationImage[]
    selector: {
        id: string
        metadata: Json
    } | null
}

export type MemexV1AnnotationImage = {
    sourceId: string
    sourceUrl?: string
    id: string
    selectorId?: string
    startTime?: number
}

export type MemexV1Projection = {
    projectId: typeof MEMEX_V1_FIREBASE_PROJECT_ID
    legacyFirebaseUid: string
    destinationUserId: string
    content: MemexV1ProjectedContent[]
    tags: MemexV1ProjectedTag[]
    annotations: MemexV1ProjectedAnnotation[]
    contentTagRelationships: Array<{
        contentSourceId: string
        libraryId: string
        contentId: string
        tagId: string
    }>
    annotationTagRelationships: Array<{
        annotationSourceId: string
        annotationId: string
        tagId: string
    }>
    skippedAnnotationIds: Array<{
        annotationId: string
        selectorId: string | null
    }>
    skipped: Record<string, number>
    sourceReadCounts: Record<MemexV1SourceCollection, number>
}

export type MemexV1DryRunReport = {
    sourceProjectId: typeof MEMEX_V1_FIREBASE_PROJECT_ID
    sourceReadCounts: Record<MemexV1SourceCollection, number>
    excludedCollectionReadCount: 0
    projectedCounts: {
        savedByMetadata: number
        content: number
        tags: number
        annotations: number
        contentTagRelationships: number
        annotationTagRelationships: number
    }
    representativeContentTypes: Record<string, number>
    historicalDateRange: { min: string; max: string } | null
    relationshipCoverage: {
        contentTags: boolean
        listTags: boolean
        annotations: boolean
        selectors: boolean
    }
    skipped: Record<string, number>
    structuralErrors: string[]
}
import type { ContentType } from '@app/common/features/page-interactions/types'
import type { Json } from '@app/common/storage/database.types'
