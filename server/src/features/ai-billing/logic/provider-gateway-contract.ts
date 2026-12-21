import {
    AI_PROVIDER_GATEWAY_HEADERS,
    isAiProviderGatewayErrorCode,
    type AIModelSelection,
    type AiBillingScope,
    type AiProviderGatewayErrorCode,
} from '@app/common/features/entitlements/ai-billing'

export class AiProviderGatewayError extends Error {
    constructor(
        public readonly errorCode: AiProviderGatewayErrorCode,
        message: string,
        public readonly status = 402,
    ) {
        super(message)
        this.name = 'AiProviderGatewayError'
    }
}

export const CUSTOM_MODEL_KEY_REQUIRED_MESSAGE =
    'Connect your own AI subscription or add your own OpenRouter key to use this model.'

export interface AiProviderGatewayRequestContext {
    userId: string | null
    processingJobId: string | null
    billingScope: AiBillingScope
    modelSelection: AIModelSelection | null
}

function requireHeader(headers: Headers, name: string): string {
    const value = headers.get(name)?.trim()
    if (!value) {
        throw new Error(`Missing required ${name} header`)
    }
    return value
}

function optionalHeader(headers: Headers, name: string): string | null {
    return headers.get(name)?.trim() || null
}

export function parseAiProviderGatewayRequestContext(params: {
    headers: Headers
    requestedModelId: string
}): AiProviderGatewayRequestContext {
    const billingScope = requireHeader(
        params.headers,
        AI_PROVIDER_GATEWAY_HEADERS.billingScope,
    )

    if (billingScope === 'content_entity_processing') {
        return {
            userId: optionalHeader(
                params.headers,
                AI_PROVIDER_GATEWAY_HEADERS.userId,
            ),
            processingJobId: requireHeader(
                params.headers,
                AI_PROVIDER_GATEWAY_HEADERS.processingJobId,
            ),
            billingScope,
            modelSelection: null,
        }
    }

    if (billingScope !== 'user_action') {
        throw new Error(
            `${AI_PROVIDER_GATEWAY_HEADERS.billingScope} must be user_action or content_entity_processing`,
        )
    }

    const userId = requireHeader(
        params.headers,
        AI_PROVIDER_GATEWAY_HEADERS.userId,
    )
    const aiMode = requireHeader(
        params.headers,
        AI_PROVIDER_GATEWAY_HEADERS.aiMode,
    )

    if (aiMode === 'auto') {
        return {
            userId,
            processingJobId: null,
            billingScope,
            modelSelection: { kind: 'auto' },
        }
    }

    if (aiMode !== 'custom') {
        throw new Error(
            `${AI_PROVIDER_GATEWAY_HEADERS.aiMode} must be auto or custom`,
        )
    }

    // Deployed callers may still send 'prepaid'; the user's own key pays either way.
    const fundingSource = requireHeader(
        params.headers,
        AI_PROVIDER_GATEWAY_HEADERS.fundingSource,
    )
    if (fundingSource !== 'prepaid' && fundingSource !== 'byok') {
        throw new Error(
            `${AI_PROVIDER_GATEWAY_HEADERS.fundingSource} must be prepaid or byok`,
        )
    }
    const selectedModelId = optionalHeader(
        params.headers,
        AI_PROVIDER_GATEWAY_HEADERS.modelId,
    )
    if (selectedModelId && selectedModelId !== params.requestedModelId) {
        throw new Error(
            `${AI_PROVIDER_GATEWAY_HEADERS.modelId} does not match the requested model`,
        )
    }
    return {
        userId,
        processingJobId: null,
        billingScope,
        modelSelection: {
            kind: 'custom',
            modelId: params.requestedModelId,
            fundingSource: 'byok',
        },
    }
}

export { isAiProviderGatewayErrorCode }

export function createAiProviderGatewayErrorResponse(
    error: AiProviderGatewayError,
): Response {
    return new Response(
        JSON.stringify({
            error: {
                message: error.message,
                type: 'billing_error',
                code: error.errorCode,
            },
        }),
        {
            status: error.status,
            headers: {
                'Content-Type': 'application/json',
                'x-memex-billing-error': error.errorCode,
            },
        },
    )
}
