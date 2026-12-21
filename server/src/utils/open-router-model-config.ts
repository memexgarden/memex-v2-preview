import {
    DEFAULT_AI_CHAT_FALLBACK_MODEL,
    DEFAULT_AI_CHAT_MODEL,
} from '@app/common/features/ai-chat/constants'
import type { OpenRouterChatModelConfig } from '../features/open-router/services'

const QWEN_35_FLASH_MODEL = 'qwen/qwen3.5-flash-02-23'
const QWEN_37_FLASH_MODEL = 'qwen/qwen3.7-flash'
const QWEN_35_FLASH_FALLBACK_MODEL = 'qwen/qwen3.6-35b-a3b'

function resolveOpenRouterChatFallbackModel(primary: string): string {
    if (primary === DEFAULT_AI_CHAT_MODEL) {
        return DEFAULT_AI_CHAT_FALLBACK_MODEL
    }

    if (primary === QWEN_35_FLASH_MODEL || primary === QWEN_37_FLASH_MODEL) {
        return QWEN_35_FLASH_FALLBACK_MODEL
    }

    return primary
}

export function createOpenRouterChatModelConfig(
    model: string,
    options?: {
        fallback?: string | false
    },
): OpenRouterChatModelConfig {
    const primary = model.trim()
    return {
        primary,
        fallback:
            options?.fallback === false
                ? primary
                : (options?.fallback ??
                  resolveOpenRouterChatFallbackModel(primary)),
    }
}
