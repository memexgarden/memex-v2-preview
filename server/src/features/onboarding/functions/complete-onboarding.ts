import type {
    CompleteOnboardingInput,
    CompleteOnboardingOutput,
} from '@app/common/features/onboarding/cloud-functions/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '~/functions/types'

export async function completeOnboarding(
    _input: CompleteOnboardingInput,
    deps: FunctionHandlerDeps,
): Promise<CompleteOnboardingOutput> {
    const { userId } = deps
    if (!userId) {
        throw new Error('Authentication required')
    }

    return deps.onboardingWorkflow.complete(userId)
}

export const completeOnboardingOptions: FunctionHandlerOptions = {
    requiresAuth: true,
}
