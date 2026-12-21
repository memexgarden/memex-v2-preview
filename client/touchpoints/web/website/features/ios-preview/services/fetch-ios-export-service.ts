import type {
    IosExportServiceInterface,
    IosPreviewExportedFile,
} from '../types'

interface IosPreviewExportResponse {
    success: boolean
    files: IosPreviewExportedFile[]
    error?: string
}

export class FetchIosExportService implements IosExportServiceInterface {
    constructor(private readonly fetch: typeof globalThis.fetch) {}

    async requestExport(params: {
        endpoint: string
        previewUrl: string
        timeoutMs: number
    }): Promise<IosPreviewExportedFile[]> {
        const controller = new AbortController()
        const timeoutId = globalThis.setTimeout(
            () => controller.abort(),
            params.timeoutMs,
        )
        let response: Response
        try {
            response = await this.fetch(params.endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    source: 'ios-preview-ui',
                    previewUrl: params.previewUrl,
                }),
                signal: controller.signal,
            })
        } finally {
            globalThis.clearTimeout(timeoutId)
        }
        const payload = (await response
            .json()
            .catch(() => null)) as IosPreviewExportResponse | null
        if (!response.ok || !payload?.success) {
            throw new Error(
                payload?.error ??
                    'Export failed. Run pnpm run dev:ios-export-bridge and start Chrome with --remote-debugging-port=9222.',
            )
        }
        return payload.files
    }
}
