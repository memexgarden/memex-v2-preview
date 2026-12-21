import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import type {
    ManageElevenLabsKeyInput,
    ManageElevenLabsKeyOutput,
} from '../types'
export type {
    ManageElevenLabsKeyInput,
    ManageElevenLabsKeyOutput,
} from '../types'

export const manageElevenLabsKeyOptions: FunctionHandlerOptions = {
    requiresAuth: true,
    requireServerVerifiedAuth: true,
}

export async function manageElevenLabsKey(
    input: ManageElevenLabsKeyInput,
    deps: FunctionHandlerDeps,
): Promise<ManageElevenLabsKeyOutput> {
    if (!deps.userId) {
        throw new Error('Authentication is required')
    }

    return deps.transcriptionWorkflow.manageElevenLabsKey(deps.userId, input)
}
