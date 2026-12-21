export type PdfScreenshotInput = {
    pdfPath?: string
    pdfBase64?: string
    pageNumbers?: number[]
    maxPages?: number
    storagePrefix?: string
    dpi?: number
}

export type PdfScreenshotUpload = {
    pageNumber: number
    width: number
    height: number
    byteLength: number
    storagePath: string
}

export type PdfScreenshotOutput = {
    source: string
    bucket: string
    storagePrefix: string
    pagesProcessed: number
    uploads: PdfScreenshotUpload[]
}

export type RenderedPdfPage = {
    bytes: Uint8Array
    width: number
    height: number
}
