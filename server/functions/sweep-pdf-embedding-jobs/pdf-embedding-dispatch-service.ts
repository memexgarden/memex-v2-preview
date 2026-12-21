import { resolveFunctionsEndpoint } from '../_shared/vendored/common/features/cloud-functions/services/function-endpoint.ts'

export type PdfEmbeddingDispatchCredentials = {
    workerToken?: string
}

export type PdfEmbeddingDispatchResult = {
    ok: boolean
    status: number
    responseBody: string
}

export interface PdfEmbeddingDispatchServiceInterface {
    dispatchJob(
        jobId: string,
        credentials: PdfEmbeddingDispatchCredentials,
    ): Promise<PdfEmbeddingDispatchResult>
}

export class PdfEmbeddingDispatchService implements PdfEmbeddingDispatchServiceInterface {
    constructor(
        private readonly fetch: typeof globalThis.fetch,
        private readonly apiUrl: string,
        private readonly functionsUrl?: string,
    ) {}

    async dispatchJob(
        jobId: string,
        credentials: PdfEmbeddingDispatchCredentials,
    ): Promise<PdfEmbeddingDispatchResult> {
        const headers: Record<string, string> = {
            'Content-Type': 'application/json',
        }
        if (credentials.workerToken) {
            headers['x-background-worker-token'] = credentials.workerToken
        }

        const response = await this.fetch(
            `${resolveFunctionsEndpoint(this.apiUrl, this.functionsUrl)}/process-pdf-embeddings`,
            {
                method: 'POST',
                headers,
                body: JSON.stringify({ job_id: jobId }),
            },
        )

        return {
            ok: response.ok,
            status: response.status,
            responseBody: response.ok
                ? ''
                : await response.text().catch(() => ''),
        }
    }
}
