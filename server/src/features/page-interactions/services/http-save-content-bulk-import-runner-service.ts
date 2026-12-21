import type {
    SaveContentBulkImportRunnerServiceInterface,
    SaveContentBulkImportRunnerTriggerInput,
} from './types'

export class HttpSaveContentBulkImportRunnerService implements SaveContentBulkImportRunnerServiceInterface {
    constructor(
        private readonly config: {
            serviceUrl: string
            authToken?: string
        },
    ) {}

    async trigger(
        input: SaveContentBulkImportRunnerTriggerInput = {},
    ): Promise<void> {
        const serviceUrl = this.config.serviceUrl
        if (!serviceUrl) {
            throw new Error(
                'Save content bulk import worker URL is not configured',
            )
        }

        const headers: Record<string, string> = {
            'Content-Type': 'application/json',
        }
        const authToken = this.config.authToken?.trim()
        if (authToken) {
            headers.Authorization = `Bearer ${authToken}`
        }

        const response = await fetch(
            `${serviceUrl.replace(/\/+$/g, '')}/run/save-content-bulk-import`,
            {
                method: 'POST',
                headers,
                body: JSON.stringify(input),
            },
        )
        if (!response.ok) {
            const body = await response.text().catch(() => '')
            throw new Error(
                `Failed to trigger save content bulk import worker (status ${response.status}): ${body}`,
            )
        }
    }
}
