import type { SafeOutboundRequestServiceInterface } from '../_shared/vendored/server-src/services/safe-outbound-request-service.ts'

export type ResolveShortUrlInput = {
    url?: string
}

export type ResolveShortUrlOutput = {
    inputUrl: string
    resolvedUrl: string
    status: number
}

const RESOLUTION_METHODS = ['HEAD', 'GET'] as const
const REDIRECT_RESOLUTION_TIMEOUT_MS = 10_000

export class ShortUrlResolverLogic {
    constructor(
        private readonly outbound: Pick<
            SafeOutboundRequestServiceInterface,
            'fetchResponse'
        >,
    ) {}

    async execute(input: ResolveShortUrlInput): Promise<ResolveShortUrlOutput> {
        const inputUrl = this.normalizeUrl(input.url)
        let lastError: unknown = null

        for (const method of RESOLUTION_METHODS) {
            try {
                const response = await this.outbound.fetchResponse(inputUrl, {
                    allowedProtocols: ['http:', 'https:'],
                    method,
                    // The body is never read, so its size is irrelevant here.
                    maxResponseBytes: Number.MAX_SAFE_INTEGER,
                    timeoutMs: REDIRECT_RESOLUTION_TIMEOUT_MS,
                })
                await response.body?.cancel()

                return {
                    inputUrl,
                    resolvedUrl: response.url,
                    status: response.status,
                }
            } catch (error) {
                lastError = error
            }
        }

        const message =
            lastError instanceof Error ? lastError.message : String(lastError)
        throw new Error(`Failed to resolve URL: ${message}`)
    }

    private normalizeUrl(value: string | undefined): string {
        const candidate = value?.trim()
        if (!candidate) {
            throw new Error('Missing "url" field')
        }

        return new URL(candidate).toString()
    }
}
