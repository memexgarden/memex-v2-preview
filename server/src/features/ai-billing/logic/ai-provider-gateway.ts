import type { BackendServicesModules } from '../../../services/types'
import type { BackendStorageModules } from '../../../storage/types'
import {
    AiProviderGatewayError,
    CUSTOM_MODEL_KEY_REQUIRED_MESSAGE,
    parseAiProviderGatewayRequestContext,
} from './provider-gateway-contract'

const MAX_GATEWAY_OUTPUT_TOKENS = 16_384
export type ChatCompletionBody = Record<string, unknown> & { model: string }

export class AiProviderGatewayLogic {
    constructor(
        private readonly deps: {
            storage: Pick<BackendStorageModules, 'openRouterCredentials'>
            services: Pick<BackendServicesModules, 'openRouter'>
        },
    ) {}

    async dispatch({
        body,
        headers,
        signal,
    }: {
        body: ChatCompletionBody
        headers: Headers
        signal: AbortSignal
    }): Promise<Response> {
        const requestContext = parseAiProviderGatewayRequestContext({
            headers,
            requestedModelId: body.model,
        })
        const credentials = this.deps.storage.openRouterCredentials
        const { modelSelection, userId } = requestContext
        const credential =
            modelSelection?.kind === 'custom' && userId
                ? await this.resolveCredential(userId)
                : undefined
        const { openRouter } = this.deps.services
        if (!openRouter.proxyChatCompletions) {
            throw new Error(
                'The configured OpenRouter service does not support gateway proxying',
            )
        }
        const response = await openRouter.proxyChatCompletions({
            body,
            apiKey: credential?.apiKey,
            signal,
        })
        // A 403 is a content-filter block, so it passes through like other errors.
        if (credential && userId && [401, 402].includes(response.status)) {
            if (response.status !== 402) {
                await credentials.markCredentialInvalid({
                    userId,
                    credentialIv: credential.credentialIv,
                })
            }
            throw new AiProviderGatewayError(
                'provider_key_invalid',
                'OpenRouter rejected the configured key',
            )
        }
        const responseHeaders = new Headers(response.headers)
        responseHeaders.delete('content-encoding')
        responseHeaders.delete('content-length')
        return new Response(response.body, {
            status: response.status,
            statusText: response.statusText,
            headers: responseHeaders,
        })
    }

    private async resolveCredential(userId: string) {
        const credential =
            await this.deps.storage.openRouterCredentials.getCredentialForDispatch(
                userId,
            )
        if (!credential.status.valid)
            throw new AiProviderGatewayError(
                credential.status.configured
                    ? 'provider_key_invalid'
                    : 'provider_key_missing',
                credential.status.configured
                    ? 'The configured OpenRouter key is invalid'
                    : CUSTOM_MODEL_KEY_REQUIRED_MESSAGE,
            )
        if (!credential.apiKey || !credential.credentialIv)
            throw new AiProviderGatewayError(
                'provider_key_invalid',
                'The configured OpenRouter key could not be decrypted',
            )
        return {
            apiKey: credential.apiKey,
            credentialIv: credential.credentialIv,
        }
    }
}

export function normalizeGatewayChatCompletionBody(
    value: unknown,
): ChatCompletionBody {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        throw new Error('Expected an OpenAI chat-completions request body')
    const body = { ...(value as Record<string, unknown>) }
    const model = typeof body.model === 'string' ? body.model.trim() : ''
    if (!model) throw new Error('A model is required')
    if (!Array.isArray(body.messages))
        throw new Error('messages must be an array')
    for (const field of ['max_tokens', 'max_completion_tokens'] as const) {
        const tokenCount = body[field]
        if (typeof tokenCount === 'number' && Number.isFinite(tokenCount))
            body[field] = Math.min(
                MAX_GATEWAY_OUTPUT_TOKENS,
                Math.max(1, Math.floor(tokenCount)),
            )
    }
    if (
        typeof body.max_tokens !== 'number' &&
        typeof body.max_completion_tokens !== 'number'
    )
        body.max_tokens = MAX_GATEWAY_OUTPUT_TOKENS
    body.model = model
    return body as ChatCompletionBody
}
