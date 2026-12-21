import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
    NonStreamingChatRequest,
} from '../../types'
import { assertUserCanWrite } from '@app/common/features/demo-mode/read-only-error'
import { parseAIModelSelection } from '@app/common/features/entitlements/ai-billing'

export const llmRequestNonStreamingOptions: FunctionHandlerOptions = {
    requiresAuth: true,
}

export async function llmRequestNonStreaming(
    input: NonStreamingChatRequest,
    deps: FunctionHandlerDeps,
): Promise<string> {
    const userId = deps.userId
    if (!userId) {
        throw new Error('Authentication is required')
    }
    assertUserCanWrite(userId)

    const modelSelection = parseAIModelSelection(input.modelSelection)
    if (!modelSelection) {
        throw new Error('A valid AI model selection is required')
    }
    return deps.aiChatWorkflow.requestNonStreaming({
        input,
        userId,
        modelSelection,
    })
}
