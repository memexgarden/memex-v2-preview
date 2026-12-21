import type { AutoTaggingChatRunner as AutoTaggingChatRunnerContract } from '../contracts'

export type {
    AutoTagClassificationInput,
    AutoTagClassificationResult,
    AutoTaggingChatRunner,
    AutoTaggingAiServiceInterface,
    AutoTaggingBackfillRunnerServiceInterface,
    AutoTaggingBackfillRunnerTriggerInput,
} from '../contracts'

/** Thin transport adapter around an injected external provider capability. */
export class AutoTaggingAiService implements AutoTaggingChatRunnerContract {
    constructor(
        private readonly run: AutoTaggingChatRunnerContract['runChat'],
    ) {}

    runChat: AutoTaggingChatRunnerContract['runChat'] = (input) =>
        this.run(input)
}

function resolveLocalBackgroundWorkersUrl(): string {
    const deno = (
        globalThis as {
            Deno?: { env?: { get(name: string): string | undefined } }
        }
    ).Deno
    if (!deno?.env) return ''
    const localUrl =
        deno.env.get('MEMEX_API_URL') ||
        deno.env.get('LOCAL_MEMEX_URL') ||
        deno.env.get('API_URL') ||
        ''
    const isLocal =
        localUrl.includes('127.0.0.1') ||
        localUrl.includes('localhost') ||
        localUrl.includes('10.0.2.2') ||
        localUrl.includes('0.0.0.0')
    return isLocal ? 'http://127.0.0.1:8082' : ''
}

export class AutoTaggingBackfillRunnerService {
    constructor(
        private readonly config: { serviceUrl?: string; authToken?: string },
    ) {}

    async trigger(
        input: import('../contracts').AutoTaggingBackfillRunnerTriggerInput = {},
    ): Promise<void> {
        const serviceUrl =
            this.config.serviceUrl?.trim() || resolveLocalBackgroundWorkersUrl()
        if (!serviceUrl) {
            throw new Error(
                'Auto-tagging backfill worker URL is not configured',
            )
        }
        const headers: Record<string, string> = {
            'Content-Type': 'application/json',
        }
        const authToken = this.config.authToken?.trim()
        if (authToken) headers.Authorization = `Bearer ${authToken}`
        const response = await fetch(
            `${serviceUrl.replace(/\/+$/g, '')}/run/auto-tagging-backfill`,
            {
                method: 'POST',
                headers,
                body: JSON.stringify(input),
            },
        )
        if (!response.ok) {
            const body = await response.text().catch(() => '')
            throw new Error(
                `Failed to trigger auto-tagging backfill worker (status ${response.status}): ${body}`,
            )
        }
    }
}
