import { getFileNameFromContentDisposition } from './get-file-name-from-content-disposition'

export function inferPdfSourceFileName(params: {
    contentDisposition?: string
    sourceUrl: string
}): string | undefined {
    const headerFileName = getFileNameFromContentDisposition(
        params.contentDisposition,
    )
    if (headerFileName) {
        return headerFileName
    }

    try {
        const parsedUrl = new URL(params.sourceUrl)
        const basename = decodeURIComponent(
            parsedUrl.pathname.split('/').pop() ?? '',
        ).trim()
        return basename || undefined
    } catch {
        return undefined
    }
}
