import type { AiRuntimeProvider } from '../types'

interface CompatibleApiKeyCredential {
    version: 1
    apiKey: string
    baseUrl: string
}

export const PROVIDER_API_BASE_URLS = {
    kimi: ['https://api.moonshot.ai/v1', 'https://api.moonshot.cn/v1'],
    qwen: [
        'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
        'https://dashscope.aliyuncs.com/compatible-mode/v1',
        'https://dashscope-us.aliyuncs.com/compatible-mode/v1',
    ],
} as const

export const OPENROUTER_API_BASE_URL = 'https://openrouter.ai/api/v1'

export type CompatibleApiProvider = keyof typeof PROVIDER_API_BASE_URLS

export function isCompatibleApiProvider(
    provider: AiRuntimeProvider,
): provider is CompatibleApiProvider {
    return provider === 'kimi' || provider === 'qwen'
}

export function serializeCompatibleApiKeyCredential(params: {
    apiKey: string
    baseUrl: string
}): string {
    return JSON.stringify({
        version: 1,
        ...params,
    } satisfies CompatibleApiKeyCredential)
}

export function parseCompatibleApiKeyCredential(
    provider: CompatibleApiProvider,
    credential: string,
): CompatibleApiKeyCredential {
    let parsed: Partial<CompatibleApiKeyCredential> | null = null
    try {
        parsed = JSON.parse(credential) as Partial<CompatibleApiKeyCredential>
    } catch {
        // Raw API-key credentials created before endpoint-aware storage remain valid.
    }
    if (
        parsed?.version === 1 &&
        typeof parsed.apiKey === 'string' &&
        parsed.apiKey.trim() &&
        typeof parsed.baseUrl === 'string' &&
        parsed.baseUrl.trim()
    ) {
        const baseUrl = parsed.baseUrl.replace(/\/+$/g, '')
        const allowed: readonly string[] = PROVIDER_API_BASE_URLS[provider]
        if (!allowed.includes(baseUrl)) {
            throw new Error(`${provider} API endpoint is not supported`)
        }
        return { version: 1, apiKey: parsed.apiKey, baseUrl }
    }

    return {
        version: 1,
        apiKey: credential,
        baseUrl: PROVIDER_API_BASE_URLS[provider][0],
    }
}
