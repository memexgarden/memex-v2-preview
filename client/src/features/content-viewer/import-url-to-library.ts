import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type { PageInteractionsBackgroundRemoteInterface } from '@/features/page-interactions/background/types'
import { importPdfToLibrary } from './backends/pdf/import'
import { detectViewerContentType } from './content-type'

type UrlImportPageInteractions = Pick<
    PageInteractionsBackgroundRemoteInterface,
    | 'fetchPdfBytesByUrl'
    | 'getCurrentUserLibraryEntryIdForContentId'
    | 'saveContentEntity'
    | 'uploadPdfSourceForIngestion'
>

export async function importUrlToLibrary(params: {
    url: string
    pageInteractions: UrlImportPageInteractions
    forcePdf?: boolean
}): Promise<{
    contentEntity: ContentEntity
    libraryEntryId: string
}> {
    const contentEntity =
        params.forcePdf || detectViewerContentType(params.url) === 'pdf'
            ? await importPdfToLibrary({
                  url: params.url,
                  pageInteractions: params.pageInteractions,
              })
            : await params.pageInteractions.saveContentEntity({
                  data: {
                      url: params.url,
                      title: params.url,
                  },
              })
    const libraryEntryId =
        await params.pageInteractions.getCurrentUserLibraryEntryIdForContentId({
            contentEntityId: contentEntity.id,
        })

    if (!libraryEntryId) {
        throw new Error('Imported content is missing a library entry ID')
    }

    return { contentEntity, libraryEntryId }
}
