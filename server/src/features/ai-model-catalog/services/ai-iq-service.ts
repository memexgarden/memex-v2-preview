import {
    AI_IQ_MODELS_URL,
    parseAiIqCatalog,
} from '@app/common/features/ai-runtime/model-capabilities'

import type { AiIqCatalog } from '@app/common/features/ai-runtime/model-capabilities'
import type { AiIqServiceInterface } from '../types'

export class AiIqService implements AiIqServiceInterface {
    async listModels(signal?: AbortSignal): Promise<AiIqCatalog> {
        const timeout = AbortSignal.timeout(20_000)
        const response = await fetch(AI_IQ_MODELS_URL, {
            signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
            headers: { Accept: 'application/json' },
        })
        if (!response.ok)
            throw new Error(
                `AI IQ model catalog request failed (${response.status})`,
            )
        return parseAiIqCatalog(await response.json())
    }
}
