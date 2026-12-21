import {
    THREAD_TITLE_AI_CHAT_MODEL,
    DEFAULT_AI_CHAT_MODEL,
} from '@app/common/features/ai-chat/constants'
import {
    normalizeAIThinkingLevel,
    type AIThinkingLevel,
} from '@app/common/features/prompt-templates/storage/types'

export const MEMEX_INSUFFICIENT_CREDITS_ERROR =
    'Insufficient Usage balance for AI chat. Please top up.'
export const AI_CHAT_INSUFFICIENT_CREDITS_ERROR_CODE = 'INSUFFICIENT_CREDITS'
export const USER_OPENROUTER_INSUFFICIENT_CREDITS_ERROR =
    'Your OpenRouter key is out of credits. Add funds in OpenRouter or switch back to Auto.'
export const USER_OPENROUTER_INVALID_KEY_ERROR =
    'Your OpenRouter API key is invalid. Update it and try again.'

const DEPRECATED_AI_CHAT_MODEL_REPLACEMENTS: Record<string, string> = {
    'openai/gpt-5.5-nano': DEFAULT_AI_CHAT_MODEL,
}

export class AIChatInsufficientCreditsError extends Error {
    readonly errorCode = AI_CHAT_INSUFFICIENT_CREDITS_ERROR_CODE

    constructor(message = MEMEX_INSUFFICIENT_CREDITS_ERROR) {
        super(message)
        this.name = 'AIChatInsufficientCreditsError'
    }
}

export function resolveAIChatTargetModel(options: {
    requestedModel?: string
    mode?: string
    purpose?: 'chat' | 'thread-title'
}): string {
    if (options.purpose === 'thread-title') {
        return THREAD_TITLE_AI_CHAT_MODEL
    }

    if (options.requestedModel?.trim()) {
        const requestedModel = options.requestedModel.trim()
        return (
            DEPRECATED_AI_CHAT_MODEL_REPLACEMENTS[requestedModel] ??
            requestedModel
        )
    }

    return DEFAULT_AI_CHAT_MODEL
}

export function resolveAIThinkingConfig(options: {
    thinkingLevel?: unknown
    mode?: string
}): {
    thinkingLevel: AIThinkingLevel
    reasoning: boolean
    reasoningEffort?: 'low' | 'medium' | 'high'
} {
    const thinkingLevel =
        normalizeAIThinkingLevel(options.thinkingLevel) ?? 'auto'

    if (
        thinkingLevel === 'low' ||
        thinkingLevel === 'medium' ||
        thinkingLevel === 'high'
    ) {
        return {
            thinkingLevel,
            reasoning: true,
            reasoningEffort: thinkingLevel,
        }
    }

    if (thinkingLevel === 'off') {
        return {
            thinkingLevel,
            reasoning: false,
        }
    }

    return {
        thinkingLevel,
        reasoning: options.mode === 'deep',
    }
}

export function isFirstAIChatTurn(
    messages: ReadonlyArray<{ role: string }>,
): boolean {
    return messages.filter((message) => message.role === 'user').length === 1
}

export function normalizeAIChatOpenRouterError(
    error: unknown,
    options: {
        isBYOK: boolean
        isOpenRouterApiError: (
            value: unknown,
        ) => value is Error & { status: number }
    },
): Error {
    if (!options.isBYOK || !options.isOpenRouterApiError(error)) {
        if (error instanceof Error) {
            return error
        }
        if (
            error &&
            typeof error === 'object' &&
            'message' in error &&
            typeof (error as { message?: unknown }).message === 'string'
        ) {
            return new Error((error as { message: string }).message.trim())
        }
        return new Error(String(error))
    }

    if (error.status === 402) {
        return new Error(USER_OPENROUTER_INSUFFICIENT_CREDITS_ERROR)
    }

    if (error.status === 401) {
        return new Error(USER_OPENROUTER_INVALID_KEY_ERROR)
    }

    return error
}
