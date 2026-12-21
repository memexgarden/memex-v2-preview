import type {
    ProcessVoiceInputRequest,
    ProcessVoiceInputResult,
} from '@app/common/features/voice-input/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'

export const processVoiceInputOptions: FunctionHandlerOptions = {
    requiresAuth: true,
}

export async function processVoiceInputFunction(
    input: ProcessVoiceInputRequest,
    deps: FunctionHandlerDeps,
): Promise<ProcessVoiceInputResult> {
    return deps.voiceInputWorkflow.processVoiceInput(input, deps.userId)
}
