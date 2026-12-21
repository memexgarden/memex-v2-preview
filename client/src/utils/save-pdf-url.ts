import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type { PageInteractionsBackgroundRemoteInterface } from '@/features/page-interactions/background/types'

export type PdfUrlSavePageInteractions = Pick<
    PageInteractionsBackgroundRemoteInterface,
    'saveContentEntity'
>

export async function savePdfUrlToLibrary(params: {
    url: string
    pageInteractions: PdfUrlSavePageInteractions
    tagIds?: string[]
    expectedUserId?: string
}): Promise<ContentEntity> {
    const sourceUrl = params.url.trim()
    if (!sourceUrl) {
        throw new Error('PDF URL is required to save this document')
    }

    return params.pageInteractions.saveContentEntity({
        data: {
            url: sourceUrl,
        },
        ...(params.tagIds && params.tagIds.length > 0
            ? { tag_ids: params.tagIds }
            : {}),
        ...(params.expectedUserId !== undefined
            ? { expectedUserId: params.expectedUserId }
            : {}),
    })
}
