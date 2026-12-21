import type {
    PdfSourceStorageReference,
    SaveContentUnsavedReference,
} from '@app/common/features/page-interactions/cloud-functions/types'
import type { PdfContentEntity } from '@app/common/features/page-interactions/types'
import type { PdfViewerDocument } from './resolve'

type UploadPdfSourceForIngestion = (params: {
    sourceFileName?: string
    bytes: Uint8Array
}) => Promise<PdfSourceStorageReference>

export function getPdfSelectorTargetContentId(
    entity: PdfContentEntity,
): string {
    return entity.id
}

function getPdfSourceFileName(sourceUrl: string): string | undefined {
    const rawFileName = sourceUrl.split('/').pop()?.trim()
    if (!rawFileName) {
        return undefined
    }

    try {
        return decodeURIComponent(rawFileName)
    } catch {
        return rawFileName
    }
}

function isLocalPdfSourceUrl(sourceUrl: string): boolean {
    return sourceUrl.startsWith('file://')
}

export async function buildPdfUnsavedReference(params: {
    entity: PdfContentEntity
    document: PdfViewerDocument
    sourceUrl: string
    uploadPdfSourceForIngestion?: UploadPdfSourceForIngestion
}): Promise<SaveContentUnsavedReference | undefined> {
    const unsavedEntity = params.entity as PdfContentEntity & {
        unsaved?: boolean
        contentEntityId?: string
        userLibraryId?: string
    }
    if (unsavedEntity.unsaved !== true) {
        return undefined
    }

    const {
        unsaved: _unsaved,
        contentEntityId: _contentEntityId,
        userLibraryId: _userLibraryId,
        ...entity
    } = unsavedEntity
    const reference: SaveContentUnsavedReference = {
        clientReferenceId: getPdfSelectorTargetContentId(params.entity),
        entity: {
            ...entity,
            type: 'pdf',
            url: entity.url ?? params.sourceUrl,
            source_urls:
                entity.source_urls ??
                (params.sourceUrl ? [params.sourceUrl] : undefined),
        },
    }

    if (!isLocalPdfSourceUrl(params.sourceUrl)) {
        return reference
    }

    const sourceFileName = getPdfSourceFileName(params.sourceUrl)
    if (!params.uploadPdfSourceForIngestion) {
        throw new Error(
            'Local unsaved PDF references require signed source upload support',
        )
    }

    const bytes = await params.document.getBytes()
    const pdfSourceStorage = await params.uploadPdfSourceForIngestion({
        ...(sourceFileName ? { sourceFileName } : {}),
        bytes,
    })

    return {
        ...reference,
        clientReferenceId:
            pdfSourceStorage.temporaryUploadId ?? reference.clientReferenceId,
        pdfSourceStorage,
    }
}
