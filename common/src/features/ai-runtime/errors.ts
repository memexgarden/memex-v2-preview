import type { AiRuntimeProvider } from './providers'

export const AI_PROVIDER_CONNECTION_REQUIRED_ERROR_CODE =
    'AI_PROVIDER_CONNECTION_REQUIRED'

export class AIProviderConnectionRequiredError extends Error {
    readonly errorCode = AI_PROVIDER_CONNECTION_REQUIRED_ERROR_CODE

    constructor(
        message = 'Connect an AI provider to continue.',
        readonly provider?: AiRuntimeProvider,
    ) {
        super(message)
        this.name = 'AIProviderConnectionRequiredError'
    }
}

export function isAIProviderConnectionRequiredError(
    error: unknown,
): error is { errorCode: typeof AI_PROVIDER_CONNECTION_REQUIRED_ERROR_CODE } {
    return (
        error != null &&
        typeof error === 'object' &&
        'errorCode' in error &&
        error.errorCode === AI_PROVIDER_CONNECTION_REQUIRED_ERROR_CODE
    )
}

export function getAIProviderConnectionRequiredErrorProvider(
    error: unknown,
): AiRuntimeProvider | undefined {
    if (!isAIProviderConnectionRequiredError(error) || !('provider' in error)) {
        return undefined
    }

    const provider = error.provider
    return provider === 'codex' ||
        provider === 'claude' ||
        provider === 'grok' ||
        provider === 'muse' ||
        provider === 'kimi' ||
        provider === 'qwen'
        ? provider
        : undefined
}

/** The task's chosen provider account is disconnected and no equivalent model is connected. */
export class AiConnectionUnavailableError extends Error {
    readonly code = 'connection_unavailable'

    constructor(
        message: string,
        readonly provider: string,
        readonly connectionId?: string,
    ) {
        super(message)
        this.name = 'AiConnectionUnavailableError'
    }
}
