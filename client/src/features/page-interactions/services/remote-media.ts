export interface RemotePdfSource {
    bytes: Uint8Array
    resolvedSourceUrl: string
    contentDisposition: string | null
}

export interface RemoteMediaServiceInterface {
    fetchPdfSource(sourceUrl: string): Promise<RemotePdfSource>
}

export interface RemoteMediaServiceDeps {
    fetch: typeof fetch
    functionsUrl: string
}

export class RemoteMediaHttpError extends Error {
    constructor(
        readonly operation: 'pdf',
        readonly status: number,
        readonly statusText: string,
    ) {
        super(`Remote media request failed: ${status} ${statusText}`.trim())
        this.name = 'RemoteMediaHttpError'
    }
}

const FETCH_PDF_PROXY_FUNCTION_NAME = 'fetch-pdf-proxy'

export class RemoteMediaService implements RemoteMediaServiceInterface {
    constructor(private readonly deps: RemoteMediaServiceDeps) {}

    async fetchPdfSource(sourceUrl: string): Promise<RemotePdfSource> {
        const baseFunctionsUrl = this.deps.functionsUrl.replace(/\/$/, '')
        const proxyUrl = new URL(
            `${baseFunctionsUrl}/${FETCH_PDF_PROXY_FUNCTION_NAME}`,
        )
        proxyUrl.searchParams.set('url', sourceUrl)

        const response = await this.deps.fetch(proxyUrl.toString())
        if (!response.ok) {
            throw new RemoteMediaHttpError(
                'pdf',
                response.status,
                response.statusText,
            )
        }

        return {
            bytes: new Uint8Array(await response.arrayBuffer()),
            resolvedSourceUrl:
                response.headers.get('x-pdf-proxy-source-url')?.trim() ||
                sourceUrl,
            contentDisposition:
                response.headers.get('Content-Disposition') ??
                response.headers.get('content-disposition'),
        }
    }
}
