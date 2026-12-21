import type {
    ContentEntity,
    PdfContentEntity,
} from '@app/common/features/page-interactions/types'
import { extractPdfXmpMetadataFromBytes } from '@/features/core/utils/pdf-xmp'
import { normalizePdfPublishedAt } from '@app/common/features/page-interactions/utils/normalize-pdf-published-at'
import type { PageInteractionsBackgroundRemoteInterface } from '@/features/page-interactions/background/types'
import { decodePdfBase64 } from '@/utils/pdf-bytes'

export type PdfImportPageInteractions = Pick<
    PageInteractionsBackgroundRemoteInterface,
    'fetchPdfBytesByUrl' | 'saveContentEntity' | 'uploadPdfSourceForIngestion'
>

export function getSyntheticLocalPdfUrl(file: Pick<File, 'name'>): string {
    return `file:///memex-uploaded/${encodeURIComponent(file.name)}`
}

export async function importPdfToLibrary(params: {
    url?: string
    localFile?: File | null
    pageInteractions: PdfImportPageInteractions
    onMetadataExtracted?: (
        metadata: Pick<
            Partial<PdfContentEntity>,
            'title' | 'authors' | 'abstract' | 'keywords' | 'published_at'
        >,
    ) => void
    waitForPdfUpload?: boolean
}): Promise<ContentEntity> {
    let sourceUrl = params.localFile
        ? getSyntheticLocalPdfUrl(params.localFile)
        : params.url?.trim() || ''
    if (!sourceUrl) {
        throw new Error('PDF import requires a source URL or local file')
    }

    const fetchedPdf = params.localFile
        ? null
        : await params.pageInteractions.fetchPdfBytesByUrl({ url: sourceUrl })
    if (fetchedPdf) {
        sourceUrl = fetchedPdf.sourceUrl
    }

    const sourceFileName =
        params.localFile?.name || fetchedPdf?.sourceFileName || 'source.pdf'
    const pdfBytes = params.localFile
        ? new Uint8Array(await params.localFile.arrayBuffer())
        : decodePdfBase64(fetchedPdf?.pdfBase64 ?? '')
    const metadata = extractPdfXmpMetadataFromBytes(pdfBytes)
    const title = metadata?.title?.trim() || sourceFileName || 'Untitled PDF'
    params.onMetadataExtracted?.({
        title,
        authors: metadata?.authors,
        abstract: metadata?.description,
        keywords: metadata?.keywords,
        published_at: normalizePdfPublishedAt(metadata?.date),
    })
    const pdfSourceStorage =
        await params.pageInteractions.uploadPdfSourceForIngestion({
            sourceFileName,
            bytes: pdfBytes,
        })
    const now = Date.now()
    return params.pageInteractions.saveContentEntity({
        data: {
            type: 'pdf',
            url: sourceUrl,
            title,
            authors: metadata?.authors,
            keywords: metadata?.keywords,
            published_at: normalizePdfPublishedAt(metadata?.date),
            status: 'indexing-started',
            source_urls: [sourceUrl],
            ...(metadata
                ? { pdf_file_metadata: metadata.pdfFileMetadata }
                : {}),
            created_at: now,
            updated_at: now,
        } as Partial<PdfContentEntity>,
        ...(pdfSourceStorage
            ? {
                  pdfSourceStorage,
              }
            : {}),
        ...(params.waitForPdfUpload ? { waitForFetch: true } : {}),
    })
}
