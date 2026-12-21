import type { AiRuntimeProvider } from '@app/common/features/ai-runtime'
import {
    type CompatibleApiProvider,
    isCompatibleApiProvider,
    OPENROUTER_API_BASE_URL,
    parseCompatibleApiKeyCredential,
    PROVIDER_API_BASE_URLS,
    serializeCompatibleApiKeyCredential,
} from './api-key-credential'

export async function validateApiKey(
    provider: AiRuntimeProvider,
    apiKey: string,
): Promise<string> {
    if (isCompatibleApiProvider(provider)) {
        if (apiKey.trimStart().startsWith('{')) {
            const credential = parseCompatibleApiKeyCredential(provider, apiKey)
            await validateCompatibleApiEndpoint(provider, credential)
            return serializeCompatibleApiKeyCredential(credential)
        }
        const baseUrl = await findCompatibleApiBaseUrl(provider, apiKey)
        return serializeCompatibleApiKeyCredential({ apiKey, baseUrl })
    }
    const endpoint =
        provider === 'openrouter'
            ? // The models listing is public; only the key endpoint rejects bad keys.
              `${OPENROUTER_API_BASE_URL}/key`
            : provider === 'codex'
              ? 'https://api.openai.com/v1/models'
              : provider === 'claude'
                ? 'https://api.anthropic.com/v1/models?limit=1'
                : provider === 'muse'
                  ? 'https://api.meta.ai/v1/models'
                  : 'https://api.x.ai/v1/models'
    const response = await fetch(endpoint, {
        redirect: 'error',
        headers:
            provider === 'claude'
                ? {
                      'x-api-key': apiKey,
                      'anthropic-version': '2023-06-01',
                  }
                : { Authorization: `Bearer ${apiKey}` },
    })
    if (!response.ok) {
        // Only an authentication rejection should invalidate the billing key.
        if (
            provider === 'openrouter' &&
            response.status !== 401 &&
            response.status !== 403
        ) {
            throw new Error(
                `OpenRouter key validation failed (${response.status})`,
            )
        }
        throw new Error(`${provider} rejected the supplied API key`)
    }
    return apiKey
}

async function findCompatibleApiBaseUrl(
    provider: CompatibleApiProvider,
    apiKey: string,
): Promise<string> {
    for (const baseUrl of PROVIDER_API_BASE_URLS[provider]) {
        try {
            await validateCompatibleApiEndpoint(provider, { apiKey, baseUrl })
            return baseUrl
        } catch {
            continue
        }
    }
    throw new Error(`${provider} rejected the supplied API key`)
}

async function validateCompatibleApiEndpoint(
    provider: CompatibleApiProvider,
    credential: { apiKey: string; baseUrl: string },
): Promise<void> {
    const response = await fetch(`${credential.baseUrl}/models`, {
        headers: { Authorization: `Bearer ${credential.apiKey}` },
    })
    if (!response.ok) {
        throw new Error(`${provider} rejected the supplied API key`)
    }
}
