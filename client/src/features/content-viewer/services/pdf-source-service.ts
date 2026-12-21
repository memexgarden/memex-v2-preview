export interface PdfSourceServiceInterface {
    fetchPdfSource(sourceUrl: string): Promise<Uint8Array>
}

export interface PdfSourceServiceDeps {
    fetch: typeof fetch
    functionsUrl: string
    apiUrl: string
}

function isRemoteHttpPdfUrl(url: string): boolean {
    return /^https?:\/\//i.test(url)
}

export class PdfSourceService implements PdfSourceServiceInterface {
    constructor(private readonly deps: PdfSourceServiceDeps) {}

    private isApiStorageObjectUrl(sourceUrl: string): boolean {
        const apiUrl = this.deps.apiUrl.trim()
        if (!apiUrl) {
            return false
        }

        try {
            const parsedSourceUrl = new URL(sourceUrl)
            const parsedApiUrl = new URL(apiUrl)
            return (
                parsedSourceUrl.origin === parsedApiUrl.origin &&
                parsedSourceUrl.pathname.startsWith('/api/v1/storage/object/')
            )
        } catch {
            return false
        }
    }

    private getRequestUrl(sourceUrl: string): string {
        if (
            !isRemoteHttpPdfUrl(sourceUrl) ||
            this.isApiStorageObjectUrl(sourceUrl)
        ) {
            return sourceUrl
        }

        const functionsUrl = this.deps.functionsUrl.replace(/\/$/, '')
        const proxyUrl = new URL(`${functionsUrl}/fetch-pdf-proxy`)
        proxyUrl.searchParams.set('url', sourceUrl)
        return proxyUrl.toString()
    }

    async fetchPdfSource(sourceUrl: string): Promise<Uint8Array> {
        const response = await this.deps.fetch(this.getRequestUrl(sourceUrl))
        if (!response.ok) {
            throw new Error(
                `Failed to fetch PDF source: ${response.status} ${response.statusText}`,
            )
        }

        return new Uint8Array(await response.arrayBuffer())
    }
}
